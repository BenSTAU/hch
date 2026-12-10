import "server-only";

import type { Prisma } from "@prisma/client";

import { champsModifies, detailsAudit, diffChamps } from "@/lib/audit/diff";
import { writeAuditLog } from "@/lib/audit/log";
import { normalizeEmail } from "@/lib/auth/email";
import { verifyPassword } from "@/lib/auth/password";
import {
  ROLE_ADMIN,
  ROLE_CLIENT,
  ROLE_TECH,
  type Role,
} from "@/lib/auth/roles";
import { db } from "@/lib/db/client";
import { empreinteFiche } from "@/lib/db/empreinte";
import {
  isPrismaError,
  PRISMA_RECORD_NOT_FOUND,
  PRISMA_UNIQUE_VIOLATION,
} from "@/lib/db/prisma-error";
import { EMAIL_VERIFICATION_PURPOSE } from "@/lib/db/queries/auth";
import {
  activationRateLimitKey,
  loginRateLimitKey,
  passwordResetRateLimitKey,
  suppressionRateLimitKey,
} from "@/lib/rate-limit";
import {
  FILTRES_ROLE,
  type FiltreRole,
  type SensTriClients,
  type TriClients,
} from "@/lib/validations/users";

/// Valeurs de pseudonymisation, fixées par PLAN S2 §T6.
///
/// **Pseudonymisation, pas anonymisation** : les clés étrangères vers
/// `interventions` et `payments` restent intactes pour l'obligation comptable,
/// donc la personne reste ré-identifiable par croisement et le RGPD continue de
/// s'appliquer. C'est ce qui interdit d'écrire « vos données disparaissent »
/// dans l'interface (PLAN S4 §4.4).
export const PRENOM_PSEUDONYME = "Utilisateur";
export const NOM_PSEUDONYME = "Anonymisé";
export const RUE_PSEUDONYME = "Anonymisée";
/// `cycles.brand` est NOT NULL : la marque est remplacée, le modèle et l'année
/// tombent à NULL. PLAN S2 §T6 ne couvre que `users`.
export const MARQUE_PSEUDONYME = "Anonymisé";

/// `deleted-<uuid>@anon.local` - `US-COMPTE-SUPPRIMER` §Cas nominal. Le domaine
/// `anon.local` n'existe pas, et c'est voulu : l'adresse doit rester unique,
/// l'index de `users.email` ne connaissant pas la pseudonymisation, sans jamais
/// être joignable.
export function emailPseudonyme(userId: string): string {
  return `deleted-${userId}@anon.local`;
}

export type ResultatSuppressionCompte =
  | { ok: true }
  | { ok: false; reason: "mot_de_passe_invalide" }
  | { ok: false; reason: "sans_mot_de_passe" }
  | { ok: false; reason: "dernier_admin" };

/// Droit à l'oubli - `US-COMPTE-SUPPRIMER`, pseudonymisation in-place.
///
/// Le mot de passe se vérifie **hors** de la transaction : un hachage coûte
/// des dizaines de millisecondes, et les tenir avec des lignes verrouillées
/// sérialiserait les écritures sur `users` pour la durée d'un hachage. Ce qui
/// décide d'une écriture reste dans la transaction - la garde du dernier
/// administrateur et l'état du compte.
///
/// `deletedAt: null` dans le `where` de l'update est l'anti-rejeu au niveau de
/// la BASE : deux soumissions concurrentes passent toutes les deux la lecture,
/// c'est cette clause qui fait perdre la seconde en levant P2025.
export async function pseudonymiserCompte(params: {
  userId: string;
  motDePasse: string;
  maintenant: Date;
}): Promise<ResultatSuppressionCompte> {
  const provider = await db.authProvider.findUnique({
    where: { userId_provider: { userId: params.userId, provider: "local" } },
    select: { passwordHash: true },
  });

  // Un compte 100 % Google n'a pas de `password_hash`. Refus explicite plutôt
  // qu'un « mot de passe incorrect » qui enverrait la personne essayer
  // indéfiniment un secret qu'elle n'a jamais choisi.
  if (!provider?.passwordHash) {
    return { ok: false, reason: "sans_mot_de_passe" };
  }

  const valide = await verifyPassword(params.motDePasse, provider.passwordHash);
  if (!valide) return { ok: false, reason: "mot_de_passe_invalide" };

  return db.$transaction(async (tx) => {
    const utilisateur = await tx.user.findUnique({
      where: { id: params.userId, deletedAt: null },
      // L'email ANCIEN, lu avant de l'écraser : c'est la clé des compteurs de
      // `rate_limits`, que plus rien ne rattacherait au compte ensuite.
      select: { roles: true, email: true },
    });

    // Course perdue, ou compte déjà pseudonymisé : il n'y a plus rien à
    // effacer, donc c'est un succès du point de vue de l'appelant.
    if (!utilisateur) return { ok: true };

    if (utilisateur.roles.includes("ROLE_ADMIN")) {
      // Constitution §4.2 : le dernier administrateur ne peut être ni supprimé
      // ni rétrogradé. Premier filet ; le trigger de la migration
      // `last_admin_protection` est le second (PLAN S2 §5.2).
      if (!(await resteUnAutreAdministrateur(tx, params.userId))) {
        return { ok: false, reason: "dernier_admin" };
      }
    }

    try {
      await tx.user.update({
        where: { id: params.userId, deletedAt: null },
        data: {
          firstname: PRENOM_PSEUDONYME,
          lastname: NOM_PSEUDONYME,
          email: emailPseudonyme(params.userId),
          phone: null,
          isActive: false,
          deletedAt: params.maintenant,
        },
      });
    } catch (erreur) {
      // P2025 signifie que `deletedAt: null` n'a rien matché, donc qu'une
      // transaction concurrente a commité la pseudonymisation entre notre
      // lecture et notre écriture. L'état final est celui que l'appelant
      // demandait : c'est un succès, et le traiter comme une panne laisserait
      // le perdant devant une erreur sur une opération irréversible réussie.
      if (isPrismaError(erreur, PRISMA_RECORD_NOT_FOUND)) return { ok: true };
      throw erreur;
    }

    // Les identifiants partent avec l'identité : le hash du mot de passe désigne la
    // personne, les jetons Google ouvrent son compte tiers.
    await tx.authProvider.deleteMany({ where: { userId: params.userId } });
    await tx.verificationToken.deleteMany({ where: { userId: params.userId } });

    await tx.address.updateMany({
      where: { userId: params.userId },
      data: { street: RUE_PSEUDONYME, label: null, isActive: false },
    });

    // SQL brut : `location` est une colonne `Unsupported`, que le client Prisma
    // ne sait pas écrire. Les interventions gardent leur `address_id`, donc
    // leur historique reste lisible ; c'est la géométrie du domicile qui part.
    await tx.$executeRaw`
      UPDATE "addresses" SET "location" = NULL WHERE "user_id" = ${params.userId}::uuid
    `;

    // `cycles` porte marque, modèle et année rattachés à la personne, et
    // aucune obligation comptable ne les couvre. Anonymisés plutôt que
    // supprimés : casser la clé étrangère transformerait un droit à l'oubli en
    // perte d'historique.
    await tx.cycle.updateMany({
      where: { userId: params.userId },
      data: { brand: MARQUE_PSEUDONYME, model: null, year: null },
    });

    // ⚠️ `rate_limits` garde l'adresse en clair et n'a **aucune clé étrangère**
    // (délibéré, PLAN S4 §11.2) : rien ne la rattache au compte, et sa purge
    // opportuniste n'a lieu qu'à la prochaine lecture d'un compteur. Sans cet
    // effacement explicite, l'email survit à sa propre suppression.
    await tx.rateLimit.deleteMany({
      where: {
        key: {
          in: [
            loginRateLimitKey(utilisateur.email),
            activationRateLimitKey(utilisateur.email),
            passwordResetRateLimitKey(utilisateur.email),
            suppressionRateLimitKey(params.userId),
          ],
        },
      },
    });

    // Dans la MÊME transaction que la mutation qu'elle trace : une trace écrite
    // à côté survit à un rollback ou manque alors que l'écriture a eu lieu
    // (Constitution §4.2).
    //
    // `ANONYMIZE` et non `RGPD_DELETION` : le CHECK SQL de la migration 003 ne
    // connaît que six valeurs, et [[mcd-dictionnaire]] §audit_logs porte
    // `ANONYMIZE` pour cet évènement. Écart avec l'US signalé pour write-back.
    await writeAuditLog(
      {
        entityType: "users",
        entityId: params.userId,
        action: "ANONYMIZE",
        actorId: params.userId,
        details: { deletion_reason: "client_right_to_be_forgotten" },
      },
      tx,
    );

    return { ok: true };
  });
}

// ─────────────────────────────────────────────────────────────────────────
// Écran « Utilisateurs » - `US-UTILISATEUR-LISTER`, `-AJOUTER`, `-MODIFIER`,
// `-SUPPRIMER` (T-B1-05). Le patron d'administration : jeton de version, diff,
// écriture conditionnée et audit dans une seule transaction.
// ─────────────────────────────────────────────────────────────────────────

type ClientTransaction = Prisma.TransactionClient;

/// Garde du dernier administrateur actif, partagée par la pseudonymisation,
/// la modification des rôles et la désactivation (Constitution §4.2).
///
/// ⚠️ **Sans le verrou de ligne, la garde ne tient pas.** Un `count` en READ
/// COMMITTED ne voit pas l'`UPDATE` non commité de la transaction voisine :
/// deux administrateurs qui se retirent l'un l'autre dans la même fenêtre se
/// comptent mutuellement comme vivants, passent tous les deux, et il n'en reste
/// aucun. Le `count` qui suit est la relecture SOUS verrou, c'est elle qui
/// décide. `ORDER BY "id"` : le trigger prend les mêmes verrous dans le même
/// ordre, sans quoi les deux s'interbloqueraient.
async function resteUnAutreAdministrateur(
  tx: Pick<ClientTransaction, "$queryRaw" | "user">,
  userId: string,
): Promise<boolean> {
  await tx.$queryRaw`
    SELECT "id" FROM "users"
    WHERE "roles" @> ARRAY['ROLE_ADMIN']::varchar[]
      AND "is_active" = true
      AND "deleted_at" IS NULL
    ORDER BY "id"
    FOR UPDATE
  `;

  const autres = await tx.user.count({
    where: {
      id: { not: userId },
      roles: { has: ROLE_ADMIN },
      isActive: true,
      deletedAt: null,
    },
  });
  return autres > 0;
}

/// Statuts qui mobilisent quelqu'un : ceux qui occupent un créneau, et ceux que
/// `desactiverAdresse` refuse de laisser sans destination. Une intervention
/// commencée retient encore son technicien. Sans borne de date : un rendez-vous
/// d'hier non clôturé existe encore (plan validé de T-B1-05, point 4).
const STATUTS_A_VENIR = ["PLANNED", "IN_PROGRESS"] as const;

/// ⚠️ Un comptage, pas un verrou : une réservation commitée dans la même
/// fenêtre n'est pas vue. Limite déclarée, reportée au bloc 2.
async function compterRendezVousAVenir(
  tx: Pick<ClientTransaction, "intervention">,
  userId: string,
  comme: "technicien" | "client_ou_technicien",
): Promise<number> {
  return tx.intervention.count({
    where:
      comme === "technicien"
        ? { techId: userId, status: { in: [...STATUTS_A_VENIR] } }
        : {
            OR: [{ clientId: userId }, { techId: userId }],
            status: { in: [...STATUTS_A_VENIR] },
          },
  });
}

export type StatutCompte = "actif" | "desactive" | "en_attente";

/// DTO d'administration d'un compte. Aucun hash, aucune date de révocation :
/// rien de ce qui authentifie ne traverse.
export type UtilisateurAdmin = {
  id: string;
  email: string;
  firstname: string;
  lastname: string;
  phone: string | null;
  /// Triés : la forme du jeton, de l'audit et des cases cochées.
  roles: string[];
  statut: StatutCompte;
  /// Opaque. Voir `src/lib/db/empreinte.ts`.
  version: string;
};

const SELECTION_ADMIN = {
  id: true,
  email: true,
  firstname: true,
  lastname: true,
  phone: true,
  roles: true,
  isActive: true,
  emailVerifiedAt: true,
} satisfies Prisma.UserSelect;

type LigneCompte = Prisma.UserGetPayload<{ select: typeof SELECTION_ADMIN }>;

/// Deux colonnes, trois statuts (`US-UTILISATEUR-LISTER` §Contexte) : un compte
/// jamais activé et un compte fermé par l'admin sont tous deux inactifs, et
/// c'est `email_verified_at` qui les sépare.
function statutCompte(ligne: {
  isActive: boolean;
  emailVerifiedAt: Date | null;
}): StatutCompte {
  if (ligne.isActive) return "actif";
  return ligne.emailVerifiedAt === null ? "en_attente" : "desactive";
}

/// La **seule** fabrique du DTO admin : le jeton envoyé à la fiche et celui
/// recalculé à l'enregistrement portent sur les mêmes valeurs normalisées.
///
/// L'email n'y est pas, il n'est pas modifiable ici. La vérification y est, en
/// booléen : un invité qui active son compte pendant que la fiche est ouverte
/// la périme. Exportée pour les tests.
export function versUtilisateurAdmin(ligne: LigneCompte): UtilisateurAdmin {
  const roles = [...ligne.roles].sort();

  return {
    id: ligne.id,
    email: ligne.email,
    firstname: ligne.firstname,
    lastname: ligne.lastname,
    phone: ligne.phone,
    roles,
    statut: statutCompte(ligne),
    version: empreinteFiche([
      ligne.firstname,
      ligne.lastname,
      ligne.phone,
      roles.join(","),
      ligne.isActive,
      ligne.emailVerifiedAt !== null,
    ]),
  };
}

/// Le `where` qui refuse d'écrire sur une ligne qui a bougé depuis sa lecture
/// (patron, règle 3). `emailVerifiedAt` y entre en état, pas en valeur :
/// `TIMESTAMP(6)` contre un `Date` à la milliseconde ne se compare pas à
/// l'égalité.
function gardeLigne(ligne: LigneCompte): Prisma.UserWhereInput {
  return {
    id: ligne.id,
    deletedAt: null,
    firstname: ligne.firstname,
    lastname: ligne.lastname,
    phone: ligne.phone,
    roles: { equals: ligne.roles },
    isActive: ligne.isActive,
    emailVerifiedAt: ligne.emailVerifiedAt === null ? null : { not: null },
  };
}

export const TAILLE_PAGE_UTILISATEURS = 10;

/// Chaque mot cherché doit se trouver dans le prénom, le nom ou l'email. Le
/// même prédicat pour tous les filtres de l'écran, « Clients » compris.
function filtreRecherche(recherche: string): Prisma.UserWhereInput[] {
  return recherche
    .split(/\s+/)
    .filter((mot) => mot !== "")
    .map((mot) => ({
      OR: [
        { firstname: { contains: mot, mode: "insensitive" as const } },
        { lastname: { contains: mot, mode: "insensitive" as const } },
        { email: { contains: mot, mode: "insensitive" as const } },
      ],
    }));
}

export type PageUtilisateurs = {
  utilisateurs: UtilisateurAdmin[];
  page: number;
  pages: number;
  total: number;
};

/// Liste paginée des comptes **non effacés**, filtrable par rôle et par nom ou
/// email (`US-UTILISATEUR-LISTER`). Chaque mot cherché doit se trouver dans le
/// prénom, le nom ou l'email : « Inès Garnier » trouve Inès Garnier.
export async function listUtilisateursAdmin(params: {
  page: number;
  role: FiltreRole;
  recherche: string;
}): Promise<PageUtilisateurs> {
  const role = FILTRES_ROLE[params.role];

  const where: Prisma.UserWhereInput = {
    deletedAt: null,
    ...(role === null ? {} : { roles: { has: role } }),
    AND: filtreRecherche(params.recherche),
  };

  // La pagination se compte sur la liste FILTRÉE (patron, pièce Pagination).
  const total = await db.user.count({ where });
  const pages = Math.max(1, Math.ceil(total / TAILLE_PAGE_UTILISATEURS));
  const page = Math.min(Math.max(1, params.page), pages);

  const lignes = await db.user.findMany({
    where,
    select: SELECTION_ADMIN,
    orderBy: [{ lastname: "asc" }, { firstname: "asc" }, { id: "asc" }],
    skip: (page - 1) * TAILLE_PAGE_UTILISATEURS,
    take: TAILLE_PAGE_UTILISATEURS,
  });

  return { utilisateurs: lignes.map(versUtilisateurAdmin), page, pages, total };
}

export async function lireUtilisateurAdmin(
  id: string,
): Promise<UtilisateurAdmin | null> {
  const ligne = await db.user.findFirst({
    where: { id, deletedAt: null },
    select: SELECTION_ADMIN,
  });

  return ligne ? versUtilisateurAdmin(ligne) : null;
}

// ─────────────────────────────────────────────────────────────────────────
// Filtre « Clients » et fiche client - `US-CLIENT-LISTER`, `US-CLIENT-MODIFIER`
// (T-B1-06). Même ligne `users` que la fiche du compte, vue sans les rôles.
// ─────────────────────────────────────────────────────────────────────────

/// Les interventions qui comptent pour un client : planifiées, en cours,
/// faites. Une annulation n'est pas une intervention reçue (plan validé de
/// T-B1-06, point 1).
const STATUTS_COMPTES_CLIENT = ["PLANNED", "IN_PROGRESS", "DONE"] as const;

/// Ligne du filtre « Clients ». Sans jeton : la liste ne s'enregistre pas.
export type ClientAdmin = {
  id: string;
  email: string;
  firstname: string;
  lastname: string;
  phone: string | null;
  /// `users.created_at` : pour un compte invité, la date de l'invitation.
  inscritLe: Date;
  nombreInterventions: number;
  statut: StatutCompte;
};

export type PageClients = {
  clients: ClientAdmin[];
  page: number;
  pages: number;
  total: number;
};

function ordreClients(
  tri: TriClients,
  sens: SensTriClients,
): Prisma.UserOrderByWithRelationInput[] {
  switch (tri) {
    case "nom":
      return [{ lastname: sens }, { firstname: sens }, { id: "asc" }];
    case "inscription":
      return [{ createdAt: sens }, { id: "asc" }];
  }
}

/// Liste paginée des clients non effacés, recherche et tri par l'URL.
/// Le nombre d'interventions est celui où le compte est CLIENT, jamais
/// technicien.
export async function listClientsAdmin(params: {
  page: number;
  recherche: string;
  tri: TriClients;
  sens: SensTriClients;
}): Promise<PageClients> {
  const where: Prisma.UserWhereInput = {
    deletedAt: null,
    roles: { has: ROLE_CLIENT },
    AND: filtreRecherche(params.recherche),
  };

  const total = await db.user.count({ where });
  const pages = Math.max(1, Math.ceil(total / TAILLE_PAGE_UTILISATEURS));
  const page = Math.min(Math.max(1, params.page), pages);

  const lignes = await db.user.findMany({
    where,
    select: {
      id: true,
      email: true,
      firstname: true,
      lastname: true,
      phone: true,
      isActive: true,
      emailVerifiedAt: true,
      createdAt: true,
      _count: {
        select: {
          interventionsAsClient: {
            where: { status: { in: [...STATUTS_COMPTES_CLIENT] } },
          },
        },
      },
    },
    orderBy: ordreClients(params.tri, params.sens),
    skip: (page - 1) * TAILLE_PAGE_UTILISATEURS,
    take: TAILLE_PAGE_UTILISATEURS,
  });

  return {
    clients: lignes.map((ligne) => ({
      id: ligne.id,
      email: ligne.email,
      firstname: ligne.firstname,
      lastname: ligne.lastname,
      phone: ligne.phone,
      inscritLe: ligne.createdAt,
      nombreInterventions: ligne._count.interventionsAsClient,
      statut: statutCompte(ligne),
    })),
    page,
    pages,
    total,
  };
}

/// Un compte non effacé qui porte `ROLE_CLIENT`. Le DTO et le jeton sont ceux
/// de la fiche du compte (une seule fabrique) : un changement de rôle ou une
/// désactivation par un autre administrateur périme aussi la fiche client.
export async function lireClientAdmin(
  id: string,
): Promise<UtilisateurAdmin | null> {
  const ligne = await db.user.findFirst({
    where: { id, deletedAt: null, roles: { has: ROLE_CLIENT } },
    select: SELECTION_ADMIN,
  });

  return ligne ? versUtilisateurAdmin(ligne) : null;
}

export type ResultatModificationClient =
  | { ok: true; nom: string; changements: string[] }
  | { ok: false; reason: "introuvable" | "perime" };

/// Fiche client - `US-CLIENT-MODIFIER` : prénom, nom, téléphone, rien d'autre.
/// Pas de garde de rôle ni de rendez-vous : elles portent sur les rôles, que
/// cette fiche ne touche pas.
export async function modifierClient(
  entree: {
    id: string;
    version: string;
    firstname: string;
    lastname: string;
    phone: string | null;
  },
  actorId: string,
): Promise<ResultatModificationClient> {
  return db.$transaction(async (tx) => {
    const ligne = await tx.user.findFirst({
      where: { id: entree.id, deletedAt: null, roles: { has: ROLE_CLIENT } },
      select: SELECTION_ADMIN,
    });
    if (!ligne) return { ok: false, reason: "introuvable" };

    const avant = versUtilisateurAdmin(ligne);
    if (avant.version !== entree.version)
      return { ok: false, reason: "perime" };

    const diff = diffChamps(
      {
        firstname: avant.firstname,
        lastname: avant.lastname,
        phone: avant.phone,
      },
      {
        firstname: entree.firstname,
        lastname: entree.lastname,
        phone: entree.phone,
      },
    );
    const changements = champsModifies(diff);
    const nom = `${entree.firstname} ${entree.lastname}`;

    if (changements.length === 0) return { ok: true, nom, changements };

    const data: Prisma.UserUpdateManyMutationInput = {};
    if ("firstname" in diff) data.firstname = entree.firstname;
    if ("lastname" in diff) data.lastname = entree.lastname;
    if ("phone" in diff) data.phone = entree.phone;

    const ecriture = await tx.user.updateMany({
      where: gardeLigne(ligne),
      data,
    });
    if (ecriture.count === 0) return { ok: false, reason: "perime" };

    await writeAuditLog(
      {
        entityType: "users",
        entityId: ligne.id,
        action: "UPDATE",
        actorId,
        details: detailsAudit(diff),
      },
      tx,
    );

    return { ok: true, nom, changements };
  });
}

export type ResultatInvitation =
  | { ok: true; id: string; email: string; firstname: string }
  | { ok: false; reason: "email_pris" };

class EmailPris extends Error {}

/// Invitation - `US-UTILISATEUR-AJOUTER`. Le compte, son jeton d'activation et
/// l'audit `CREATE`, dans une seule transaction : un compte sans jeton serait
/// une invitation que personne ne pourra jamais accepter.
///
/// **Aucun provider local** : c'est l'invité qui choisira son mot de passe,
/// et son absence est précisément ce qui le distingue d'un inscrit.
///
/// L'unicité de l'email se tient en base (patron, règle 5) ; la traduction
/// enveloppe la SEULE écriture du compte. L'audit ne porte ni l'email ni le
/// nom : la ligne `users` les porte, et le journal leur survivrait au droit à
/// l'oubli.
export async function inviterUtilisateur(
  champs: { firstname: string; lastname: string; email: string; roles: Role[] },
  actorId: string,
  jeton: { tokenHash: string; expiresAt: Date },
): Promise<ResultatInvitation> {
  try {
    return await db.$transaction(async (tx) => {
      let compte: { id: string; email: string; firstname: string };
      try {
        compte = await tx.user.create({
          data: {
            email: normalizeEmail(champs.email),
            firstname: champs.firstname,
            lastname: champs.lastname,
            roles: champs.roles,
            // `DEFAULT true` sur la colonne : l'omettre ouvrirait un compte
            // sans mot de passe.
            isActive: false,
          },
          select: { id: true, email: true, firstname: true },
        });
      } catch (erreur) {
        if (isPrismaError(erreur, PRISMA_UNIQUE_VIOLATION))
          throw new EmailPris();
        throw erreur;
      }

      await tx.verificationToken.create({
        data: {
          userId: compte.id,
          tokenHash: jeton.tokenHash,
          purpose: EMAIL_VERIFICATION_PURPOSE,
          expiresAt: jeton.expiresAt,
        },
      });

      await writeAuditLog(
        {
          entityType: "users",
          entityId: compte.id,
          action: "CREATE",
          actorId,
          details: detailsAudit({
            roles: { before: null, after: champs.roles },
            isActive: { before: null, after: false },
          }),
        },
        tx,
      );

      return {
        ok: true as const,
        id: compte.id,
        email: compte.email,
        firstname: compte.firstname,
      };
    });
  } catch (erreur) {
    if (erreur instanceof EmailPris) return { ok: false, reason: "email_pris" };
    throw erreur;
  }
}

type RefusCommun = "introuvable" | "perime" | "dernier_admin";

export type ResultatModificationUtilisateur =
  | { ok: true; nom: string; changements: string[] }
  | { ok: false; reason: RefusCommun | "soi_admin" }
  | { ok: false; reason: "rendez_vous"; nombre: number };

/// Modification - `US-UTILISATEUR-MODIFIER` : rôles, prénom, nom, téléphone.
/// Jamais l'email. Les gardes décident dans la transaction, avant écriture :
/// on ne se retire pas son propre rôle admin, le dernier administrateur actif
/// le garde, et un technicien attendu à des rendez-vous garde le sien.
export async function modifierUtilisateur(
  entree: {
    id: string;
    version: string;
    firstname: string;
    lastname: string;
    phone: string | null;
    roles: Role[];
  },
  actorId: string,
): Promise<ResultatModificationUtilisateur> {
  return db.$transaction(async (tx) => {
    const ligne = await tx.user.findFirst({
      where: { id: entree.id, deletedAt: null },
      select: SELECTION_ADMIN,
    });
    if (!ligne) return { ok: false, reason: "introuvable" };

    const avant = versUtilisateurAdmin(ligne);
    if (avant.version !== entree.version)
      return { ok: false, reason: "perime" };

    const roles = [...entree.roles].sort();
    const diff = diffChamps(
      {
        firstname: avant.firstname,
        lastname: avant.lastname,
        phone: avant.phone,
        roles: avant.roles,
      },
      {
        firstname: entree.firstname,
        lastname: entree.lastname,
        phone: entree.phone,
        roles,
      },
    );
    const changements = champsModifies(diff);
    const nom = `${entree.firstname} ${entree.lastname}`;

    if (changements.length === 0) return { ok: true, nom, changements };

    const retireAdmin =
      avant.roles.includes(ROLE_ADMIN) && !roles.includes(ROLE_ADMIN);
    if (retireAdmin) {
      if (ligne.id === actorId) return { ok: false, reason: "soi_admin" };
      // Un administrateur déjà désactivé n'est pas compté parmi les actifs :
      // lui retirer le rôle ne change rien à l'invariant.
      if (ligne.isActive && !(await resteUnAutreAdministrateur(tx, ligne.id))) {
        return { ok: false, reason: "dernier_admin" };
      }
    }

    if (avant.roles.includes(ROLE_TECH) && !roles.includes(ROLE_TECH)) {
      const nombre = await compterRendezVousAVenir(tx, ligne.id, "technicien");
      if (nombre > 0) return { ok: false, reason: "rendez_vous", nombre };
    }

    // Les SEULS champs modifiés.
    const data: Prisma.UserUpdateManyMutationInput = {};
    if ("firstname" in diff) data.firstname = entree.firstname;
    if ("lastname" in diff) data.lastname = entree.lastname;
    if ("phone" in diff) data.phone = entree.phone;
    if ("roles" in diff) data.roles = roles;

    const ecriture = await tx.user.updateMany({
      where: gardeLigne(ligne),
      data,
    });
    if (ecriture.count === 0) return { ok: false, reason: "perime" };

    await writeAuditLog(
      {
        entityType: "users",
        entityId: ligne.id,
        action: "UPDATE",
        actorId,
        details: detailsAudit(diff),
      },
      tx,
    );

    return { ok: true, nom, changements };
  });
}

export type ResultatActivite =
  | { ok: true; nom: string; change: boolean }
  | { ok: false; reason: RefusCommun | "soi_meme" | "en_attente" }
  | { ok: false; reason: "rendez_vous"; nombre: number };

/// Désactivation et réactivation - `US-UTILISATEUR-SUPPRIMER`. Désactiver ne
/// supprime rien : `is_active`, réversible, distinct du droit à l'oubli.
///
/// La désactivation pose aussi `sessions_revoked_at` : l'accès tombe déjà à la
/// requête suivante (le compte est relu à chaque requête), mais sans cette date
/// une réactivation ressusciterait les jetons émis avant la fermeture, là où la
/// SPEC veut l'accès rendu « à sa prochaine connexion » (plan validé, point 5).
export async function changerActiviteUtilisateur(
  entree: { id: string; version: string; actif: boolean },
  actorId: string,
  maintenant: Date,
): Promise<ResultatActivite> {
  return db.$transaction(async (tx) => {
    const ligne = await tx.user.findFirst({
      where: { id: entree.id, deletedAt: null },
      select: SELECTION_ADMIN,
    });
    if (!ligne) return { ok: false, reason: "introuvable" };

    const avant = versUtilisateurAdmin(ligne);
    if (avant.version !== entree.version)
      return { ok: false, reason: "perime" };

    const nom = `${ligne.firstname} ${ligne.lastname}`;
    if (ligne.isActive === entree.actif)
      return { ok: true, nom, change: false };

    if (entree.actif) {
      // Réactiver un compte jamais activé l'ouvrirait sans mot de passe, en
      // contournant l'invitation.
      if (ligne.emailVerifiedAt === null) {
        return { ok: false, reason: "en_attente" };
      }
    } else {
      if (ligne.id === actorId) return { ok: false, reason: "soi_meme" };
      if (
        ligne.roles.includes(ROLE_ADMIN) &&
        !(await resteUnAutreAdministrateur(tx, ligne.id))
      ) {
        return { ok: false, reason: "dernier_admin" };
      }
      const nombre = await compterRendezVousAVenir(
        tx,
        ligne.id,
        "client_ou_technicien",
      );
      if (nombre > 0) return { ok: false, reason: "rendez_vous", nombre };
    }

    const ecriture = await tx.user.updateMany({
      where: gardeLigne(ligne),
      data: entree.actif
        ? { isActive: true }
        : { isActive: false, sessionsRevokedAt: maintenant },
    });
    if (ecriture.count === 0) return { ok: false, reason: "perime" };

    // `UPDATE` et non `DELETE` : la désactivation est réversible, ce n'est pas
    // une suppression (`US-UTILISATEUR-SUPPRIMER` §Cas nominal).
    await writeAuditLog(
      {
        entityType: "users",
        entityId: ligne.id,
        action: "UPDATE",
        actorId,
        details: detailsAudit({
          isActive: { before: ligne.isActive, after: entree.actif },
        }),
      },
      tx,
    );

    return { ok: true, nom, change: true };
  });
}
