// @vitest-environment node
//
// Helpers métier de l'inscription et de l'activation. CLAUDE.md §Server Actions
// impose de les séparer de la Server Action : aucun `revalidatePath`, aucun
// `redirect`, aucun contexte Next, donc testables ici, en isolation.
//
// Ce qu'ils portent et qui ne peut pas vivre ailleurs : les trois écritures qui
// doivent être atomiques. Un `users` créé sans son `auth_providers` est un
// compte sans mot de passe ; un jeton consommé sans `is_active` passé à `true`
// est un compte définitivement inactivable, puisque l'anti-rejeu a déjà mordu.
import { beforeEach, describe, expect, it, vi } from "vitest";

const userFindUnique = vi.fn();
const userCreate = vi.fn();
const userUpdate = vi.fn();
const authProviderCreate = vi.fn();
const tokenCreate = vi.fn();
const tokenDeleteMany = vi.fn();
const tokenFindUnique = vi.fn();
const tokenUpdate = vi.fn();
const authProviderUpdateMany = vi.fn();
const userFindFirst = vi.fn();
const userUpdateMany = vi.fn();
const tokenUpdateMany = vi.fn();
const auditLogCreate = vi.fn();
const executeRaw = vi.fn();

const tx = {
  user: { create: userCreate, update: userUpdate, updateMany: userUpdateMany },
  authProvider: {
    create: authProviderCreate,
    updateMany: authProviderUpdateMany,
  },
  verificationToken: {
    create: tokenCreate,
    deleteMany: tokenDeleteMany,
    update: tokenUpdate,
    updateMany: tokenUpdateMany,
  },
  auditLog: { create: auditLogCreate },
  $executeRaw: (...args: unknown[]) => executeRaw(...args),
};

/// Une transaction interactive Prisma annule tout ce qu'elle a écrit quand son
/// rappel lève, et relance l'erreur. Le mock ne sait pas annuler ; il relance,
/// ce qui suffit à vérifier que le helper lève bien pour annuler.
vi.mock("@/lib/db/client", () => ({
  db: {
    user: { findUnique: userFindUnique, findFirst: userFindFirst },
    verificationToken: { findUnique: tokenFindUnique },
    authProvider: { updateMany: authProviderUpdateMany },
    $transaction: (callback: (client: typeof tx) => unknown) => callback(tx),
  },
}));

const {
  EMAIL_VERIFICATION_PURPOSE,
  PASSWORD_RESET_PURPOSE,
  activateAccountWithToken,
  createLocalAccount,
  findAccountForPasswordReset,
  findAccountForSignup,
  findEmailVerificationToken,
  findPasswordResetToken,
  replaceLocalPasswordHash,
  replacePendingEmailVerificationToken,
  replacePendingPasswordResetToken,
  resetPasswordWithToken,
  findInvitationToken,
  acceptInvitationWithToken,
} = await import("./auth");

const MAINTENANT = new Date("2026-08-08T12:00:00.000Z");
const EXPIRE_LE = new Date("2026-08-09T12:00:00.000Z");

const NOUVEAU = {
  email: "camille@example.test",
  firstname: "Camille",
  lastname: "Durand",
  passwordHash: "$2b$10$hashbcryptfictif",
  tokenHash: "a".repeat(64),
  expiresAt: EXPIRE_LE,
};

beforeEach(() => {
  vi.clearAllMocks();
  userFindUnique.mockResolvedValue(null);
  tokenFindUnique.mockResolvedValue(null);
  userCreate.mockResolvedValue({ id: "user-1" });
  tokenDeleteMany.mockResolvedValue({ count: 0 });
});

describe("EMAIL_VERIFICATION_PURPOSE", () => {
  it("vaut la valeur que le CHECK SQL accepte", () => {
    // Le dictionnaire §verification_tokens fixe l'énumération à
    // `email_verification | password_reset`, tenue par un CHECK posé en
    // migration 001. Une faute de frappe ici ne se verrait qu'à l'insertion.
    expect(EMAIL_VERIFICATION_PURPOSE).toBe("email_verification");
  });
});

describe("findAccountForSignup", () => {
  it("renvoie null quand l'email est libre", async () => {
    expect(await findAccountForSignup("libre@example.test")).toBeNull();
  });

  it("ne filtre PAS les comptes pseudonymisés", async () => {
    // `deletedAt` n'est pas un filtre ici, à la différence de
    // `findUserForLogin`. L'index unique sur `users.email` ne connaît pas cette
    // nuance : masquer une ligne existante ferait échouer l'insertion sur une
    // contrainte, donc en 500, au lieu du message générique attendu.
    await findAccountForSignup("camille@example.test");

    const [args] = userFindUnique.mock.calls[0] as [{ where: object }];
    expect(args.where).toEqual({ email: "camille@example.test" });
  });

  // Le discriminant vit dans `users.email_verified_at` et non dans
  // l'historique de `verification_tokens` : [[mcd-dictionnaire]] écrit que
  // cette table ne s'applique pas aux comptes 100 % OAuth Google, et les trois
  // comptes du seed n'ont aucun jeton. S'y fier laisserait un technicien
  // désactivé se réactiver depuis le formulaire public.

  it("dit si l'email a déjà été vérifié", async () => {
    userFindUnique.mockResolvedValue({
      id: "user-1",
      firstname: "Camille",
      isActive: false,
      emailVerifiedAt: MAINTENANT,
      authProviders: [{ provider: "local" }],
    });

    const compte = await findAccountForSignup("camille@example.test");

    expect(compte).toEqual({
      id: "user-1",
      firstname: "Camille",
      isActive: false,
      hasCompletedEmailVerification: true,
      hasLocalPassword: true,
    });
  });

  it("dit si le compte a un mot de passe local, ce qui distingue l'invité", async () => {
    // T-B1-05 : un compte invité par un administrateur n'a pas encore de mot
    // de passe. Le renvoi doit lui adresser l'invitation, pas l'activation,
    // dont le lien ouvrirait le compte sans mot de passe.
    userFindUnique.mockResolvedValue({
      id: "user-1",
      firstname: "Inès",
      isActive: false,
      emailVerifiedAt: null,
      authProviders: [],
    });

    const compte = await findAccountForSignup("ines@example.test");

    expect(compte?.hasLocalPassword).toBe(false);
    const [args] = userFindUnique.mock.calls[0] as [
      { select: Record<string, unknown> },
    ];
    expect(args.select["authProviders"]).toEqual({
      where: { provider: "local" },
      select: { provider: true },
    });
  });

  it("remonte le prénom ENREGISTRÉ, pas celui du formulaire", async () => {
    // Le renvoi d'activation part vers un compte qui existe déjà. Personnaliser
    // l'email avec le prénom soumis laisserait un tiers choisir le texte d'un
    // message envoyé au titulaire de l'adresse.
    userFindUnique.mockResolvedValue({
      id: "user-1",
      firstname: "Camille",
      isActive: false,
      emailVerifiedAt: null,
      authProviders: [{ provider: "local" }],
    });

    const compte = await findAccountForSignup("camille@example.test");

    expect(compte?.firstname).toBe("Camille");
  });

  it("dit « jamais vérifié » quand la colonne est NULL", async () => {
    userFindUnique.mockResolvedValue({
      id: "user-1",
      firstname: "Camille",
      isActive: false,
      emailVerifiedAt: null,
      authProviders: [{ provider: "local" }],
    });

    const compte = await findAccountForSignup("camille@example.test");

    expect(compte?.hasCompletedEmailVerification).toBe(false);
  });

  it("distingue un compte fermé par un admin d'un compte jamais activé", async () => {
    // Le cœur de B1, en une assertion : les deux ont `isActive: false`, et seule
    // la date les sépare. C'est ce test qui interdit de revenir à un discriminant
    // porté par `is_active` ou par les jetons.
    userFindUnique.mockResolvedValue({
      id: "user-1",
      firstname: "Camille",
      isActive: false,
      emailVerifiedAt: MAINTENANT,
      authProviders: [{ provider: "local" }],
    });
    const ferme = await findAccountForSignup("camille@example.test");

    userFindUnique.mockResolvedValue({
      id: "user-2",
      firstname: "Alix",
      isActive: false,
      emailVerifiedAt: null,
      authProviders: [{ provider: "local" }],
    });
    const jamaisActive = await findAccountForSignup("alix@example.test");

    expect(ferme?.isActive).toBe(jamaisActive?.isActive);
    expect(ferme?.hasCompletedEmailVerification).toBe(true);
    expect(jamaisActive?.hasCompletedEmailVerification).toBe(false);
  });

  it("n'interroge plus l'historique des jetons", async () => {
    // Filet contre une régression vers l'ancien discriminant.
    await findAccountForSignup("camille@example.test");

    const [args] = userFindUnique.mock.calls[0] as [
      { select: Record<string, unknown> },
    ];
    expect(args.select).not.toHaveProperty("verificationTokens");
    expect(args.select.emailVerifiedAt).toBe(true);
  });
});

describe("createLocalAccount", () => {
  it("crée le compte inactif, avec le rôle client", async () => {
    // US-COMPTE-CREER §Cas nominal : `roles = ['ROLE_CLIENT']`,
    // `is_active = false`. La colonne a `DEFAULT true` (prisma/schema.prisma:68)
    // et l'oublier créerait un compte utilisable sans jamais vérifier l'email.
    await createLocalAccount(NOUVEAU);

    expect(userCreate).toHaveBeenCalledWith({
      data: {
        email: "camille@example.test",
        firstname: "Camille",
        lastname: "Durand",
        // `null` et non l'absence de clé : le téléphone est facultatif, et
        // c'est `null` qui laisse la colonne vide. Une chaîne vide ferait
        // échouer le CHECK `users_phone_e164_format` de la migration 001.
        phone: null,
        roles: ["ROLE_CLIENT"],
        isActive: false,
      },
      select: { id: true },
    });
  });

  it("écrit le téléphone quand le parcours en fournit un", async () => {
    // Seul le bloc « Vos coordonnées » du récapitulatif (C5) le collecte ;
    // `/inscription` ne le demande pas et n'a pas changé.
    await createLocalAccount({ ...NOUVEAU, phone: "+33612345678" });

    const [args] = userCreate.mock.calls.at(-1) as [
      { data: { phone: string | null } },
    ];
    expect(args.data.phone).toBe("+33612345678");
  });

  it("attache le provider local porteur du hash", async () => {
    await createLocalAccount(NOUVEAU);

    expect(authProviderCreate).toHaveBeenCalledWith({
      data: {
        userId: "user-1",
        provider: "local",
        passwordHash: "$2b$10$hashbcryptfictif",
      },
    });
  });

  it("émet le jeton d'activation non consommé", async () => {
    await createLocalAccount(NOUVEAU);

    expect(tokenCreate).toHaveBeenCalledWith({
      data: {
        userId: "user-1",
        tokenHash: "a".repeat(64),
        purpose: "email_verification",
        expiresAt: EXPIRE_LE,
      },
    });
  });

  it("renvoie l'identifiant créé", async () => {
    expect(await createLocalAccount(NOUVEAU)).toEqual({ userId: "user-1" });
  });

  it("écrit les trois lignes dans la MÊME transaction", async () => {
    // Sans atomicité, un échec après `users` laisse un compte sans mot de passe
    // et sans jeton : l'email est pris, l'inscription échoue à jamais pour cette
    // personne, et le message générique lui dira que tout va bien.
    await createLocalAccount(NOUVEAU);

    expect(userCreate.mock.calls).toHaveLength(1);
    expect(authProviderCreate.mock.calls).toHaveLength(1);
    expect(tokenCreate.mock.calls).toHaveLength(1);
  });

  it("n'écrit aucun mot de passe en clair", async () => {
    await createLocalAccount(NOUVEAU);

    const ecrit = JSON.stringify([
      userCreate.mock.calls,
      authProviderCreate.mock.calls,
      tokenCreate.mock.calls,
    ]);
    expect(ecrit).not.toContain("un-mot-de-passe");
  });

  it("normalise l'email à l'écriture, sans dépendre du schéma d'entrée", async () => {
    // Dette reportée de T-J0-04. Le `.toLowerCase()` de Zod referme le symptôme
    // à la LECTURE ; il ne protège pas d'un doublon écrit par un appelant qui
    // aurait oublié la transformation : l'index unique de Postgres compare
    // octet par octet, et `Camille@…` n'y est pas `camille@…`.
    //
    // Ce helper est le premier des deux filets ; le CHECK SQL
    // `email = lower(email)` est le second.
    await createLocalAccount({ ...NOUVEAU, email: " Camille@Example.TEST " });

    expect(userCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ email: "camille@example.test" }),
      }),
    );
  });
});

describe("replacePendingEmailVerificationToken", () => {
  it("supprime les jetons d'activation en attente avant d'en émettre un", async () => {
    // US-COMPTE-ACTIVER §Renvoi : « un nouveau token est généré (précédent
    // invalidé) ». Laisser vivre l'ancien donnerait deux liens valides pour un
    // compte, donc deux fenêtres d'attaque au lieu d'une.
    await replacePendingEmailVerificationToken({
      userId: "user-1",
      tokenHash: "b".repeat(64),
      expiresAt: EXPIRE_LE,
    });

    expect(tokenDeleteMany).toHaveBeenCalledWith({
      where: {
        userId: "user-1",
        purpose: "email_verification",
        usedAt: null,
      },
    });
    expect(tokenCreate).toHaveBeenCalledWith({
      data: {
        userId: "user-1",
        tokenHash: "b".repeat(64),
        purpose: "email_verification",
        expiresAt: EXPIRE_LE,
      },
    });
  });

  it("prend un verrou consultatif propre au compte avant d'effacer", async () => {
    // Report de T-V3-05 (DoD 4 de T-B1-05) : même course que le constat B1 de
    // la réinitialisation. En READ COMMITTED, une transaction ne voit pas le
    // jeton non commité d'une autre, n'efface rien et insère le sien.
    await replacePendingEmailVerificationToken({
      userId: "user-1",
      tokenHash: "b".repeat(64),
      expiresAt: EXPIRE_LE,
    });

    expect(executeRaw).toHaveBeenCalledTimes(1);
    const [requete, cle] = executeRaw.mock.calls[0] as [
      TemplateStringsArray,
      string,
    ];
    expect(requete.join("?")).toContain("pg_advisory_xact_lock");
    expect(cle).toBe("email-verification:user-1");
    expect(executeRaw.mock.invocationCallOrder[0]!).toBeLessThan(
      tokenDeleteMany.mock.invocationCallOrder[0]!,
    );
  });

  it("ne touche pas aux jetons DÉJÀ consommés", async () => {
    // Ils sont la trace de l'activation, et le discriminant du renvoi. Les
    // effacer rendrait un compte activé indéfiniment éligible au renvoi.
    await replacePendingEmailVerificationToken({
      userId: "user-1",
      tokenHash: "b".repeat(64),
      expiresAt: EXPIRE_LE,
    });

    const [args] = tokenDeleteMany.mock.calls[0] as [
      { where: { usedAt: null } },
    ];
    expect(args.where.usedAt).toBeNull();
  });
});

describe("findEmailVerificationToken", () => {
  it("cherche par hash, jamais par jeton clair", async () => {
    // Le clair ne vit que dans l'URL de l'email (dictionnaire
    // §verification_tokens). Le stocker ou l'interroger tel quel ferait d'une
    // fuite de base une fuite de comptes activables.
    await findEmailVerificationToken("c".repeat(64));

    expect(tokenFindUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tokenHash: "c".repeat(64) } }),
    );
  });

  it("renvoie null pour un hash inconnu", async () => {
    expect(await findEmailVerificationToken("d".repeat(64))).toBeNull();
  });

  it("remonte la date d'expiration et la consommation", async () => {
    tokenFindUnique.mockResolvedValue({
      id: "token-1",
      userId: "user-1",
      purpose: "email_verification",
      expiresAt: EXPIRE_LE,
      usedAt: null,
      user: { authProviders: [{ provider: "local" }] },
    });

    expect(await findEmailVerificationToken("c".repeat(64))).toEqual({
      id: "token-1",
      userId: "user-1",
      expiresAt: EXPIRE_LE,
      usedAt: null,
    });
  });

  it("ignore un jeton d'un autre usage", async () => {
    // Un jeton `password_reset` ne doit pas activer un compte : les deux TTL
    // diffèrent (1 h contre 24 h) et les deux parcours n'ont pas le même
    // niveau de preuve.
    tokenFindUnique.mockResolvedValue({
      id: "token-1",
      userId: "user-1",
      purpose: "password_reset",
      expiresAt: EXPIRE_LE,
      usedAt: null,
    });

    expect(await findEmailVerificationToken("c".repeat(64))).toBeNull();
  });

  it("traite le jeton d'un compte invité, sans mot de passe, comme inexistant", async () => {
    // Le lien d'invitation et celui d'activation partagent l'usage
    // `email_verification` (SPEC, dictionnaire). Collé dans `/activation`, le
    // premier ouvrirait un compte sans mot de passe : il n'y est pas reconnu.
    tokenFindUnique.mockResolvedValue({
      id: "token-1",
      userId: "user-1",
      purpose: "email_verification",
      expiresAt: EXPIRE_LE,
      usedAt: null,
      user: { authProviders: [] },
    });

    expect(await findEmailVerificationToken("c".repeat(64))).toBeNull();
  });
});

describe("activateAccountWithToken", () => {
  it("marque le jeton consommé, active le compte et horodate la vérification", async () => {
    await activateAccountWithToken({
      tokenId: "token-1",
      userId: "user-1",
      now: MAINTENANT,
    });

    expect(tokenUpdate).toHaveBeenCalledWith({
      where: { id: "token-1", usedAt: null },
      data: { usedAt: MAINTENANT },
    });
    expect(userUpdate).toHaveBeenCalledWith({
      where: {
        id: "user-1",
        emailVerifiedAt: null,
        deletedAt: null,
        // Second filet du refus de `findEmailVerificationToken` : un compte
        // sans mot de passe local ne s'active que par l'invitation.
        authProviders: { some: { provider: "local" } },
      },
      data: { isActive: true, emailVerifiedAt: MAINTENANT },
    });
  });

  it("refuse d'activer un compte déjà vérifié ou pseudonymisé", async () => {
    // `emailVerifiedAt: null` interdit à un jeton émis AVANT une désactivation
    // administrative de rouvrir le compte ; `deletedAt: null` à un lien de
    // ressusciter une identité pseudonymisée. Sans ces deux clauses, l'update
    // passerait sur n'importe quel état : c'est le second versant de B1.
    await activateAccountWithToken({
      tokenId: "token-1",
      userId: "user-1",
      now: MAINTENANT,
    });

    const [args] = userUpdate.mock.calls[0] as [
      { where: { emailVerifiedAt: null; deletedAt: null } },
    ];
    expect(args.where.emailVerifiedAt).toBeNull();
    expect(args.where.deletedAt).toBeNull();
  });

  it("conditionne l'écriture à `usedAt: null`", async () => {
    // Anti-rejeu au niveau de la BASE, et pas seulement du contrôle applicatif
    // qui précède. Deux clics simultanés sur le même lien passent tous les deux
    // la lecture ; c'est cette clause qui fait perdre le second.
    await activateAccountWithToken({
      tokenId: "token-1",
      userId: "user-1",
      now: MAINTENANT,
    });

    const [args] = tokenUpdate.mock.calls[0] as [{ where: { usedAt: null } }];
    expect(args.where.usedAt).toBeNull();
  });

  it("fait les deux écritures dans la même transaction", async () => {
    // Un jeton consommé sans activation laisse un compte inactivable : le lien
    // ne marche plus, et le renvoi non plus puisqu'un jeton consommé existe.
    await activateAccountWithToken({
      tokenId: "token-1",
      userId: "user-1",
      now: MAINTENANT,
    });

    expect(tokenUpdate).toHaveBeenCalledOnce();
    expect(userUpdate).toHaveBeenCalledOnce();
  });
});

describe("replaceLocalPasswordHash", () => {
  const ENTREE = {
    userId: "user-1",
    ancienHash: "$2b$10$hashbcryptfictif",
    nouveauHash: "$argon2id$v=19$m=19456,t=2,p=1$fictif",
  };

  it("ne remplace que le hash relu au login, sur le provider local", async () => {
    // Écriture conditionnelle : si le mot de passe a changé entre la
    // vérification et cette écriture, l'ancien hash ne matche plus et le
    // nouveau mot de passe n'est pas écrasé par celui qu'on vient de vérifier.
    authProviderUpdateMany.mockResolvedValue({ count: 1 });
    await expect(replaceLocalPasswordHash(ENTREE)).resolves.toBe(true);
    expect(authProviderUpdateMany).toHaveBeenCalledWith({
      where: {
        userId: "user-1",
        provider: "local",
        passwordHash: "$2b$10$hashbcryptfictif",
      },
      data: { passwordHash: "$argon2id$v=19$m=19456,t=2,p=1$fictif" },
    });
  });

  it("répond faux quand le hash a changé entre-temps", async () => {
    authProviderUpdateMany.mockResolvedValue({ count: 0 });
    await expect(replaceLocalPasswordHash(ENTREE)).resolves.toBe(false);
  });
});

describe("findUserById", () => {
  it("lit la date de révocation des sessions avec le compte", async () => {
    // ADR-018 §8 : la révocation se contrôle à la lecture du compte qui a déjà
    // lieu à chaque requête, sans aller-retour de plus.
    userFindUnique.mockResolvedValue(null);
    const { findUserById } = await import("./auth");
    await findUserById("user-1");
    const [args] = userFindUnique.mock.calls[0] as [
      { select: Record<string, unknown> },
    ];
    expect(args.select["sessionsRevokedAt"]).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Réinitialisation du mot de passe - `US-COMPTE-MOT-DE-PASSE-OUBLIE`
// ─────────────────────────────────────────────────────────────────────────

describe("PASSWORD_RESET_PURPOSE", () => {
  it("vaut la seconde valeur que le CHECK SQL accepte", () => {
    expect(PASSWORD_RESET_PURPOSE).toBe("password_reset");
  });
});

describe("findAccountForPasswordReset", () => {
  it("ne retient qu'un compte actif, non effacé, porteur d'un mot de passe local", async () => {
    // Plan validé de T-V3-05, point 5 : un compte sans provider local est
    // traité comme un compte inactif. Créer un mot de passe là où il n'y en a
    // jamais eu trancherait le rattachement Google et mot de passe (ADR-005).
    userFindFirst.mockResolvedValue({ id: "user-1", firstname: "Camille" });

    const compte = await findAccountForPasswordReset("camille@example.test");

    expect(compte).toEqual({ id: "user-1", firstname: "Camille" });
    expect(userFindFirst).toHaveBeenCalledWith({
      where: {
        email: "camille@example.test",
        isActive: true,
        deletedAt: null,
        authProviders: { some: { provider: "local" } },
      },
      select: { id: true, firstname: true },
    });
  });

  it("rend null quand aucun compte ne répond aux critères", async () => {
    userFindFirst.mockResolvedValue(null);

    expect(
      await findAccountForPasswordReset("inconnu@example.test"),
    ).toBeNull();
  });
});

describe("replacePendingPasswordResetToken", () => {
  it("efface les jetons de réinitialisation en attente puis crée le nouveau, dans une transaction", async () => {
    // Le précédent lien ne doit plus rien ouvrir : deux liens valides pour un
    // compte, ce serait deux fenêtres d'une heure au lieu d'une.
    await replacePendingPasswordResetToken({
      userId: "user-1",
      tokenHash: "b".repeat(64),
      expiresAt: EXPIRE_LE,
    });

    expect(tokenDeleteMany).toHaveBeenCalledWith({
      where: { userId: "user-1", purpose: "password_reset", usedAt: null },
    });
    expect(tokenCreate).toHaveBeenCalledWith({
      data: {
        userId: "user-1",
        tokenHash: "b".repeat(64),
        purpose: "password_reset",
        expiresAt: EXPIRE_LE,
      },
    });
  });

  it("prend un verrou consultatif propre au compte avant d'effacer", async () => {
    // Constat B1 du testeur : sans lui, deux remplacements simultanés laissent
    // chacun leur jeton. Le verrou doit précéder la suppression.
    await replacePendingPasswordResetToken({
      userId: "user-1",
      tokenHash: "b".repeat(64),
      expiresAt: EXPIRE_LE,
    });

    expect(executeRaw).toHaveBeenCalledTimes(1);
    const [requete, cle] = executeRaw.mock.calls[0] as [
      TemplateStringsArray,
      string,
    ];
    expect(requete.join("?")).toContain("pg_advisory_xact_lock");
    expect(cle).toBe("password-reset:user-1");
    expect(executeRaw.mock.invocationCallOrder[0]!).toBeLessThan(
      tokenDeleteMany.mock.invocationCallOrder[0]!,
    );
  });

  it("ne touche pas aux jetons d'activation du compte", async () => {
    await replacePendingPasswordResetToken({
      userId: "user-1",
      tokenHash: "b".repeat(64),
      expiresAt: EXPIRE_LE,
    });

    expect(tokenDeleteMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ purpose: "email_verification" }),
      }),
    );
  });
});

describe("findPasswordResetToken", () => {
  function ligne(overrides: Record<string, unknown> = {}) {
    return {
      id: "token-1",
      userId: "user-1",
      purpose: "password_reset",
      expiresAt: EXPIRE_LE,
      usedAt: null,
      user: {
        email: "camille@example.test",
        firstname: "Camille",
        lastname: "Durand",
        isActive: true,
        deletedAt: null,
        authProviders: [{ provider: "local" }],
      },
      ...overrides,
    };
  }

  it("cherche par hash et rend le jeton avec le contexte de la politique", async () => {
    tokenFindUnique.mockResolvedValue(ligne());

    const jeton = await findPasswordResetToken("c".repeat(64));

    expect(tokenFindUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tokenHash: "c".repeat(64) } }),
    );
    expect(jeton).toEqual({
      id: "token-1",
      userId: "user-1",
      expiresAt: EXPIRE_LE,
      usedAt: null,
      account: {
        email: "camille@example.test",
        firstname: "Camille",
        lastname: "Durand",
      },
    });
  });

  it("traite un jeton d'activation comme inexistant", async () => {
    // Un lien d'activation détourné vers l'écran de réinitialisation ne doit
    // rien ouvrir : les deux usages n'ont ni le même TTL ni le même effet.
    tokenFindUnique.mockResolvedValue(ligne({ purpose: "email_verification" }));

    expect(await findPasswordResetToken("c".repeat(64))).toBeNull();
  });

  it("rend null quand le hash ne correspond à rien", async () => {
    tokenFindUnique.mockResolvedValue(null);

    expect(await findPasswordResetToken("c".repeat(64))).toBeNull();
  });

  it.each([
    ["désactivé", { isActive: false }],
    ["effacé", { deletedAt: new Date("2026-12-01T00:00:00.000Z") }],
    ["sans mot de passe local", { authProviders: [] }],
  ])(
    "rend le jeton sans compte quand le compte est devenu %s",
    async (_cas, surcharge) => {
      // Le jeton a été émis quand le compte était éligible ; il ne doit plus
      // rien ouvrir s'il ne l'est plus. L'action en fait « Lien invalide ».
      const base = ligne();
      tokenFindUnique.mockResolvedValue({
        ...base,
        user: { ...base.user, ...surcharge },
      });

      const jeton = await findPasswordResetToken("c".repeat(64));

      expect(jeton?.account).toBeNull();
    },
  );
});

describe("resetPasswordWithToken", () => {
  const ENTREE = {
    tokenId: "token-1",
    userId: "user-1",
    passwordHash: "$argon2id$v=19$m=19456,t=2,p=1$sel$hash",
    now: MAINTENANT,
  };

  beforeEach(() => {
    tokenUpdateMany.mockResolvedValue({ count: 1 });
    tokenDeleteMany.mockResolvedValue({ count: 0 });
    userUpdateMany.mockResolvedValue({ count: 1 });
    authProviderUpdateMany.mockResolvedValue({ count: 1 });
    auditLogCreate.mockResolvedValue({});
  });

  it("consomme le jeton sous une garde qui revérifie usage, consommation et échéance", async () => {
    // La lecture de l'action précède la transaction : un jeton consommé ou
    // échu entre les deux doit perdre ICI, au niveau de la base.
    await resetPasswordWithToken(ENTREE);

    expect(tokenUpdateMany).toHaveBeenCalledWith({
      where: {
        id: "token-1",
        userId: "user-1",
        purpose: "password_reset",
        usedAt: null,
        expiresAt: { gt: MAINTENANT },
      },
      data: { usedAt: MAINTENANT },
    });
  });

  it("efface les autres jetons de réinitialisation en attente du compte", async () => {
    await resetPasswordWithToken(ENTREE);

    expect(tokenDeleteMany).toHaveBeenCalledWith({
      where: { userId: "user-1", purpose: "password_reset", usedAt: null },
    });
  });

  it("écrit le nouveau hash sur le provider local", async () => {
    await resetPasswordWithToken(ENTREE);

    expect(authProviderUpdateMany).toHaveBeenCalledWith({
      where: { userId: "user-1", provider: "local" },
      data: { passwordHash: ENTREE.passwordHash },
    });
  });

  it("révoque les sessions du compte à l'instant de la réinitialisation", async () => {
    // ADR-018 §8 : tout jeton de session émis avant cette date est refusé à
    // la lecture du compte.
    await resetPasswordWithToken(ENTREE);

    expect(userUpdateMany).toHaveBeenCalledWith({
      where: { id: "user-1", isActive: true, deletedAt: null },
      data: { sessionsRevokedAt: MAINTENANT },
    });
  });

  it("journalise un UPDATE sur auth_providers, motif dans `details`, sans aucun hash", async () => {
    await resetPasswordWithToken(ENTREE);

    expect(auditLogCreate).toHaveBeenCalledTimes(1);
    expect(auditLogCreate).toHaveBeenCalledWith({
      data: {
        entityType: "auth_providers",
        entityId: "user-1",
        action: "UPDATE",
        actorId: "user-1",
        details: { reason: "password_reset" },
      },
    });
    expect(JSON.stringify(auditLogCreate.mock.calls)).not.toContain("argon2");
  });

  it("rend true quand tout est écrit", async () => {
    expect(await resetPasswordWithToken(ENTREE)).toBe(true);
  });

  it("rend false et n'écrit rien d'autre quand la garde du jeton ne retient aucune ligne", async () => {
    tokenUpdateMany.mockResolvedValue({ count: 0 });

    expect(await resetPasswordWithToken(ENTREE)).toBe(false);
    expect(authProviderUpdateMany).not.toHaveBeenCalled();
    expect(userUpdateMany).not.toHaveBeenCalled();
    expect(auditLogCreate).not.toHaveBeenCalled();
  });

  it("rend false quand le compte n'est plus éligible, en annulant la transaction", async () => {
    // Le jeton a déjà été marqué consommé dans la transaction : seule une
    // levée l'annule. Rendre false sans lever laisserait un jeton brûlé et
    // un mot de passe inchangé.
    userUpdateMany.mockResolvedValue({ count: 0 });

    expect(await resetPasswordWithToken(ENTREE)).toBe(false);
    expect(auditLogCreate).not.toHaveBeenCalled();
  });

  it("rend false quand le provider local a disparu, en annulant la transaction", async () => {
    authProviderUpdateMany.mockResolvedValue({ count: 0 });

    expect(await resetPasswordWithToken(ENTREE)).toBe(false);
    expect(auditLogCreate).not.toHaveBeenCalled();
  });

  it("laisse remonter une panne de base", async () => {
    // Une panne n'est pas un refus : la déguiser en « lien déjà utilisé »
    // enverrait la personne refaire une demande qui échouerait pareil.
    authProviderUpdateMany.mockRejectedValue(new Error("connexion perdue"));

    await expect(resetPasswordWithToken(ENTREE)).rejects.toThrow(
      "connexion perdue",
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Invitation - `US-UTILISATEUR-AJOUTER` (T-B1-05)
// ─────────────────────────────────────────────────────────────────────────

describe("findInvitationToken", () => {
  function jeton(
    user: Record<string, unknown>,
    purpose = "email_verification",
  ) {
    return {
      id: "token-1",
      userId: "user-1",
      purpose,
      expiresAt: EXPIRE_LE,
      usedAt: null,
      user: {
        email: "ines@example.test",
        firstname: "Inès",
        lastname: "Garnier",
        isActive: false,
        deletedAt: null,
        emailVerifiedAt: null,
        authProviders: [],
        ...user,
      },
    };
  }

  it("cherche par hash et rend le contexte de la politique pour un invité", async () => {
    tokenFindUnique.mockResolvedValue(jeton({}));

    const trouve = await findInvitationToken("e".repeat(64));

    expect(tokenFindUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tokenHash: "e".repeat(64) } }),
    );
    expect(trouve).toEqual({
      id: "token-1",
      userId: "user-1",
      expiresAt: EXPIRE_LE,
      usedAt: null,
      account: {
        email: "ines@example.test",
        firstname: "Inès",
        lastname: "Garnier",
      },
    });
  });

  it("traite un jeton de réinitialisation comme inexistant", async () => {
    tokenFindUnique.mockResolvedValue(jeton({}, "password_reset"));
    expect(await findInvitationToken("e".repeat(64))).toBeNull();
  });

  it("rend null quand le hash ne correspond à rien", async () => {
    expect(await findInvitationToken("e".repeat(64))).toBeNull();
  });

  it("n'admet pas le lien d'activation d'une inscription", async () => {
    // Le compte a déjà un mot de passe : `/invitation` lui en ferait poser un
    // second, sans la preuve de l'ancien.
    tokenFindUnique.mockResolvedValue(
      jeton({ authProviders: [{ provider: "local" }] }),
    );
    expect((await findInvitationToken("e".repeat(64)))?.account).toBeNull();
  });

  it("n'admet ni compte déjà vérifié, ni compte effacé, ni compte actif", async () => {
    for (const etat of [
      { emailVerifiedAt: MAINTENANT },
      { deletedAt: MAINTENANT },
      { isActive: true },
    ]) {
      tokenFindUnique.mockResolvedValue(jeton(etat));
      expect((await findInvitationToken("e".repeat(64)))?.account).toBeNull();
    }
  });
});

describe("acceptInvitationWithToken", () => {
  const ENTREE = {
    tokenId: "token-1",
    userId: "user-1",
    passwordHash: "$argon2id$v=19$m=19456,t=2,p=1$sel$hash",
    now: MAINTENANT,
  };

  beforeEach(() => {
    tokenUpdateMany.mockResolvedValue({ count: 1 });
    userUpdateMany.mockResolvedValue({ count: 1 });
    authProviderCreate.mockResolvedValue({ id: 1 });
  });

  it("consomme le jeton sous garde, active le compte et pose le mot de passe", async () => {
    expect(await acceptInvitationWithToken(ENTREE)).toBe(true);

    expect(tokenUpdateMany).toHaveBeenCalledWith({
      where: {
        id: "token-1",
        userId: "user-1",
        purpose: "email_verification",
        usedAt: null,
        expiresAt: { gt: MAINTENANT },
      },
      data: { usedAt: MAINTENANT },
    });
    expect(tokenDeleteMany).toHaveBeenCalledWith({
      where: { userId: "user-1", purpose: "email_verification", usedAt: null },
    });
    expect(userUpdateMany).toHaveBeenCalledWith({
      where: {
        id: "user-1",
        isActive: false,
        deletedAt: null,
        emailVerifiedAt: null,
        authProviders: { none: { provider: "local" } },
      },
      data: { isActive: true, emailVerifiedAt: MAINTENANT },
    });
    expect(authProviderCreate).toHaveBeenCalledWith({
      data: {
        userId: "user-1",
        provider: "local",
        passwordHash: ENTREE.passwordHash,
      },
    });
  });

  it("n'écrit rien d'autre quand le jeton n'est plus consommable", async () => {
    tokenUpdateMany.mockResolvedValue({ count: 0 });

    expect(await acceptInvitationWithToken(ENTREE)).toBe(false);
    expect(userUpdateMany).not.toHaveBeenCalled();
    expect(authProviderCreate).not.toHaveBeenCalled();
  });

  it("annule quand le compte n'est plus un invité", async () => {
    // Désactivé par un admin après avoir été vérifié, effacé, ou doté d'un
    // mot de passe entre-temps : la consommation du jeton doit être annulée.
    userUpdateMany.mockResolvedValue({ count: 0 });

    expect(await acceptInvitationWithToken(ENTREE)).toBe(false);
    expect(authProviderCreate).not.toHaveBeenCalled();
  });

  it("perd proprement la course contre une autre création du provider", async () => {
    authProviderCreate.mockRejectedValue({ code: "P2002" });
    expect(await acceptInvitationWithToken(ENTREE)).toBe(false);
  });

  it("laisse remonter une panne de base", async () => {
    tokenUpdateMany.mockRejectedValue(new Error("connexion perdue"));
    await expect(acceptInvitationWithToken(ENTREE)).rejects.toThrow(
      "connexion perdue",
    );
  });

  it("n'écrit aucun audit, comme l'activation", async () => {
    await acceptInvitationWithToken(ENTREE);
    expect(auditLogCreate).not.toHaveBeenCalled();
  });
});
