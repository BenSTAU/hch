import "server-only";

import { writeAuditLog } from "@/lib/audit/log";
import { normalizeEmail } from "@/lib/auth/email";
import { db } from "@/lib/db/client";
import { isPrismaError, PRISMA_UNIQUE_VIOLATION } from "@/lib/db/prisma-error";

/// Lecture pour la connexion locale. Charge le provider `local` avec
/// l'utilisateur : sans lui, vérifier le mot de passe demanderait un second
/// aller-retour, et chaque aller-retour se paie dans le tunnel SSH.
///
/// `deletedAt: null` filtre les comptes pseudonymisés : le droit à l'oubli a
/// été exercé, l'identité ne doit plus permettre de se connecter. Le compte
/// désactivé (`isActive = false`), lui, est bien renvoyé : c'est l'appelant
/// qui le refuse, avec le même message que les autres causes.
export async function findUserForLogin(email: string) {
  return db.user.findUnique({
    where: { email, deletedAt: null },
    select: {
      id: true,
      roles: true,
      isActive: true,
      authProviders: {
        where: { provider: "local" },
        select: { provider: true, passwordHash: true },
      },
    },
  });
}

/// Remplace le hash du provider local par sa version recalculée au login
/// (ADR-018 §3). Écriture CONDITIONNÉE à l'ancien hash : un mot de passe changé
/// entre la vérification et cette écriture ne matche plus, et n'est pas
/// écrasé. Rend `false` dans ce cas, rien n'est écrit.
export async function replaceLocalPasswordHash(input: {
  userId: string;
  ancienHash: string;
  nouveauHash: string;
}): Promise<boolean> {
  const { count } = await db.authProvider.updateMany({
    where: {
      userId: input.userId,
      provider: "local",
      passwordHash: input.ancienHash,
    },
    data: { passwordHash: input.nouveauHash },
  });
  return count === 1;
}

/// Valeur exigée par le CHECK SQL de la migration 001 : le dictionnaire
/// §verification_tokens fixe l'énumération à `email_verification | password_reset`.
/// Une faute de frappe ne se verrait qu'à l'insertion.
export const EMAIL_VERIFICATION_PURPOSE = "email_verification";

export type SignupAccountState = {
  id: string;
  firstname: string;
  isActive: boolean;
  /// L'email a déjà été vérifié, `users.email_verified_at` non NULL. C'est le
  /// discriminant du renvoi, et il lui faut une colonne DÉDIÉE : `isActive`
  /// confond compte fermé par un administrateur et compte jamais activé, que
  /// [[mcd-dictionnaire]] a consolidés en v2, et l'historique de
  /// `verification_tokens` ne couvre pas les comptes 100 % OAuth Google.
  hasCompletedEmailVerification: boolean;
  /// Le compte a un mot de passe local. Faux pour un compte **invité** par un
  /// administrateur (T-B1-05) qui n'a pas encore choisi le sien : un renvoi
  /// lui adresse l'invitation, jamais un lien d'activation, qui ouvrirait le
  /// compte sans mot de passe.
  hasLocalPassword: boolean;
};

/// Lecture préalable à l'inscription.
///
/// `deletedAt` n'est PAS filtré ici, à la différence de `findUserForLogin` :
/// l'index unique sur `users.email` ne connaît pas cette nuance, et masquer une
/// ligne existante ferait échouer l'insertion sur une contrainte, donc en 500,
/// au lieu du message générique attendu.
export async function findAccountForSignup(
  email: string,
): Promise<SignupAccountState | null> {
  const user = await db.user.findUnique({
    where: { email },
    select: {
      id: true,
      // Le prénom ENREGISTRÉ, pas celui du formulaire : le renvoi part vers une
      // adresse dont l'auteur de la soumission n'est pas forcément le titulaire.
      firstname: true,
      isActive: true,
      emailVerifiedAt: true,
      authProviders: {
        where: { provider: "local" },
        select: { provider: true },
      },
    },
  });

  if (!user) return null;

  return {
    id: user.id,
    firstname: user.firstname,
    isActive: user.isActive,
    hasCompletedEmailVerification: user.emailVerifiedAt !== null,
    hasLocalPassword: user.authProviders.length > 0,
  };
}

/// Crée le compte, son provider local et son premier jeton d'activation, les
/// trois dans la MÊME transaction.
///
/// Sans atomicité, un échec après `users` laisse un compte sans mot de passe et
/// sans jeton : l'email est pris, l'inscription échoue à jamais pour cette
/// personne, et le message générique lui dira que tout va bien.
///
/// **Lève P2002** quand l'email a été pris entre la lecture et l'insertion. La
/// lecture qui précède l'appel n'est PAS dans cette transaction, et ne peut pas
/// l'être sans sérialiser toutes les inscriptions : deux soumissions concurrentes
/// du même email libre passent donc toutes les deux le contrôle, et la seconde
/// heurte l'index unique. C'est l'index qui arbitre.
///
/// Ce module laisse remonter, et n'en décide rien : quelle réponse produire pour
/// le perdant est une décision de parcours, pas de persistance. Elle vit dans
/// `src/lib/actions/auth/signup.ts`.
export async function createLocalAccount(input: {
  email: string;
  firstname: string;
  lastname: string;
  /// `undefined` laisse la colonne NULL : elle est nullable depuis la migration
  /// 004, et le CHECK E.164 passe sur NULL.
  phone?: string | undefined;
  passwordHash: string;
  tokenHash: string;
  expiresAt: Date;
}): Promise<{ userId: string }> {
  return db.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        // Normalisé ICI, et pas seulement dans le schéma Zod de l'appelant :
        // l'index unique de Postgres compare octet par octet, et une écriture
        // qui échapperait au schéma créerait un doublon invisible. Le CHECK
        // SQL `email = lower(email)` est le second filet.
        email: normalizeEmail(input.email),
        firstname: input.firstname,
        lastname: input.lastname,
        phone: input.phone ?? null,
        roles: ["ROLE_CLIENT"],
        // La colonne a `DEFAULT true` : l'omettre créerait un compte utilisable
        // sans avoir vérifié l'email (US-COMPTE-CREER §Cas nominal).
        isActive: false,
      },
      select: { id: true },
    });

    await tx.authProvider.create({
      data: {
        userId: user.id,
        provider: "local",
        passwordHash: input.passwordHash,
      },
    });

    await tx.verificationToken.create({
      data: {
        userId: user.id,
        tokenHash: input.tokenHash,
        purpose: EMAIL_VERIFICATION_PURPOSE,
        expiresAt: input.expiresAt,
      },
    });

    return { userId: user.id };
  });
}

/// Remplace le jeton d'activation en attente, `US-COMPTE-ACTIVER` §Renvoi :
/// « un nouveau token est généré (précédent invalidé) ». Laisser vivre l'ancien
/// donnerait deux liens valides pour un compte, donc deux fenêtres au lieu d'une.
///
/// `usedAt: null` dans le filtre de suppression : les jetons DÉJÀ consommés sont
/// la trace de l'activation, et le discriminant du renvoi. Les effacer rendrait
/// un compte activé indéfiniment éligible au renvoi.
///
/// **Sous verrou consultatif par compte**, comme la réinitialisation (constat
/// B1 de T-V3-05, report de T-B1-05) : sans lui, deux réémissions simultanées
/// laissent chacune leur lien en READ COMMITTED.
export async function replacePendingEmailVerificationToken(input: {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
}): Promise<void> {
  const cle = `email-verification:${input.userId}`;
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${cle}, 0))`;

    await tx.verificationToken.deleteMany({
      where: {
        userId: input.userId,
        purpose: EMAIL_VERIFICATION_PURPOSE,
        usedAt: null,
      },
    });

    await tx.verificationToken.create({
      data: {
        userId: input.userId,
        tokenHash: input.tokenHash,
        purpose: EMAIL_VERIFICATION_PURPOSE,
        expiresAt: input.expiresAt,
      },
    });
  });
}

/// Recherche par **hash**, jamais par jeton clair : le clair ne vit que dans
/// l'URL de l'email (dictionnaire §verification_tokens).
///
/// Un jeton d'un autre usage est traité comme inexistant. Un `password_reset` ne
/// doit pas activer un compte : les deux TTL diffèrent (1 h contre 24 h) et les
/// deux parcours n'ont pas le même niveau de preuve.
///
/// Le jeton d'un compte **sans mot de passe local** l'est aussi : c'est un
/// lien d'invitation (même usage `email_verification`, T-B1-05), et
/// l'activation ouvrirait le compte sans mot de passe. Il ne se consomme que
/// par `/invitation`.
export async function findEmailVerificationToken(tokenHash: string): Promise<{
  id: string;
  userId: string;
  expiresAt: Date;
  usedAt: Date | null;
} | null> {
  const token = await db.verificationToken.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      userId: true,
      purpose: true,
      expiresAt: true,
      usedAt: true,
      user: {
        select: {
          authProviders: {
            where: { provider: "local" },
            select: { provider: true },
          },
        },
      },
    },
  });

  if (!token || token.purpose !== EMAIL_VERIFICATION_PURPOSE) return null;
  if (token.user.authProviders.length === 0) return null;

  return {
    id: token.id,
    userId: token.userId,
    expiresAt: token.expiresAt,
    usedAt: token.usedAt,
  };
}

/// Consomme le jeton et active le compte, dans la même transaction.
///
/// Un jeton consommé sans activation laisse un compte inactivable : le lien ne
/// marche plus, et le renvoi non plus puisqu'un jeton consommé existe désormais.
///
/// `usedAt: null` dans le `where` de l'update est l'anti-rejeu au niveau de la
/// BASE, et pas seulement du contrôle applicatif qui précède. Deux clics
/// simultanés sur le même lien passent tous les deux la lecture ; c'est cette
/// clause qui fait perdre le second, en levant P2025 et en annulant la
/// transaction.
///
/// Le second `where` porte la même logique côté compte : `emailVerifiedAt: null`
/// interdit à un jeton émis AVANT une désactivation administrative de rouvrir le
/// compte, et `deletedAt: null` à un lien de ressusciter une identité
/// pseudonymisée. Sans eux, l'update passerait sur n'importe quel état. Le
/// filtre sur le provider local est le second filet de
/// `findEmailVerificationToken` : un invité ne s'active que par l'invitation.
///
/// **Lève P2025** quand rien n'a matché : course perdue, ou compte devenu
/// inéligible. Comme pour `createLocalAccount`, ce module ne décide pas du
/// message : c'est `src/lib/actions/auth/activate.ts` qui en fait « compte déjà
/// activé », le libellé que la SPEC prévoit pour un jeton consommé.
export async function activateAccountWithToken(input: {
  tokenId: string;
  userId: string;
  now: Date;
}): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.verificationToken.update({
      where: { id: input.tokenId, usedAt: null },
      data: { usedAt: input.now },
    });

    await tx.user.update({
      where: {
        id: input.userId,
        emailVerifiedAt: null,
        deletedAt: null,
        authProviders: { some: { provider: "local" } },
      },
      data: { isActive: true, emailVerifiedAt: input.now },
    });
  });
}

/// Lecture de l'utilisateur courant à partir de l'identifiant porté par la
/// session. Ne remonte que ce que la DAL a le droit d'exposer.
export async function findUserById(id: string) {
  return db.user.findUnique({
    where: { id, deletedAt: null, isActive: true },
    select: {
      id: true,
      email: true,
      firstname: true,
      lastname: true,
      roles: true,
      sessionsRevokedAt: true,
    },
  });
}

// ─────────────────────────────────────────────────────────────────────────
// Réinitialisation du mot de passe - `US-COMPTE-MOT-DE-PASSE-OUBLIE`
// ─────────────────────────────────────────────────────────────────────────

/// Seconde valeur du même CHECK SQL que `EMAIL_VERIFICATION_PURPOSE`.
export const PASSWORD_RESET_PURPOSE = "password_reset";

/// Compte éligible à une réinitialisation : actif, non effacé, porteur d'un
/// mot de passe local. Sans provider local, rien à réinitialiser : en créer un
/// trancherait le rattachement Google et mot de passe, qui revient à Google
/// OAuth (ADR-005), pas à cette US (plan validé de T-V3-05, point 5).
export async function findAccountForPasswordReset(
  email: string,
): Promise<{ id: string; firstname: string } | null> {
  return db.user.findFirst({
    where: {
      email,
      isActive: true,
      deletedAt: null,
      authProviders: { some: { provider: "local" } },
    },
    select: { id: true, firstname: true },
  });
}

/// Une nouvelle demande remplace le lien précédent : deux liens valides pour
/// un compte feraient deux fenêtres d'une heure au lieu d'une.
///
/// **Sous verrou consultatif par compte** (constat B1 du testeur) : en READ
/// COMMITTED, une transaction ne voit pas le jeton non commité d'une autre,
/// n'efface rien et insère le sien. Même remède que `consumeRateLimit`.
export async function replacePendingPasswordResetToken(input: {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
}): Promise<void> {
  const cle = `password-reset:${input.userId}`;
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${cle}, 0))`;

    await tx.verificationToken.deleteMany({
      where: {
        userId: input.userId,
        purpose: PASSWORD_RESET_PURPOSE,
        usedAt: null,
      },
    });

    await tx.verificationToken.create({
      data: {
        userId: input.userId,
        tokenHash: input.tokenHash,
        purpose: PASSWORD_RESET_PURPOSE,
        expiresAt: input.expiresAt,
      },
    });
  });
}

export type PasswordResetToken = {
  id: string;
  userId: string;
  expiresAt: Date;
  usedAt: Date | null;
  /// Termes du contexte de la politique (ADR-018 §4), lus sur le compte.
  /// `null` quand le compte n'est plus éligible depuis l'émission du jeton.
  account: { email: string; firstname: string; lastname: string } | null;
};

/// Recherche par hash. Un jeton d'un autre usage est traité comme inexistant :
/// un lien d'activation ne réinitialise rien.
export async function findPasswordResetToken(
  tokenHash: string,
): Promise<PasswordResetToken | null> {
  const token = await db.verificationToken.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      userId: true,
      purpose: true,
      expiresAt: true,
      usedAt: true,
      user: {
        select: {
          email: true,
          firstname: true,
          lastname: true,
          isActive: true,
          deletedAt: true,
          authProviders: {
            where: { provider: "local" },
            select: { provider: true },
          },
        },
      },
    },
  });

  if (!token || token.purpose !== PASSWORD_RESET_PURPOSE) return null;

  const { user } = token;
  const eligible =
    user.isActive && user.deletedAt === null && user.authProviders.length > 0;

  return {
    id: token.id,
    userId: token.userId,
    expiresAt: token.expiresAt,
    usedAt: token.usedAt,
    account: eligible
      ? {
          email: user.email,
          firstname: user.firstname,
          lastname: user.lastname,
        }
      : null,
  };
}

/// Levée pour annuler la transaction quand une écriture ne trouve plus sa
/// ligne : le jeton y est déjà marqué consommé, et seule une levée l'annule.
class ReinitialisationAnnulee extends Error {}

/// Pose le nouveau mot de passe, en une transaction : jeton consommé, autres
/// liens effacés, hash remplacé, sessions révoquées (ADR-018 §8), audit.
///
/// La garde du jeton revérifie usage, consommation et échéance : la lecture
/// de l'action précède la transaction, et un jeton consommé ou échu entre les
/// deux doit perdre ICI. Deux soumissions simultanées passent la lecture ; la
/// seconde trouve la ligne déjà consommée, `count: 0`.
///
/// Rend `false` quand une garde ne retient rien, sans rien écrire. Une panne
/// de base remonte : ce n'est pas un refus.
export async function resetPasswordWithToken(input: {
  tokenId: string;
  userId: string;
  passwordHash: string;
  now: Date;
}): Promise<boolean> {
  try {
    await db.$transaction(async (tx) => {
      const consomme = await tx.verificationToken.updateMany({
        where: {
          id: input.tokenId,
          userId: input.userId,
          purpose: PASSWORD_RESET_PURPOSE,
          usedAt: null,
          expiresAt: { gt: input.now },
        },
        data: { usedAt: input.now },
      });
      if (consomme.count === 0) throw new ReinitialisationAnnulee();

      await tx.verificationToken.deleteMany({
        where: {
          userId: input.userId,
          purpose: PASSWORD_RESET_PURPOSE,
          usedAt: null,
        },
      });

      const revoque = await tx.user.updateMany({
        where: { id: input.userId, isActive: true, deletedAt: null },
        data: { sessionsRevokedAt: input.now },
      });
      if (revoque.count === 0) throw new ReinitialisationAnnulee();

      const remplace = await tx.authProvider.updateMany({
        where: { userId: input.userId, provider: "local" },
        data: { passwordHash: input.passwordHash },
      });
      if (remplace.count === 0) throw new ReinitialisationAnnulee();

      // Le motif seul, aucun hash : le diff avant/après du dictionnaire
      // (§audit_logs) n'a pas de sens pour un secret.
      await writeAuditLog(
        {
          entityType: "auth_providers",
          entityId: input.userId,
          action: "UPDATE",
          actorId: input.userId,
          details: { reason: "password_reset" },
        },
        tx,
      );
    });
  } catch (error) {
    if (error instanceof ReinitialisationAnnulee) return false;
    throw error;
  }
  return true;
}

// ─────────────────────────────────────────────────────────────────────────
// Invitation - `US-UTILISATEUR-AJOUTER` (T-B1-05)
// ─────────────────────────────────────────────────────────────────────────

/// Même forme que le jeton de réinitialisation : l'écran partagé « Définir un
/// mot de passe » lit l'un comme l'autre.
export type InvitationToken = PasswordResetToken;

/// Recherche par hash. Un jeton d'invitation est un `email_verification`
/// (SPEC, dictionnaire) dont le compte est un **invité** : inactif, jamais
/// vérifié, non effacé, sans mot de passe local. Le lien d'activation d'une
/// inscription n'en est pas un : il poserait un second mot de passe sans la
/// preuve du premier.
export async function findInvitationToken(
  tokenHash: string,
): Promise<InvitationToken | null> {
  const token = await db.verificationToken.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      userId: true,
      purpose: true,
      expiresAt: true,
      usedAt: true,
      user: {
        select: {
          email: true,
          firstname: true,
          lastname: true,
          isActive: true,
          deletedAt: true,
          emailVerifiedAt: true,
          authProviders: {
            where: { provider: "local" },
            select: { provider: true },
          },
        },
      },
    },
  });

  if (!token || token.purpose !== EMAIL_VERIFICATION_PURPOSE) return null;

  const { user } = token;
  const invite =
    !user.isActive &&
    user.deletedAt === null &&
    user.emailVerifiedAt === null &&
    user.authProviders.length === 0;

  return {
    id: token.id,
    userId: token.userId,
    expiresAt: token.expiresAt,
    usedAt: token.usedAt,
    account: invite
      ? {
          email: user.email,
          firstname: user.firstname,
          lastname: user.lastname,
        }
      : null,
  };
}

/// Levée pour annuler la transaction quand une garde ne retient rien.
class InvitationAnnulee extends Error {}

/// Accepte l'invitation, en une transaction : jeton consommé sous garde,
/// autres liens du compte effacés, compte activé et vérifié, mot de passe
/// local posé. Aucun audit, comme l'activation : Constitution §4.2 borne le
/// journal, et l'invitation est déjà tracée à sa création.
///
/// Chaque garde revérifie ce que l'action a lu avant la transaction. De deux
/// soumissions simultanées du même lien, la seconde trouve le jeton consommé ;
/// un compte désactivé, effacé ou doté d'un mot de passe entre-temps ne passe
/// pas le `where` du compte. Rend `false` sans rien écrire ; une panne de base
/// remonte.
export async function acceptInvitationWithToken(input: {
  tokenId: string;
  userId: string;
  passwordHash: string;
  now: Date;
}): Promise<boolean> {
  try {
    await db.$transaction(async (tx) => {
      const consomme = await tx.verificationToken.updateMany({
        where: {
          id: input.tokenId,
          userId: input.userId,
          purpose: EMAIL_VERIFICATION_PURPOSE,
          usedAt: null,
          expiresAt: { gt: input.now },
        },
        data: { usedAt: input.now },
      });
      if (consomme.count === 0) throw new InvitationAnnulee();

      await tx.verificationToken.deleteMany({
        where: {
          userId: input.userId,
          purpose: EMAIL_VERIFICATION_PURPOSE,
          usedAt: null,
        },
      });

      const active = await tx.user.updateMany({
        where: {
          id: input.userId,
          isActive: false,
          deletedAt: null,
          emailVerifiedAt: null,
          authProviders: { none: { provider: "local" } },
        },
        data: { isActive: true, emailVerifiedAt: input.now },
      });
      if (active.count === 0) throw new InvitationAnnulee();

      try {
        await tx.authProvider.create({
          data: {
            userId: input.userId,
            provider: "local",
            passwordHash: input.passwordHash,
          },
        });
      } catch (error) {
        // `UNIQUE (user_id, provider)` : un provider posé entre la garde du
        // compte et cette écriture. Course perdue, pas une panne.
        if (isPrismaError(error, PRISMA_UNIQUE_VIOLATION)) {
          throw new InvitationAnnulee();
        }
        throw error;
      }
    });
  } catch (error) {
    if (error instanceof InvitationAnnulee) return false;
    throw error;
  }
  return true;
}
