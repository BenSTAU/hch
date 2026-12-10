// @vitest-environment node
//
// `pseudonymiserCompte` - le droit à l'oubli, seule mutation **irréversible**
// du parcours client. Ce qui est éprouvé ici n'est pas « la fonction écrit les
// bonnes valeurs » mais les quatre propriétés dont dépend la déclaration faite
// au client dans `/politique-confidentialite` :
//
//   · rien n'est effacé sans que le mot de passe ait été vérifié ;
//   · la trace d'audit part dans la MÊME transaction que l'effacement, sinon
//     elle ment (Constitution §4.2) ;
//   · le point GPS du domicile part avec l'adresse, pas seulement la rue ;
//   · l'historique d'intervention n'est jamais touché.
import { beforeEach, describe, expect, it, vi } from "vitest";

const userFindUnique = vi.fn();
const userUpdate = vi.fn();
const userCount = vi.fn();
const userFindFirst = vi.fn();
const userUpdateMany = vi.fn();
const userCreate = vi.fn();
const verificationTokenCreate = vi.fn();
const interventionCount = vi.fn();
const authProviderDeleteMany = vi.fn();
const verificationTokenDeleteMany = vi.fn();
const addressUpdateMany = vi.fn();
const executeRaw = vi.fn();
const auditCreate = vi.fn();
const authProviderFindUnique = vi.fn();
const cycleUpdateMany = vi.fn();
const rateLimitDeleteMany = vi.fn();
/// Le `SELECT … FOR UPDATE` qui sérialise les suppressions d'administrateurs.
const queryRaw = vi.fn();

/// Le faux client transactionnel, et ce qu'il OBSERVE : le rappel a-t-il rendu
/// une valeur (commit) ou levé (rollback) ? Même modèle que
/// `interventions.test.ts`.
///
/// La file d'attente de verrous d'`interventions.test.ts` n'est pas reprise :
/// le `SELECT … FOR UPDATE` de la garde des administrateurs est observé ici
/// dans sa FORME et son ORDRE, pas dans son effet, dont la modélisation
/// reviendrait à rejouer notre propre hypothèse sur PostgreSQL. L'anti-rejeu
/// du compte ne repose sur aucun verrou : c'est la clause `deletedAt: null`,
/// prouvée en base par l'E2E.
const commits: string[] = [];
const rollbacks: string[] = [];

/// Tout ce que le helper touche sur le client transactionnel, dans l'ordre.
///
/// Un `expect(...).not.toHaveBeenCalled()` par modèle non désiré ne vaut rien :
/// il faut connaître d'avance le modèle qu'on redoute. Ce journal-ci prend le
/// problème par l'autre bout et permet d'asserter l'ensemble EXACT des tables
/// écrites, donc de rougir quand une écriture apparaît, quelle qu'elle soit.
const modelesTouches: string[] = [];

function creerTx() {
  const client = {
    user: {
      findUnique: (args: unknown) => userFindUnique(args),
      update: (args: unknown) => userUpdate(args),
      count: (args: unknown) => userCount(args),
      findFirst: (args: unknown) => userFindFirst(args),
      updateMany: (args: unknown) => userUpdateMany(args),
      create: (args: unknown) => userCreate(args),
    },
    authProvider: {
      deleteMany: (args: unknown) => authProviderDeleteMany(args),
    },
    verificationToken: {
      deleteMany: (args: unknown) => verificationTokenDeleteMany(args),
      create: (args: unknown) => verificationTokenCreate(args),
    },
    intervention: { count: (args: unknown) => interventionCount(args) },
    address: { updateMany: (args: unknown) => addressUpdateMany(args) },
    cycle: { updateMany: (args: unknown) => cycleUpdateMany(args) },
    rateLimit: { deleteMany: (args: unknown) => rateLimitDeleteMany(args) },
    $executeRaw: (strings: TemplateStringsArray, ...valeurs: unknown[]) =>
      executeRaw(strings.join("?"), valeurs),
    $queryRaw: (strings: TemplateStringsArray, ...valeurs: unknown[]) =>
      queryRaw(strings.join("?"), valeurs),
    auditLog: { create: (args: unknown) => auditCreate(args) },
  };

  return new Proxy(client, {
    get(cible, propriete, recepteur) {
      if (typeof propriete === "string") modelesTouches.push(propriete);
      return Reflect.get(cible, propriete, recepteur);
    },
  });
}

type FauxTx = ReturnType<typeof creerTx>;

const transaction = vi.fn(async (rappel: (client: FauxTx) => unknown) => {
  try {
    const valeur = await rappel(creerTx());
    commits.push("commit");
    return valeur;
  } catch (erreur) {
    rollbacks.push("rollback");
    throw erreur;
  }
});

/// Le client HORS transaction. Espions distincts de ceux du client
/// transactionnel : un `expect(userCount).not.toHaveBeenCalled()` qui
/// compterait aussi les lectures de liste ne prouverait plus rien.
const dbUserCount = vi.fn();
const dbUserFindMany = vi.fn();
const dbUserFindFirst = vi.fn();

vi.mock("@/lib/db/client", () => ({
  db: {
    $transaction: (rappel: (client: FauxTx) => unknown) => transaction(rappel),
    // Hors transaction, délibérément : la lecture du hash précède l'ouverture
    // de la transaction, et le test doit pouvoir le constater.
    authProvider: {
      findUnique: (args: unknown) => authProviderFindUnique(args),
    },
    // La liste et la fiche lisent hors transaction : ce sont des lectures.
    user: {
      count: (args: unknown) => dbUserCount(args),
      findMany: (args: unknown) => dbUserFindMany(args),
      findFirst: (args: unknown) => dbUserFindFirst(args),
    },
  },
}));

const verifyPassword = vi.fn();
vi.mock("@/lib/auth/password", () => ({
  verifyPassword: (clair: string, hash: string) => verifyPassword(clair, hash),
}));

const {
  changerActiviteUtilisateur,
  inviterUtilisateur,
  lireClientAdmin,
  lireUtilisateurAdmin,
  listClientsAdmin,
  listUtilisateursAdmin,
  modifierClient,
  modifierUtilisateur,
  TAILLE_PAGE_UTILISATEURS,
  versUtilisateurAdmin,
  pseudonymiserCompte,
  emailPseudonyme,
  MARQUE_PSEUDONYME,
  PRENOM_PSEUDONYME,
  NOM_PSEUDONYME,
  RUE_PSEUDONYME,
} = await import("./users");

const UTILISATEUR = "11111111-1111-4111-8111-111111111111";
const MAINTENANT = new Date("2026-08-11T10:00:00.000Z");

function appeler(motDePasse = "correct") {
  return pseudonymiserCompte({
    userId: UTILISATEUR,
    motDePasse,
    maintenant: MAINTENANT,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  commits.length = 0;
  rollbacks.length = 0;
  modelesTouches.length = 0;

  // Réassignés et pas seulement effacés : `clearAllMocks` remet les compteurs à
  // zéro, il ne retire pas une implémentation posée par un test précédent - un
  // `mockRejectedValue` fuirait sur tout ce qui suit.
  userUpdate.mockResolvedValue(undefined);
  authProviderDeleteMany.mockResolvedValue({ count: 1 });
  verificationTokenDeleteMany.mockResolvedValue({ count: 0 });
  addressUpdateMany.mockResolvedValue({ count: 1 });
  cycleUpdateMany.mockResolvedValue({ count: 0 });
  rateLimitDeleteMany.mockResolvedValue({ count: 0 });
  executeRaw.mockResolvedValue(1);
  queryRaw.mockResolvedValue([]);
  auditCreate.mockResolvedValue(undefined);
  authProviderFindUnique.mockResolvedValue({ passwordHash: "$2b$10$hash" });
  verifyPassword.mockResolvedValue(true);
  userFindUnique.mockResolvedValue({
    roles: ["ROLE_CLIENT"],
    email: "camille@exemple.fr",
  });
  userCount.mockResolvedValue(1);
});

describe("pseudonymiserCompte - ce qui empêche d'écrire", () => {
  it("refuse un compte sans mot de passe local sans ouvrir de transaction", async () => {
    authProviderFindUnique.mockResolvedValue(null);

    const resultat = await appeler();

    expect(resultat).toEqual({ ok: false, reason: "sans_mot_de_passe" });
    // La propriété qui compte n'est pas le libellé du refus : c'est qu'un
    // compte Google pur ne peut PAS déclencher la transaction, donc ne peut pas
    // être effacé par une confirmation que personne n'a pu fournir.
    expect(transaction).not.toHaveBeenCalled();
  });

  it("traite un provider local sans hash comme un compte sans mot de passe", async () => {
    // `password_hash` est NULLable et vaut NULL en OAuth pur : une ligne
    // `auth_providers` existante ne prouve pas qu'un mot de passe existe.
    authProviderFindUnique.mockResolvedValue({ passwordHash: null });

    const resultat = await appeler();

    expect(resultat).toEqual({ ok: false, reason: "sans_mot_de_passe" });
    expect(transaction).not.toHaveBeenCalled();
  });

  it("refuse un mot de passe faux sans ouvrir de transaction", async () => {
    verifyPassword.mockResolvedValue(false);

    const resultat = await appeler("faux");

    expect(resultat).toEqual({ ok: false, reason: "mot_de_passe_invalide" });
    expect(transaction).not.toHaveBeenCalled();
    expect(userUpdate).not.toHaveBeenCalled();
  });

  it("vérifie le mot de passe contre le hash stocké, pas contre autre chose", async () => {
    await appeler("secret-du-client");

    expect(verifyPassword).toHaveBeenCalledWith(
      "secret-du-client",
      "$2b$10$hash",
    );
  });

  it("lit le hash du provider `local`, jamais celui d'un autre fournisseur", async () => {
    // Rien n'éprouvait QUEL identifiant sert de second facteur. Le test
    // précédent prouve que le hash lu est bien celui comparé, pas qu'il vient
    // de la bonne ligne : `auth_providers` porte un couple (userId, provider)
    // et `password_hash` est NULLable sur les deux. Une lecture élargie -
    // `findFirst({ where: { userId } })` - rendrait le premier provider venu, et
    // la confirmation de la suppression la plus irréversible du produit se
    // ferait contre un secret que l'US ne désigne pas.
    await appeler();

    expect(authProviderFindUnique).toHaveBeenCalledWith({
      where: { userId_provider: { userId: UTILISATEUR, provider: "local" } },
      select: { passwordHash: true },
    });
  });

  it("refuse le dernier administrateur actif, et n'écrit rien", async () => {
    userFindUnique.mockResolvedValue({
      roles: ["ROLE_ADMIN"],
      email: "camille@exemple.fr",
    });
    userCount.mockResolvedValue(0);

    const resultat = await appeler();

    expect(resultat).toEqual({ ok: false, reason: "dernier_admin" });
    expect(userUpdate).not.toHaveBeenCalled();
    expect(addressUpdateMany).not.toHaveBeenCalled();
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it("déclenche la garde sur un compte qui cumule les rôles", async () => {
    // `users.roles` est un TABLEAU (dictionnaire §users) : l'administrateur du
    // seed porte aussi `ROLE_CLIENT`, et c'est le cas nominal, pas un cas
    // tordu. Une garde écrite `roles[0] === "ROLE_ADMIN"` ou
    // `roles.length === 1` passerait les huit autres tests de ce fichier et
    // laisserait le dernier administrateur s'effacer.
    userFindUnique.mockResolvedValue({
      roles: ["ROLE_CLIENT", "ROLE_ADMIN"],
    });
    userCount.mockResolvedValue(0);

    await expect(appeler()).resolves.toEqual({
      ok: false,
      reason: "dernier_admin",
    });
    expect(userUpdate).not.toHaveBeenCalled();
  });

  it("laisse partir un administrateur quand il en reste un autre", async () => {
    userFindUnique.mockResolvedValue({
      roles: ["ROLE_ADMIN"],
      email: "camille@exemple.fr",
    });
    userCount.mockResolvedValue(1);

    await expect(appeler()).resolves.toEqual({ ok: true });
    expect(userUpdate).toHaveBeenCalled();
  });

  it("ne compte les administrateurs restants que parmi les comptes vivants", async () => {
    userFindUnique.mockResolvedValue({
      roles: ["ROLE_ADMIN"],
      email: "camille@exemple.fr",
    });

    await appeler();

    // Un admin désactivé ou déjà pseudonymisé ne peut plus administrer : le
    // compter comme remplaçant laisserait le produit sans aucun administrateur
    // utilisable, ce que Constitution §4.2 interdit.
    expect(userCount).toHaveBeenCalledWith({
      where: {
        id: { not: UTILISATEUR },
        roles: { has: "ROLE_ADMIN" },
        isActive: true,
        deletedAt: null,
      },
    });
  });

  it("n'interroge pas la garde du dernier admin pour un client", async () => {
    await appeler();

    expect(userCount).not.toHaveBeenCalled();
  });

  it("rend un succès sans rien écrire quand le compte est déjà pseudonymisé", async () => {
    // Double soumission, ou lien rejoué. Du point de vue de l'appelant il n'y a
    // plus rien à effacer : c'est un succès, pas une erreur à lui montrer.
    userFindUnique.mockResolvedValue(null);

    await expect(appeler()).resolves.toEqual({ ok: true });
    expect(userUpdate).not.toHaveBeenCalled();
    expect(auditCreate).not.toHaveBeenCalled();
  });
});

describe("pseudonymiserCompte - ce qui est écrit", () => {
  it("remplace les quatre champs identifiants par les valeurs de PLAN S2 T6", async () => {
    await appeler();

    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: UTILISATEUR, deletedAt: null },
      data: {
        firstname: PRENOM_PSEUDONYME,
        lastname: NOM_PSEUDONYME,
        email: emailPseudonyme(UTILISATEUR),
        phone: null,
        isActive: false,
        deletedAt: MAINTENANT,
      },
    });
  });

  it("porte l'anti-rejeu dans le where de l'update, pas seulement dans la lecture", async () => {
    await appeler();

    // Deux soumissions concurrentes passent toutes les deux la lecture. C'est
    // cette clause qui fait perdre la seconde, au niveau de la BASE.
    const [args] = userUpdate.mock.calls[0] as [{ where: { deletedAt: null } }];
    expect(args.where.deletedAt).toBeNull();
  });

  it("compose l'email pseudonyme sur un domaine qui n'existe pas", async () => {
    expect(emailPseudonyme(UTILISATEUR)).toBe(
      `deleted-${UTILISATEUR}@anon.local`,
    );
    // Minuscules : le CHECK `users_email_normalized` impose `email = lower(email)`,
    // et une majuscule ferait échouer l'update - donc l'effacement.
    expect(emailPseudonyme(UTILISATEUR)).toBe(
      emailPseudonyme(UTILISATEUR).toLowerCase(),
    );
  });

  it("supprime les identifiants d'authentification et les jetons en attente", async () => {
    await appeler();

    expect(authProviderDeleteMany).toHaveBeenCalledWith({
      where: { userId: UTILISATEUR },
    });
    expect(verificationTokenDeleteMany).toHaveBeenCalledWith({
      where: { userId: UTILISATEUR },
    });
  });

  it("anonymise la rue et retire l'adresse du sélecteur", async () => {
    await appeler();

    expect(addressUpdateMany).toHaveBeenCalledWith({
      where: { userId: UTILISATEUR },
      data: { street: RUE_PSEUDONYME, label: null, isActive: false },
    });
  });

  it("efface le point GPS du domicile, et pas seulement la rue", async () => {
    await appeler();

    // La propriété la plus importante du lot, et celle qu'aucune écriture
    // Prisma ne peut porter : `location` est une colonne `Unsupported`. Sans
    // cette requête, effacer la rue garderait la donnée LA PLUS précise et
    // n'effacerait que la moins sensible - exactement ce que l'amendement du
    // 2026-08-11 à S4 §4.5 refuse pour les photos.
    expect(executeRaw).toHaveBeenCalledTimes(1);
    const [gabarit, valeurs] = executeRaw.mock.calls[0] as [string, unknown[]];
    expect(gabarit).toMatch(/UPDATE "addresses" SET "location" = NULL/);
    expect(gabarit).toMatch(/WHERE "user_id" =/);
    expect(valeurs).toEqual([UTILISATEUR]);
  });

  it("écrit la trace d'audit dans la transaction, avec l'action du dictionnaire", async () => {
    await appeler();

    expect(auditCreate).toHaveBeenCalledWith({
      data: {
        entityType: "users",
        entityId: UTILISATEUR,
        // `ANONYMIZE`, pas `RGPD_DELETION` : le CHECK SQL de la migration 003
        // ne connaît que six valeurs, et une valeur hors liste ferait échouer
        // l'insertion, donc la suppression qu'elle devait tracer.
        action: "ANONYMIZE",
        // L'acteur est le client lui-même, pas un administrateur.
        actorId: UTILISATEUR,
        details: { deletion_reason: "client_right_to_be_forgotten" },
      },
    });
    expect(commits).toHaveLength(1);
    expect(rollbacks).toHaveLength(0);
  });

  it("n'écrit la trace que si l'effacement a eu lieu", async () => {
    // Une trace d'audit qui survit au rollback de la mutation qu'elle décrit
    // est pire qu'une trace absente : c'est la pièce qu'on produit en cas de
    // contestation. Le seul moyen de le garantir est de la faire échouer AVEC.
    userUpdate.mockRejectedValue(new Error("perte de connexion"));

    await expect(appeler()).rejects.toThrow("perte de connexion");

    expect(auditCreate).not.toHaveBeenCalled();
    expect(rollbacks).toHaveLength(1);
    expect(commits).toHaveLength(0);
  });

  it("n'écrit rien de plus quand l'anti-rejeu de la base fait perdre la course", async () => {
    // Le commentaire du helper décrit ce chemin - « deux soumissions
    // concurrentes passent toutes les deux la lecture, c'est cette clause qui
    // fait perdre la seconde en levant P2025 » - et rien ne l'éprouvait. Le
    // perdant lève DEPUIS l'update, c'est-à-dire APRÈS la lecture des rôles et
    // AVANT les quatre écritures qui suivent : ce qui compte est qu'il ne
    // laisse pas une moitié d'effacement derrière lui.
    //
    // ⚠️ Le perdant d'une course rend `{ ok: true }`, comme le rejeu
    // séquentiel : les deux chemins mènent au même état final. Le compte EST
    // effacé, et laisser quelqu'un devant « une erreur est survenue » sur une
    // opération irréversible réussie serait le défaut.
    //
    // Ce que le test continue de tenir, et qui est l'essentiel : le perdant ne
    // laisse **aucune moitié d'effacement** derrière lui.
    userUpdate.mockRejectedValue(
      Object.assign(new Error("Record to update not found."), {
        code: "P2025",
      }),
    );

    await expect(appeler()).resolves.toEqual({ ok: true });

    expect(authProviderDeleteMany).not.toHaveBeenCalled();
    expect(verificationTokenDeleteMany).not.toHaveBeenCalled();
    expect(addressUpdateMany).not.toHaveBeenCalled();
    expect(executeRaw).not.toHaveBeenCalled();
    expect(cycleUpdateMany).not.toHaveBeenCalled();
    expect(rateLimitDeleteMany).not.toHaveBeenCalled();
    expect(auditCreate).not.toHaveBeenCalled();
    // Et il ne fait pas échouer la transaction : il n'y a rien à annuler, la
    // voisine a déjà tout commité.
    expect(rollbacks).toHaveLength(0);
  });

  it("laisse remonter une panne d'écriture qui n'est pas une course", async () => {
    // La contrepartie du test ci-dessus : seul P2025 devient un succès. Une
    // panne quelconque doit continuer de faire échouer la transaction, sinon
    // l'écran annoncerait un effacement qui n'a pas eu lieu.
    userUpdate.mockRejectedValue(
      Object.assign(new Error("deadlock detected"), { code: "P2034" }),
    );

    await expect(appeler()).rejects.toThrow(/deadlock/);
    expect(rollbacks).toHaveLength(1);
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it("ne touche à aucune table au-delà des sept attendues", async () => {
    await appeler();

    // L'obligation comptable de dix ans porte sur `interventions`, `payments`
    // et `photos`, et c'est ce que la politique de confidentialité déclare au
    // client. L'assertion est volontairement **exhaustive** plutôt que ciblée :
    // une écriture ajoutée ici sur n'importe quelle autre table fait rougir ce
    // test, y compris une table qui n'existe pas encore aujourd'hui.
    //
    // ⚠️ `cycles` et `rate_limits` en font partie : ils portent des données
    // personnelles qu'aucune obligation comptable ne couvre. Les omettre de
    // cette liste ferait rougir le test le jour où quelqu'un les effacerait
    // bien, et le laisserait vert tant que personne ne le ferait.
    expect(new Set(modelesTouches)).toEqual(
      new Set([
        "user",
        "authProvider",
        "verificationToken",
        "address",
        "cycle",
        "rateLimit",
        "$executeRaw",
        "auditLog",
      ]),
    );
  });

  it("anonymise les vélos sans casser leur clé étrangère", async () => {
    await appeler();

    // Supprimer les lignes casserait `interventions.cycle_id` le jour où
    // quelque chose l'écrira, et transformerait un droit à l'oubli en perte
    // d'historique. `brand` est NOT NULL, les deux autres colonnes tombent.
    expect(cycleUpdateMany).toHaveBeenCalledWith({
      where: { userId: UTILISATEUR },
      data: { brand: MARQUE_PSEUDONYME, model: null, year: null },
    });
  });

  it("purge les compteurs de rate-limit portant l'ancienne adresse", async () => {
    await appeler();

    // La table n'a aucune clé étrangère et sa purge est opportuniste : sans ce
    // geste, l'adresse réelle survit à son propre effacement jusqu'à ce qu'un
    // visiteur quelconque déclenche la purge des lignes de plus de 24 h.
    //
    // `reset:` manquait depuis T-V3-05 (constat de T-B1-08) ; `suppression:`
    // est le compteur de cette action même.
    expect(rateLimitDeleteMany).toHaveBeenCalledWith({
      where: {
        key: {
          in: [
            "login:camille@exemple.fr",
            "activation:camille@exemple.fr",
            "reset:camille@exemple.fr",
            `suppression:${UTILISATEUR}`,
          ],
        },
      },
    });
  });

  it("verrouille les administrateurs avant de compter les remplaçants", async () => {
    userFindUnique.mockResolvedValue({
      roles: ["ROLE_ADMIN"],
      email: "camille@exemple.fr",
    });

    await appeler();

    // 🐛 Sans ce verrou, deux administrateurs qui se suppriment simultanément
    // se comptent mutuellement comme vivants et passent tous les deux : il n'en
    // reste aucun, l'état est irrécupérable par l'interface. Le trigger de
    // PLAN S2 §5.2 (T-B1-05) est un second filet, pas une raison d'ôter le
    // premier.
    const [gabarit] = queryRaw.mock.calls[0] as [string];
    expect(gabarit).toMatch(/FOR UPDATE/);
    expect(gabarit).toMatch(/ROLE_ADMIN/);
    // Le verrou est pris AVANT le comptage : l'inverse ne protégerait rien.
    expect(queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      userCount.mock.invocationCallOrder[0] as number,
    );
  });

  it("ne verrouille rien pour un client", async () => {
    await appeler();

    // Le verrou sérialise les suppressions d'administrateurs entre elles, et
    // elles seules : le faire payer à tous les clients transformerait un
    // parcours self-service en file d'attente.
    expect(queryRaw).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Écran « Utilisateurs » (T-B1-05) : invitation, modification, activité.
//
// Ce que ce bloc éprouve : les gardes décident DANS la transaction, avant
// toute écriture, et un refus n'écrit rien ; le verrou des administrateurs
// précède le compte des remplaçants. L'effet du verrou sous vraie
// concurrence, lui, est prouvé contre PostgreSQL (`users.db.test.ts`).
// ─────────────────────────────────────────────────────────────────────────

const ADMIN_ACTEUR = "22222222-2222-4222-8222-222222222222";
const CIBLE = "33333333-3333-4333-8333-333333333333";
const VERIFIE = new Date("2026-08-01T08:00:00.000Z");

type LigneCompte = {
  id: string;
  email: string;
  firstname: string;
  lastname: string;
  phone: string | null;
  roles: string[];
  isActive: boolean;
  emailVerifiedAt: Date | null;
};

function ligne(surcharge: Partial<LigneCompte> = {}): LigneCompte {
  return {
    id: CIBLE,
    email: "ines.garnier@exemple.fr",
    firstname: "Inès",
    lastname: "Garnier",
    phone: "+33612345678",
    roles: ["ROLE_TECH"],
    isActive: true,
    emailVerifiedAt: VERIFIE,
    ...surcharge,
  };
}

function fiche(compte: LigneCompte) {
  const { version } = versUtilisateurAdmin(compte);
  return {
    id: compte.id,
    version,
    firstname: compte.firstname,
    lastname: compte.lastname,
    phone: compte.phone,
    roles: [...compte.roles].sort() as (
      "ROLE_ADMIN" | "ROLE_TECH" | "ROLE_CLIENT"
    )[],
  };
}

/// Toutes les écritures possibles d'une fiche de compte.
function ecritures(): number {
  return (
    userUpdateMany.mock.calls.length +
    userUpdate.mock.calls.length +
    auditCreate.mock.calls.length
  );
}

describe("versUtilisateurAdmin - le statut et le jeton", () => {
  it("lit trois statuts sur deux colonnes", () => {
    expect(versUtilisateurAdmin(ligne()).statut).toBe("actif");
    expect(versUtilisateurAdmin(ligne({ isActive: false })).statut).toBe(
      "desactive",
    );
    expect(
      versUtilisateurAdmin(ligne({ isActive: false, emailVerifiedAt: null }))
        .statut,
    ).toBe("en_attente");
  });

  it("donne le même jeton quel que soit l'ordre des rôles", () => {
    const a = versUtilisateurAdmin(
      ligne({ roles: ["ROLE_TECH", "ROLE_ADMIN"] }),
    );
    const b = versUtilisateurAdmin(
      ligne({ roles: ["ROLE_ADMIN", "ROLE_TECH"] }),
    );
    expect(a.version).toBe(b.version);
  });

  it("périme le jeton quand l'invité active son compte", () => {
    // Un administrateur qui a ouvert la fiche « en attente » ne doit pas
    // enregistrer par-dessus un compte devenu actif entre-temps.
    const attente = ligne({ isActive: false, emailVerifiedAt: null });
    const active = ligne({ isActive: true, emailVerifiedAt: VERIFIE });
    expect(versUtilisateurAdmin(attente).version).not.toBe(
      versUtilisateurAdmin(active).version,
    );
  });
});

describe("inviterUtilisateur", () => {
  const CHAMPS = {
    firstname: "Inès",
    lastname: "Garnier",
    email: "Ines.Garnier@Exemple.fr",
    roles: ["ROLE_TECH" as const],
  };
  const JETON = {
    tokenHash: "a".repeat(64),
    expiresAt: new Date("2026-12-10T10:00:00.000Z"),
  };

  beforeEach(() => {
    userCreate.mockResolvedValue({
      id: CIBLE,
      email: "ines.garnier@exemple.fr",
      firstname: "Inès",
    });
    verificationTokenCreate.mockResolvedValue({ id: "jeton" });
  });

  it("crée un compte inactif, son jeton d'activation et l'audit, ensemble", async () => {
    const resultat = await inviterUtilisateur(CHAMPS, ADMIN_ACTEUR, JETON);

    expect(resultat).toEqual({
      ok: true,
      id: CIBLE,
      email: "ines.garnier@exemple.fr",
      firstname: "Inès",
    });
    expect(transaction).toHaveBeenCalledTimes(1);

    const creation = userCreate.mock.calls[0]?.[0] as {
      data: Record<string, unknown>;
    };
    expect(creation.data).toMatchObject({
      email: "ines.garnier@exemple.fr",
      firstname: "Inès",
      lastname: "Garnier",
      roles: ["ROLE_TECH"],
      // `DEFAULT true` sur la colonne : l'omettre ouvrirait un compte sans mot
      // de passe.
      isActive: false,
    });
    expect(creation.data).not.toHaveProperty("emailVerifiedAt");

    expect(verificationTokenCreate).toHaveBeenCalledWith({
      data: {
        userId: CIBLE,
        tokenHash: JETON.tokenHash,
        purpose: "email_verification",
        expiresAt: JETON.expiresAt,
      },
    });

    const audit = auditCreate.mock.calls[0]?.[0] as {
      data: Record<string, unknown>;
    };
    expect(audit.data).toMatchObject({
      entityType: "users",
      entityId: CIBLE,
      action: "CREATE",
      actorId: ADMIN_ACTEUR,
    });
    expect(commits).toEqual(["commit"]);
  });

  it("ne crée aucun provider local : c'est l'invité qui choisira", async () => {
    await inviterUtilisateur(CHAMPS, ADMIN_ACTEUR, JETON);
    expect(modelesTouches).not.toContain("authProvider");
  });

  it("traduit l'email déjà pris en refus, sans jeton ni audit", async () => {
    userCreate.mockRejectedValueOnce({ code: "P2002" });

    const resultat = await inviterUtilisateur(CHAMPS, ADMIN_ACTEUR, JETON);

    expect(resultat).toEqual({ ok: false, reason: "email_pris" });
    expect(verificationTokenCreate).not.toHaveBeenCalled();
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it("laisse remonter une panne qui n'est pas une collision d'email", async () => {
    userCreate.mockRejectedValueOnce(new Error("connexion perdue"));
    await expect(
      inviterUtilisateur(CHAMPS, ADMIN_ACTEUR, JETON),
    ).rejects.toThrow("connexion perdue");
  });

  it("ne traduit pas en « email pris » une collision levée par le jeton", async () => {
    // La traduction enveloppe la SEULE écriture du compte (patron, règle 5).
    verificationTokenCreate.mockRejectedValueOnce({ code: "P2002" });
    await expect(
      inviterUtilisateur(CHAMPS, ADMIN_ACTEUR, JETON),
    ).rejects.toMatchObject({ code: "P2002" });
  });
});

describe("modifierUtilisateur - ce qui empêche d'écrire", () => {
  beforeEach(() => {
    userFindFirst.mockResolvedValue(ligne());
    userUpdateMany.mockResolvedValue({ count: 1 });
    interventionCount.mockResolvedValue(0);
  });

  it("refuse une fiche introuvable ou effacée", async () => {
    userFindFirst.mockResolvedValue(null);
    const resultat = await modifierUtilisateur(fiche(ligne()), ADMIN_ACTEUR);
    expect(resultat).toEqual({ ok: false, reason: "introuvable" });
    expect(userFindFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { id: CIBLE, deletedAt: null },
    });
  });

  it("refuse une fiche ouverte sur une version périmée", async () => {
    const resultat = await modifierUtilisateur(
      { ...fiche(ligne()), version: "autre-version", firstname: "Ines" },
      ADMIN_ACTEUR,
    );
    expect(resultat).toEqual({ ok: false, reason: "perime" });
    expect(ecritures()).toBe(0);
  });

  it("n'écrit rien quand rien n'a changé", async () => {
    const resultat = await modifierUtilisateur(fiche(ligne()), ADMIN_ACTEUR);
    expect(resultat).toMatchObject({ ok: true, changements: [] });
    expect(ecritures()).toBe(0);
  });

  it("refuse à un administrateur de se retirer son propre rôle admin", async () => {
    const moi = ligne({ id: ADMIN_ACTEUR, roles: ["ROLE_ADMIN"] });
    userFindFirst.mockResolvedValue(moi);

    const resultat = await modifierUtilisateur(
      { ...fiche(moi), roles: ["ROLE_CLIENT"] },
      ADMIN_ACTEUR,
    );

    expect(resultat).toEqual({ ok: false, reason: "soi_admin" });
    expect(ecritures()).toBe(0);
  });

  it("refuse de retirer le rôle au dernier administrateur actif", async () => {
    const admin = ligne({ roles: ["ROLE_ADMIN", "ROLE_TECH"] });
    userFindFirst.mockResolvedValue(admin);
    userCount.mockResolvedValue(0);

    const resultat = await modifierUtilisateur(
      { ...fiche(admin), roles: ["ROLE_TECH"] },
      ADMIN_ACTEUR,
    );

    expect(resultat).toEqual({ ok: false, reason: "dernier_admin" });
    expect(ecritures()).toBe(0);
  });

  it("verrouille les administrateurs AVANT de compter les remplaçants", async () => {
    const admin = ligne({ roles: ["ROLE_ADMIN"] });
    userFindFirst.mockResolvedValue(admin);
    const ordre: string[] = [];
    queryRaw.mockImplementation((sql: string) => {
      ordre.push(sql.includes("FOR UPDATE") ? "verrou" : "autre");
      return Promise.resolve([]);
    });
    userCount.mockImplementation(() => {
      ordre.push("compte");
      return Promise.resolve(1);
    });

    await modifierUtilisateur(
      { ...fiche(admin), roles: ["ROLE_CLIENT"] },
      ADMIN_ACTEUR,
    );

    expect(ordre.slice(0, 2)).toEqual(["verrou", "compte"]);
    const sql = String(queryRaw.mock.calls[0]?.[0]);
    // Le même ordre que le trigger : sans lui, deux transactions qui prennent
    // les mêmes verrous dans deux ordres s'interbloquent.
    expect(sql).toMatch(/ORDER BY "id"/);
    expect(userCount.mock.calls[0]?.[0]).toMatchObject({
      where: {
        id: { not: CIBLE },
        roles: { has: "ROLE_ADMIN" },
        isActive: true,
        deletedAt: null,
      },
    });
  });

  it("laisse retirer le rôle quand un autre administrateur actif reste", async () => {
    const admin = ligne({ roles: ["ROLE_ADMIN"] });
    userFindFirst.mockResolvedValue(admin);
    userCount.mockResolvedValue(1);

    const resultat = await modifierUtilisateur(
      { ...fiche(admin), roles: ["ROLE_CLIENT"] },
      ADMIN_ACTEUR,
    );

    expect(resultat).toMatchObject({ ok: true, changements: ["roles"] });
  });

  it("ne compte pas les remplaçants pour un administrateur déjà désactivé", async () => {
    // Il n'est pas « actif » : lui retirer le rôle ne change pas le nombre
    // d'administrateurs actifs.
    const admin = ligne({ roles: ["ROLE_ADMIN"], isActive: false });
    userFindFirst.mockResolvedValue(admin);

    const resultat = await modifierUtilisateur(
      { ...fiche(admin), roles: ["ROLE_CLIENT"] },
      ADMIN_ACTEUR,
    );

    expect(resultat).toMatchObject({ ok: true });
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it("refuse de retirer le rôle technicien tant que des rendez-vous l'attendent", async () => {
    interventionCount.mockResolvedValue(3);

    const resultat = await modifierUtilisateur(
      { ...fiche(ligne()), roles: ["ROLE_CLIENT"] },
      ADMIN_ACTEUR,
    );

    expect(resultat).toEqual({ ok: false, reason: "rendez_vous", nombre: 3 });
    expect(interventionCount.mock.calls[0]?.[0]).toEqual({
      where: { techId: CIBLE, status: { in: ["PLANNED", "IN_PROGRESS"] } },
    });
    expect(ecritures()).toBe(0);
  });

  it("ne compte pas les rendez-vous quand le rôle technicien reste", async () => {
    await modifierUtilisateur(
      { ...fiche(ligne()), firstname: "Ines" },
      ADMIN_ACTEUR,
    );
    expect(interventionCount).not.toHaveBeenCalled();
  });

  it("refuse quand la ligne a bougé entre la lecture et l'écriture", async () => {
    userUpdateMany.mockResolvedValue({ count: 0 });

    const resultat = await modifierUtilisateur(
      { ...fiche(ligne()), firstname: "Ines" },
      ADMIN_ACTEUR,
    );

    expect(resultat).toEqual({ ok: false, reason: "perime" });
    expect(auditCreate).not.toHaveBeenCalled();
  });
});

describe("modifierUtilisateur - ce qui est écrit", () => {
  beforeEach(() => {
    userFindFirst.mockResolvedValue(ligne());
    userUpdateMany.mockResolvedValue({ count: 1 });
    interventionCount.mockResolvedValue(0);
  });

  it("n'écrit que les champs modifiés, sous garde des valeurs lues", async () => {
    await modifierUtilisateur(
      { ...fiche(ligne()), phone: null, roles: ["ROLE_CLIENT", "ROLE_TECH"] },
      ADMIN_ACTEUR,
    );

    const appel = userUpdateMany.mock.calls[0]?.[0] as {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    };
    expect(appel.data).toEqual({
      phone: null,
      roles: ["ROLE_CLIENT", "ROLE_TECH"],
    });
    expect(appel.where).toMatchObject({
      id: CIBLE,
      deletedAt: null,
      firstname: "Inès",
      lastname: "Garnier",
      phone: "+33612345678",
      roles: { equals: ["ROLE_TECH"] },
      isActive: true,
    });
    // Jamais l'email, quoi qu'il arrive.
    expect(appel.data).not.toHaveProperty("email");
  });

  it("trace l'avant et l'après des seuls champs modifiés, rôles compris", async () => {
    await modifierUtilisateur(
      { ...fiche(ligne()), roles: ["ROLE_ADMIN", "ROLE_TECH"] },
      ADMIN_ACTEUR,
    );

    const audit = auditCreate.mock.calls[0]?.[0] as {
      data: Record<string, unknown>;
    };
    expect(audit.data).toMatchObject({
      entityType: "users",
      entityId: CIBLE,
      action: "UPDATE",
      actorId: ADMIN_ACTEUR,
      details: {
        roles: { before: ["ROLE_TECH"], after: ["ROLE_ADMIN", "ROLE_TECH"] },
      },
    });
    expect(Object.keys(audit.data["details"] as object)).toEqual(["roles"]);
    expect(commits).toEqual(["commit"]);
  });
});

describe("changerActiviteUtilisateur", () => {
  const MAINTENANT_ACTIVITE = new Date("2026-12-09T10:00:00.000Z");

  function demande(compte: LigneCompte, actif: boolean) {
    return {
      id: compte.id,
      version: versUtilisateurAdmin(compte).version,
      actif,
    };
  }

  beforeEach(() => {
    userFindFirst.mockResolvedValue(ligne());
    userUpdateMany.mockResolvedValue({ count: 1 });
    interventionCount.mockResolvedValue(0);
  });

  it("refuse de se désactiver soi-même", async () => {
    const moi = ligne({ id: ADMIN_ACTEUR, roles: ["ROLE_ADMIN"] });
    userFindFirst.mockResolvedValue(moi);

    const resultat = await changerActiviteUtilisateur(
      demande(moi, false),
      ADMIN_ACTEUR,
      MAINTENANT_ACTIVITE,
    );

    expect(resultat).toEqual({ ok: false, reason: "soi_meme" });
    expect(ecritures()).toBe(0);
  });

  it("refuse de désactiver le dernier administrateur actif, sous verrou", async () => {
    const admin = ligne({ roles: ["ROLE_ADMIN"] });
    userFindFirst.mockResolvedValue(admin);
    userCount.mockResolvedValue(0);

    const resultat = await changerActiviteUtilisateur(
      demande(admin, false),
      ADMIN_ACTEUR,
      MAINTENANT_ACTIVITE,
    );

    expect(resultat).toEqual({ ok: false, reason: "dernier_admin" });
    expect(String(queryRaw.mock.calls[0]?.[0])).toMatch(/FOR UPDATE/);
    expect(ecritures()).toBe(0);
  });

  it("refuse un compte attendu à des rendez-vous, comme client ou technicien", async () => {
    interventionCount.mockResolvedValue(2);

    const resultat = await changerActiviteUtilisateur(
      demande(ligne(), false),
      ADMIN_ACTEUR,
      MAINTENANT_ACTIVITE,
    );

    expect(resultat).toEqual({ ok: false, reason: "rendez_vous", nombre: 2 });
    expect(interventionCount.mock.calls[0]?.[0]).toEqual({
      where: {
        OR: [{ clientId: CIBLE }, { techId: CIBLE }],
        status: { in: ["PLANNED", "IN_PROGRESS"] },
      },
    });
    expect(ecritures()).toBe(0);
  });

  it("désactive, coupe les sessions ouvertes, et trace le passage", async () => {
    const resultat = await changerActiviteUtilisateur(
      demande(ligne(), false),
      ADMIN_ACTEUR,
      MAINTENANT_ACTIVITE,
    );

    expect(resultat).toMatchObject({ ok: true, change: true });
    const appel = userUpdateMany.mock.calls[0]?.[0] as {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    };
    // `sessions_revoked_at` : sans lui, une réactivation ressusciterait les
    // jetons émis avant la désactivation (plan validé, point 5).
    expect(appel.data).toEqual({
      isActive: false,
      sessionsRevokedAt: MAINTENANT_ACTIVITE,
    });
    expect(appel.where).toMatchObject({
      id: CIBLE,
      deletedAt: null,
      isActive: true,
    });
    const audit = auditCreate.mock.calls[0]?.[0] as {
      data: Record<string, unknown>;
    };
    expect(audit.data).toMatchObject({
      action: "UPDATE",
      entityType: "users",
      details: { isActive: { before: true, after: false } },
    });
  });

  it("réactive un compte désactivé sans toucher aux sessions", async () => {
    const ferme = ligne({ isActive: false });
    userFindFirst.mockResolvedValue(ferme);

    const resultat = await changerActiviteUtilisateur(
      demande(ferme, true),
      ADMIN_ACTEUR,
      MAINTENANT_ACTIVITE,
    );

    expect(resultat).toMatchObject({ ok: true, change: true });
    const appel = userUpdateMany.mock.calls[0]?.[0] as {
      data: Record<string, unknown>;
    };
    expect(appel.data).toEqual({ isActive: true });
    // Réactiver ne retire rien : aucune garde à franchir.
    expect(interventionCount).not.toHaveBeenCalled();
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it("refuse de « réactiver » un compte jamais activé par son titulaire", async () => {
    // Ce serait ouvrir un compte invité sans mot de passe, en contournant
    // l'invitation.
    const attente = ligne({ isActive: false, emailVerifiedAt: null });
    userFindFirst.mockResolvedValue(attente);

    const resultat = await changerActiviteUtilisateur(
      demande(attente, true),
      ADMIN_ACTEUR,
      MAINTENANT_ACTIVITE,
    );

    expect(resultat).toEqual({ ok: false, reason: "en_attente" });
    expect(ecritures()).toBe(0);
  });

  it("n'écrit rien quand l'état demandé est déjà celui du compte", async () => {
    const resultat = await changerActiviteUtilisateur(
      demande(ligne(), true),
      ADMIN_ACTEUR,
      MAINTENANT_ACTIVITE,
    );

    expect(resultat).toMatchObject({ ok: true, change: false });
    expect(ecritures()).toBe(0);
  });

  it("refuse une version périmée", async () => {
    const resultat = await changerActiviteUtilisateur(
      { id: CIBLE, version: "ancienne", actif: false },
      ADMIN_ACTEUR,
      MAINTENANT_ACTIVITE,
    );
    expect(resultat).toEqual({ ok: false, reason: "perime" });
    expect(ecritures()).toBe(0);
  });

  it("refuse quand la ligne a bougé entre la lecture et l'écriture", async () => {
    userUpdateMany.mockResolvedValue({ count: 0 });
    const resultat = await changerActiviteUtilisateur(
      demande(ligne(), false),
      ADMIN_ACTEUR,
      MAINTENANT_ACTIVITE,
    );
    expect(resultat).toEqual({ ok: false, reason: "perime" });
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it("désactive un administrateur quand un autre administrateur actif reste", async () => {
    // La contrepartie du refus : la garde ne doit pas bloquer tout le monde.
    const admin = ligne({ roles: ["ROLE_ADMIN"] });
    userFindFirst.mockResolvedValue(admin);
    userCount.mockResolvedValue(1);

    const resultat = await changerActiviteUtilisateur(
      demande(admin, false),
      ADMIN_ACTEUR,
      MAINTENANT_ACTIVITE,
    );

    expect(resultat).toMatchObject({ ok: true, change: true });
    expect(userUpdateMany.mock.calls[0]?.[0]).toMatchObject({
      data: { isActive: false, sessionsRevokedAt: MAINTENANT_ACTIVITE },
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Ajouts de l'agent testeur (ADR-020 §3 : jetons d'invitation, rôles, garde
// du dernier administrateur).
//
// Deux manques constatés : la **liste** (`listUtilisateursAdmin`) et la
// **lecture de fiche** n'avaient aucun test co-localisé - elles lisent hors
// transaction, et le faux client n'exposait pas `db.user` ; et les gardes
// « soi-même » n'étaient éprouvées qu'avec un identifiant de charge utile
// ÉGAL à celui lu en base, ce qui ne distingue pas les deux lectures
// possibles de « soi ».
// ─────────────────────────────────────────────────────────────────────────

describe("listUtilisateursAdmin - ce que la liste montre", () => {
  beforeEach(() => {
    dbUserCount.mockResolvedValue(0);
    dbUserFindMany.mockResolvedValue([]);
  });

  function where(): Record<string, unknown> {
    const appel = dbUserFindMany.mock.calls[0]?.[0] as {
      where: Record<string, unknown>;
    };
    return appel.where;
  }

  it("écarte les comptes effacés, et compte sur la liste filtrée", async () => {
    // `US-UTILISATEUR-LISTER` : « les comptes non effacés ». Un compte
    // pseudonymisé a exercé son droit à l'oubli ; le faire réapparaître dans
    // un écran d'administration annulerait l'effacement à l'écran.
    dbUserCount.mockResolvedValue(3);
    dbUserFindMany.mockResolvedValue([ligne()]);

    await listUtilisateursAdmin({ page: 1, role: "tous", recherche: "" });

    expect(where()).toMatchObject({ deletedAt: null });
    // Le total se compte avec le MÊME prédicat que la page : deux prédicats
    // différents donneraient une pagination qui ne mène nulle part.
    expect(dbUserCount.mock.calls[0]?.[0]).toEqual({ where: where() });
  });

  it("ne filtre sur aucun rôle pour « tous », et sur le bon pour les trois autres", async () => {
    await listUtilisateursAdmin({ page: 1, role: "tous", recherche: "" });
    expect(where()).not.toHaveProperty("roles");

    for (const [filtre, role] of [
      ["clients", "ROLE_CLIENT"],
      ["techniciens", "ROLE_TECH"],
      ["administrateurs", "ROLE_ADMIN"],
    ] as const) {
      dbUserFindMany.mockClear();
      await listUtilisateursAdmin({ page: 1, role: filtre, recherche: "" });
      // `has` et non `equals` : `users.roles` est un tableau et un compte
      // cumule les rôles - le filtre « administrateurs » doit montrer
      // l'administrateur qui est aussi client, cas du seed.
      expect(where()).toMatchObject({ roles: { has: role } });
    }
  });

  it("exige chaque mot cherché dans le prénom, le nom ou l'email", async () => {
    await listUtilisateursAdmin({
      page: 1,
      role: "tous",
      recherche: "  Inès   Garnier ",
    });

    expect(where()["AND"]).toEqual([
      {
        OR: [
          { firstname: { contains: "Inès", mode: "insensitive" } },
          { lastname: { contains: "Inès", mode: "insensitive" } },
          { email: { contains: "Inès", mode: "insensitive" } },
        ],
      },
      {
        OR: [
          { firstname: { contains: "Garnier", mode: "insensitive" } },
          { lastname: { contains: "Garnier", mode: "insensitive" } },
          { email: { contains: "Garnier", mode: "insensitive" } },
        ],
      },
    ]);
  });

  it("ramène une page hors bornes dans les bornes, sans sauter la liste", async () => {
    // Une page 99 demandée à la main (ou un filtre qui réduit la liste après
    // coup) ne doit pas rendre une page vide avec un total non nul : l'écran
    // afficherait « Aucun compte » alors qu'il y en a.
    dbUserCount.mockResolvedValue(12);

    const page = await listUtilisateursAdmin({
      page: 99,
      role: "tous",
      recherche: "",
    });

    expect(page).toMatchObject({ page: 2, pages: 2, total: 12 });
    expect(dbUserFindMany.mock.calls[0]?.[0]).toMatchObject({
      skip: TAILLE_PAGE_UTILISATEURS,
      take: TAILLE_PAGE_UTILISATEURS,
      orderBy: [{ lastname: "asc" }, { firstname: "asc" }, { id: "asc" }],
    });
  });

  it("rend une page, pas zéro, quand aucun compte ne correspond", async () => {
    const page = await listUtilisateursAdmin({
      page: 1,
      role: "administrateurs",
      recherche: "introuvable",
    });

    expect(page).toEqual({ utilisateurs: [], page: 1, pages: 1, total: 0 });
  });

  it("passe chaque ligne par la fabrique du DTO", async () => {
    dbUserCount.mockResolvedValue(1);
    const brute = ligne({
      roles: ["ROLE_TECH", "ROLE_ADMIN"],
      isActive: false,
      emailVerifiedAt: null,
    });
    dbUserFindMany.mockResolvedValue([brute]);

    const page = await listUtilisateursAdmin({
      page: 1,
      role: "tous",
      recherche: "",
    });

    // Rôles triés et statut lu sur deux colonnes : la liste et la fiche
    // doivent rendre le même jeton pour la même ligne, sinon la fiche
    // ouverte depuis la liste serait périmée d'avance.
    expect(page.utilisateurs).toEqual([versUtilisateurAdmin(brute)]);
    expect(page.utilisateurs[0]).toMatchObject({
      roles: ["ROLE_ADMIN", "ROLE_TECH"],
      statut: "en_attente",
    });
  });
});

describe("lireUtilisateurAdmin", () => {
  it("ne lit qu'un compte vivant, et rend le même DTO que la liste", async () => {
    const brute = ligne();
    dbUserFindFirst.mockResolvedValue(brute);

    const fiche = await lireUtilisateurAdmin(CIBLE);

    expect(dbUserFindFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { id: CIBLE, deletedAt: null },
    });
    expect(fiche).toEqual(versUtilisateurAdmin(brute));
  });

  it("rend null sur un compte inconnu ou effacé", async () => {
    dbUserFindFirst.mockResolvedValue(null);
    expect(await lireUtilisateurAdmin(CIBLE)).toBeNull();
  });
});

describe("UtilisateurAdmin - ce que le DTO ne porte pas", () => {
  it("n'expose rien d'autre que les huit champs de l'écran", async () => {
    // Le DTO traverse jusqu'à un composant client (`UserForm`). Une colonne
    // ajoutée demain au `select` ne doit pas voyager avec : ni la date de
    // vérification, ni `sessions_revoked_at`, ni un hash.
    const elargi = {
      ...ligne(),
      sessionsRevokedAt: new Date("2026-12-01T00:00:00.000Z"),
      deletedAt: null,
      passwordHash: "$argon2id$v=19$m=19456,t=2,p=1$sel$hash",
    };

    const dto = versUtilisateurAdmin(elargi);

    expect(Object.keys(dto).sort()).toEqual([
      "email",
      "firstname",
      "id",
      "lastname",
      "phone",
      "roles",
      "statut",
      "version",
    ]);
    expect(JSON.stringify(dto)).not.toContain("argon2id");
  });
});

describe("gardes « soi-même » - sur l'identifiant LU, jamais celui reçu", () => {
  beforeEach(() => {
    userUpdateMany.mockResolvedValue({ count: 1 });
    interventionCount.mockResolvedValue(0);
  });

  it("refuse le retrait de son propre rôle admin quand la charge utile déguise l'identifiant", async () => {
    // 🐛 Ce que ce test discrimine : une garde écrite
    // `entree.id === actorId` au lieu de `ligne.id === actorId`. La colonne
    // est de type `uuid` : Postgres retrouve la ligne quelle que soit la
    // casse du littéral, mais la comparaison de chaînes, elle, échoue - et
    // le dernier administrateur se retirerait son rôle en passant son propre
    // identifiant en majuscules.
    const moi = ligne({ id: ADMIN_ACTEUR, roles: ["ROLE_ADMIN"] });
    userFindFirst.mockResolvedValue(moi);

    const resultat = await modifierUtilisateur(
      {
        ...fiche(moi),
        id: ADMIN_ACTEUR.toUpperCase(),
        roles: ["ROLE_CLIENT", "ROLE_TECH"],
      },
      ADMIN_ACTEUR,
    );

    expect(resultat).toEqual({ ok: false, reason: "soi_admin" });
    expect(ecritures()).toBe(0);
  });

  it("refuse sa propre désactivation quand la charge utile déguise l'identifiant", async () => {
    const moi = ligne({ id: ADMIN_ACTEUR, roles: ["ROLE_ADMIN"] });
    userFindFirst.mockResolvedValue(moi);

    const resultat = await changerActiviteUtilisateur(
      {
        id: ADMIN_ACTEUR.toUpperCase(),
        version: versUtilisateurAdmin(moi).version,
        actif: false,
      },
      ADMIN_ACTEUR,
      new Date("2026-12-09T10:00:00.000Z"),
    );

    expect(resultat).toEqual({ ok: false, reason: "soi_meme" });
    expect(ecritures()).toBe(0);
  });

  it("écrit sur la ligne lue, pas sur l'identifiant reçu", async () => {
    const cible = ligne();
    userFindFirst.mockResolvedValue(cible);

    await modifierUtilisateur(
      { ...fiche(cible), id: CIBLE.toUpperCase(), firstname: "Ines" },
      ADMIN_ACTEUR,
    );

    const appel = userUpdateMany.mock.calls[0]?.[0] as {
      where: { id: string };
    };
    expect(appel.where.id).toBe(CIBLE);
    expect(auditCreate.mock.calls[0]?.[0]).toMatchObject({
      data: { entityId: CIBLE },
    });
  });

  it("retire le rôle admin d'un AUTRE compte qui ajoute des rôles, si un admin reste", async () => {
    // Le symétrique du premier test : la garde porte sur « soi », pas sur le
    // geste. Un administrateur en rétrograde un autre, et le cumul de rôles
    // ne doit pas brouiller la lecture du retrait.
    const autre = ligne({ id: CIBLE, roles: ["ROLE_ADMIN"] });
    userFindFirst.mockResolvedValue(autre);
    userCount.mockResolvedValue(1);

    const resultat = await modifierUtilisateur(
      { ...fiche(autre), roles: ["ROLE_CLIENT", "ROLE_TECH"] },
      ADMIN_ACTEUR,
    );

    expect(resultat).toMatchObject({ ok: true, changements: ["roles"] });
    expect(userUpdateMany.mock.calls[0]?.[0]).toMatchObject({
      data: { roles: ["ROLE_CLIENT", "ROLE_TECH"] },
    });
  });
});

describe("audit de l'invitation - ce que la trace porte", () => {
  it("trace les rôles accordés et le compte inactif, sans email ni nom", async () => {
    // `US-UTILISATEUR-AJOUTER` : `action=CREATE`, `entity_type=users`,
    // `actor_id=moi`. Le contenu de `details` n'était pas éprouvé : une trace
    // vide passerait les tests tout en ne disant plus QUELS rôles ont été
    // accordés, seule information que la ligne `users` perdra au droit à
    // l'oubli (Constitution §4.2).
    userCreate.mockResolvedValue({
      id: CIBLE,
      email: "ines.garnier@exemple.fr",
      firstname: "Inès",
    });
    verificationTokenCreate.mockResolvedValue({ id: "jeton" });

    await inviterUtilisateur(
      {
        firstname: "Inès",
        lastname: "Garnier",
        email: "ines.garnier@exemple.fr",
        roles: ["ROLE_ADMIN", "ROLE_TECH"],
      },
      ADMIN_ACTEUR,
      {
        tokenHash: "b".repeat(64),
        expiresAt: new Date("2026-12-10T10:00:00.000Z"),
      },
    );

    const audit = auditCreate.mock.calls[0]?.[0] as {
      data: { details: Record<string, unknown> };
    };
    expect(audit.data.details).toEqual({
      roles: { before: null, after: ["ROLE_ADMIN", "ROLE_TECH"] },
      isActive: { before: null, after: false },
    });
    // Le journal survivrait à la pseudonymisation du compte : il ne doit pas
    // y recopier l'identité.
    expect(JSON.stringify(audit.data)).not.toContain("exemple.fr");
    expect(JSON.stringify(audit.data)).not.toContain("Garnier");
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Filtre « Clients » et fiche client - `US-CLIENT-LISTER`, `US-CLIENT-MODIFIER`
// (T-B1-06).
// ─────────────────────────────────────────────────────────────────────────

const INSCRIT_LE = new Date("2025-03-12T09:30:00.000Z");

function ligneClient(
  surcharge: Partial<LigneCompte> = {},
  nombre = 0,
): LigneCompte & {
  createdAt: Date;
  _count: { interventionsAsClient: number };
} {
  return {
    ...ligne({ roles: ["ROLE_CLIENT"], ...surcharge }),
    createdAt: INSCRIT_LE,
    _count: { interventionsAsClient: nombre },
  };
}

describe("listClientsAdmin - ce que le filtre « Clients » montre", () => {
  beforeEach(() => {
    dbUserCount.mockResolvedValue(0);
    dbUserFindMany.mockResolvedValue([]);
  });

  function appel(): {
    where: Record<string, unknown>;
    select: Record<string, unknown>;
    orderBy: unknown;
    skip: number;
    take: number;
  } {
    return dbUserFindMany.mock.calls[0]?.[0] as never;
  }

  const DEFAUT = { page: 1, recherche: "", tri: "nom", sens: "asc" } as const;

  it("ne montre que les clients non effacés, comptés sur la liste filtrée", async () => {
    dbUserCount.mockResolvedValue(1);
    dbUserFindMany.mockResolvedValue([ligneClient()]);

    await listClientsAdmin({ ...DEFAUT, recherche: "Garnier" });

    expect(appel().where).toMatchObject({
      deletedAt: null,
      roles: { has: "ROLE_CLIENT" },
      AND: [
        {
          OR: [
            { firstname: { contains: "Garnier", mode: "insensitive" } },
            { lastname: { contains: "Garnier", mode: "insensitive" } },
            { email: { contains: "Garnier", mode: "insensitive" } },
          ],
        },
      ],
    });
    expect(dbUserCount.mock.calls[0]?.[0]).toEqual({ where: appel().where });
  });

  it("compte les interventions du client hors annulées", async () => {
    // Plan validé de T-B1-06, point 1 : planifiées, en cours et faites. Une
    // annulation n'est pas une intervention reçue. Comme CLIENT seulement :
    // les rendez-vous qu'un compte assure comme technicien n'y entrent pas.
    await listClientsAdmin(DEFAUT);

    expect(appel().select).toMatchObject({
      createdAt: true,
      _count: {
        select: {
          interventionsAsClient: {
            where: { status: { in: ["PLANNED", "IN_PROGRESS", "DONE"] } },
          },
        },
      },
    });
    expect(appel().select).not.toHaveProperty(
      "_count.select.interventionsAsTech",
    );
  });

  it("trie par nom, puis prénom, dans les deux sens", async () => {
    await listClientsAdmin(DEFAUT);
    expect(appel().orderBy).toEqual([
      { lastname: "asc" },
      { firstname: "asc" },
      { id: "asc" },
    ]);

    dbUserFindMany.mockClear();
    await listClientsAdmin({ ...DEFAUT, sens: "desc" });
    expect(appel().orderBy).toEqual([
      { lastname: "desc" },
      { firstname: "desc" },
      { id: "asc" },
    ]);
  });

  it("trie par date d'inscription, dans les deux sens", async () => {
    await listClientsAdmin({ ...DEFAUT, tri: "inscription" });
    expect(appel().orderBy).toEqual([{ createdAt: "asc" }, { id: "asc" }]);

    dbUserFindMany.mockClear();
    await listClientsAdmin({ ...DEFAUT, tri: "inscription", sens: "desc" });
    expect(appel().orderBy).toEqual([{ createdAt: "desc" }, { id: "asc" }]);
  });

  it("pagine par dix et ramène une page hors bornes dans les bornes", async () => {
    dbUserCount.mockResolvedValue(12);

    const page = await listClientsAdmin({ ...DEFAUT, page: 99 });

    expect(page).toMatchObject({ page: 2, pages: 2, total: 12 });
    expect(appel()).toMatchObject({
      skip: TAILLE_PAGE_UTILISATEURS,
      take: TAILLE_PAGE_UTILISATEURS,
    });
  });

  it("rend le DTO de la ligne : inscription, nombre et statut, sans jeton", async () => {
    dbUserCount.mockResolvedValue(1);
    dbUserFindMany.mockResolvedValue([
      ligneClient({ isActive: false, emailVerifiedAt: null }, 3),
    ]);

    const page = await listClientsAdmin(DEFAUT);

    expect(page.clients).toEqual([
      {
        id: CIBLE,
        email: "ines.garnier@exemple.fr",
        firstname: "Inès",
        lastname: "Garnier",
        phone: "+33612345678",
        inscritLe: INSCRIT_LE,
        nombreInterventions: 3,
        statut: "en_attente",
      },
    ]);
  });
});

describe("lireClientAdmin", () => {
  it("ne lit qu'un compte vivant qui porte ROLE_CLIENT, avec le jeton du compte", async () => {
    // Même fabrique que la fiche du compte : un changement de rôle ou une
    // désactivation par un autre administrateur périme la fiche client.
    const brute = ligne({ roles: ["ROLE_CLIENT", "ROLE_TECH"] });
    dbUserFindFirst.mockResolvedValue(brute);

    const fiche = await lireClientAdmin(CIBLE);

    expect(dbUserFindFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { id: CIBLE, deletedAt: null, roles: { has: "ROLE_CLIENT" } },
    });
    expect(fiche).toEqual(versUtilisateurAdmin(brute));
  });

  it("rend null sur un compte inconnu, effacé ou qui n'est pas client", async () => {
    dbUserFindFirst.mockResolvedValue(null);
    expect(await lireClientAdmin(CIBLE)).toBeNull();
  });
});

describe("modifierClient - ce qui empêche d'écrire", () => {
  const CLIENT = ligne({ roles: ["ROLE_CLIENT"] });

  function saisie(surcharge: Record<string, unknown> = {}) {
    return {
      id: CLIENT.id,
      version: versUtilisateurAdmin(CLIENT).version,
      firstname: CLIENT.firstname,
      lastname: CLIENT.lastname,
      phone: CLIENT.phone,
      ...surcharge,
    } as {
      id: string;
      version: string;
      firstname: string;
      lastname: string;
      phone: string | null;
    };
  }

  beforeEach(() => {
    userFindFirst.mockResolvedValue(CLIENT);
    userUpdateMany.mockResolvedValue({ count: 1 });
  });

  it("refuse un compte introuvable, effacé ou qui n'est pas client", async () => {
    userFindFirst.mockResolvedValue(null);

    const resultat = await modifierClient(
      saisie({ firstname: "Ines" }),
      ADMIN_ACTEUR,
    );

    expect(resultat).toEqual({ ok: false, reason: "introuvable" });
    expect(userFindFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { id: CIBLE, deletedAt: null, roles: { has: "ROLE_CLIENT" } },
    });
    expect(ecritures()).toBe(0);
  });

  it("refuse une fiche ouverte sur une version périmée", async () => {
    const resultat = await modifierClient(
      saisie({ version: "autre-version", firstname: "Ines" }),
      ADMIN_ACTEUR,
    );
    expect(resultat).toEqual({ ok: false, reason: "perime" });
    expect(ecritures()).toBe(0);
  });

  it("périme la fiche quand un autre administrateur a changé les rôles", async () => {
    // Le jeton est celui du compte entier (patron : une seule fabrique par
    // entité), rôles compris.
    const ouverte = saisie({ firstname: "Ines" });
    userFindFirst.mockResolvedValue(
      ligne({ roles: ["ROLE_CLIENT", "ROLE_TECH"] }),
    );

    const resultat = await modifierClient(ouverte, ADMIN_ACTEUR);

    expect(resultat).toEqual({ ok: false, reason: "perime" });
    expect(ecritures()).toBe(0);
  });

  it("refuse quand la ligne a bougé entre la lecture et l'écriture", async () => {
    userUpdateMany.mockResolvedValue({ count: 0 });

    const resultat = await modifierClient(
      saisie({ firstname: "Ines" }),
      ADMIN_ACTEUR,
    );

    expect(resultat).toEqual({ ok: false, reason: "perime" });
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it("n'écrit rien, audit compris, quand rien n'a changé", async () => {
    const resultat = await modifierClient(saisie(), ADMIN_ACTEUR);

    expect(resultat).toEqual({
      ok: true,
      nom: "Inès Garnier",
      changements: [],
    });
    expect(ecritures()).toBe(0);
  });
});

describe("modifierClient - ce qui est écrit", () => {
  const CLIENT = ligne({ roles: ["ROLE_CLIENT", "ROLE_TECH"] });

  beforeEach(() => {
    userFindFirst.mockResolvedValue(CLIENT);
    userUpdateMany.mockResolvedValue({ count: 1 });
  });

  it("n'écrit que les champs modifiés, jamais les rôles ni l'email, sous garde des valeurs lues", async () => {
    const resultat = await modifierClient(
      {
        id: CLIENT.id,
        version: versUtilisateurAdmin(CLIENT).version,
        firstname: "Inès",
        lastname: "Garnier-Roux",
        phone: null,
      },
      ADMIN_ACTEUR,
    );

    expect(resultat).toEqual({
      ok: true,
      nom: "Inès Garnier-Roux",
      changements: ["lastname", "phone"],
    });

    const appel = userUpdateMany.mock.calls[0]?.[0] as {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    };
    expect(appel.data).toEqual({ lastname: "Garnier-Roux", phone: null });
    expect(appel.where).toMatchObject({
      id: CIBLE,
      deletedAt: null,
      firstname: "Inès",
      lastname: "Garnier",
      phone: "+33612345678",
      roles: { equals: ["ROLE_CLIENT", "ROLE_TECH"] },
      isActive: true,
    });
  });

  it("trace l'avant et l'après des seuls champs modifiés, dans la transaction", async () => {
    await modifierClient(
      {
        id: CLIENT.id,
        version: versUtilisateurAdmin(CLIENT).version,
        firstname: "Inès",
        lastname: "Garnier",
        phone: "+33699887766",
      },
      ADMIN_ACTEUR,
    );

    const audit = auditCreate.mock.calls[0]?.[0] as {
      data: Record<string, unknown>;
    };
    expect(audit.data).toMatchObject({
      entityType: "users",
      entityId: CIBLE,
      action: "UPDATE",
      actorId: ADMIN_ACTEUR,
      details: { phone: { before: "+33612345678", after: "+33699887766" } },
    });
    expect(Object.keys(audit.data["details"] as object)).toEqual(["phone"]);
    expect(commits).toEqual(["commit"]);
  });

  it("ne touche qu'aux comptes et au journal : aucune garde de rôle ni de rendez-vous", async () => {
    // Les gardes de `US-UTILISATEUR-MODIFIER` portent sur les rôles, que la
    // fiche client ne modifie pas.
    await modifierClient(
      {
        id: CLIENT.id,
        version: versUtilisateurAdmin(CLIENT).version,
        firstname: "Ines",
        lastname: "Garnier",
        phone: "+33612345678",
      },
      ADMIN_ACTEUR,
    );

    expect(new Set(modelesTouches)).toEqual(new Set(["user", "auditLog"]));
  });
});
