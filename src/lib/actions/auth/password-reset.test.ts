// @vitest-environment node
//
// Server Actions du mot de passe oublié, `US-COMPTE-MOT-DE-PASSE-OUBLIE`.
//
// Deux temps. La DEMANDE répond la même chose quoi qu'il advienne : compte
// inconnu, compte inactif, quota dépassé, panne du quota ou de l'écriture du
// jeton (Constitution §4.2, constats B1 et B2 de la PR #63). La
// RÉINITIALISATION, elle, n'est pas un chemin d'énumération (le jeton est un
// secret de 256 bits), elle peut donc dire pourquoi elle refuse.
import { beforeEach, describe, expect, it, vi } from "vitest";

const findAccountForPasswordReset = vi.fn();
const replacePendingPasswordResetToken = vi.fn();
const findPasswordResetToken = vi.fn();
const resetPasswordWithToken = vi.fn();
vi.mock("@/lib/db/queries/auth", () => ({
  findAccountForPasswordReset: (email: string) =>
    findAccountForPasswordReset(email),
  replacePendingPasswordResetToken: (input: unknown) =>
    replacePendingPasswordResetToken(input),
  findPasswordResetToken: (hash: string) => findPasswordResetToken(hash),
  resetPasswordWithToken: (input: unknown) => resetPasswordWithToken(input),
}));

const sendPasswordResetEmail = vi.fn();
vi.mock("@/lib/email/reinitialisation", () => ({
  sendPasswordResetEmail: (input: unknown) => sendPasswordResetEmail(input),
}));

const sendPasswordChangedEmail = vi.fn();
vi.mock("@/lib/email/mot-de-passe-modifie", () => ({
  sendPasswordChangedEmail: (input: unknown) => sendPasswordChangedEmail(input),
}));

// Même mock que pour l'activation (`activate.test.ts`) : l'envoi est lancé
// immédiatement, jamais attendu, et son échec ne peut pas atteindre la réponse.
const dispatchEmail = vi.fn(
  (_libelle: string, envoyer: () => Promise<void>) => {
    void envoyer().catch(() => undefined);
  },
);
vi.mock("@/lib/email/dispatch", () => ({
  dispatchEmail: (libelle: string, envoyer: () => Promise<void>) =>
    dispatchEmail(libelle, envoyer),
}));

const consumeRateLimit = vi.fn();
const clearRateLimit = vi.fn();
vi.mock("@/lib/rate-limit", () => ({
  consumeRateLimit: (key: string, limit: number, windowMs: number) =>
    consumeRateLimit(key, limit, windowMs),
  clearRateLimit: (key: string) => clearRateLimit(key),
  passwordResetRateLimitKey: (email: string) =>
    `reset:${email.trim().toLowerCase()}`,
  loginRateLimitKey: (email: string) => `login:${email}`,
  PASSWORD_RESET_LIMIT: 3,
  PASSWORD_RESET_WINDOW_MS: 24 * 60 * 60 * 1000,
}));

const hashPassword = vi.fn();
vi.mock("@/lib/auth/password", () => ({
  hashPassword: (plain: string) => hashPassword(plain),
}));

const redirect = vi.fn((url: string) => {
  throw Object.assign(new Error("NEXT_REDIRECT"), {
    digest: `NEXT_REDIRECT;push;${url};307;`,
  });
});
vi.mock("next/navigation", () => ({
  redirect: (url: string) => redirect(url),
}));

const {
  requestPasswordReset,
  requestPasswordResetFormAction,
  resetPassword,
  resetPasswordFormAction,
} = await import("./password-reset");
const { hashVerificationToken } = await import("@/lib/auth/verification-token");
const { PASSWORD_POLICY_MESSAGES } = await import("@/lib/validations/auth");

const JETON = "a".repeat(43);
const MOT_DE_PASSE = "une-phrase-de-passe-solide";
const APRES_REINITIALISATION = "/connexion?mot-de-passe=modifie";

const COMPTE = { id: "user-1", firstname: "Camille" };

function jetonEnBase(overrides: Record<string, unknown> = {}) {
  return {
    id: "token-1",
    userId: "user-1",
    expiresAt: new Date(Date.now() + 30 * 60_000),
    usedAt: null,
    account: {
      email: "camille@example.test",
      firstname: "Camille",
      lastname: "Durand",
    },
    ...overrides,
  };
}

/// `redirect()` lève et next-safe-action relance l'interruption : la
/// réinitialisation réussie REJETTE. Sur les refus, le `.catch` est
/// transparent.
function reinitialiser(input: Parameters<typeof resetPassword>[0]) {
  return resetPassword(input).catch(() => undefined);
}

function formulaire(champs: Record<string, string>): FormData {
  const donnees = new FormData();
  for (const [nom, valeur] of Object.entries(champs)) donnees.set(nom, valeur);
  return donnees;
}

beforeEach(() => {
  vi.clearAllMocks();
  findAccountForPasswordReset.mockResolvedValue(COMPTE);
  replacePendingPasswordResetToken.mockResolvedValue(undefined);
  findPasswordResetToken.mockResolvedValue(jetonEnBase());
  resetPasswordWithToken.mockResolvedValue(true);
  consumeRateLimit.mockResolvedValue({ allowed: true });
  clearRateLimit.mockResolvedValue(undefined);
  hashPassword.mockResolvedValue("$argon2id$v=19$m=19456,t=2,p=1$sel$hash");
  sendPasswordResetEmail.mockResolvedValue(undefined);
  sendPasswordChangedEmail.mockResolvedValue(undefined);
});

// ─────────────────────────────────────────────────────────────────────────
// La demande
// ─────────────────────────────────────────────────────────────────────────

describe("requestPasswordReset : compte actif", () => {
  it("émet un jeton d'une heure, rangé par son hash", async () => {
    const avant = Date.now();

    await requestPasswordReset({ email: "camille@example.test" });

    expect(replacePendingPasswordResetToken).toHaveBeenCalledTimes(1);
    const [entree] = replacePendingPasswordResetToken.mock.calls[0] as [
      { userId: string; tokenHash: string; expiresAt: Date },
    ];
    expect(entree.userId).toBe("user-1");
    expect(entree.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    const ttl = entree.expiresAt.getTime() - avant;
    expect(ttl).toBeGreaterThan(60 * 60_000 - 5_000);
    expect(ttl).toBeLessThanOrEqual(60 * 60_000 + 5_000);
  });

  it("envoie le lien avec le jeton EN CLAIR, dont le hash est celui rangé en base", async () => {
    await requestPasswordReset({ email: "camille@example.test" });

    expect(sendPasswordResetEmail).toHaveBeenCalledTimes(1);
    const [envoi] = sendPasswordResetEmail.mock.calls[0] as [
      { to: string; firstname: string; token: string },
    ];
    expect(envoi.to).toBe("camille@example.test");
    // Le prénom ENREGISTRÉ : l'email part vers une boîte dont l'auteur de la
    // demande n'est pas forcément le titulaire.
    expect(envoi.firstname).toBe("Camille");
    const [entree] = replacePendingPasswordResetToken.mock.calls[0] as [
      { tokenHash: string },
    ];
    expect(hashVerificationToken(envoi.token)).toBe(entree.tokenHash);
  });

  it("confie l'envoi à `dispatchEmail`, hors du chemin de réponse", async () => {
    await requestPasswordReset({ email: "camille@example.test" });

    expect(dispatchEmail).toHaveBeenCalledTimes(1);
  });

  it("répond l'accusé générique", async () => {
    const resultat = await requestPasswordReset({
      email: "camille@example.test",
    });

    expect(resultat?.data).toEqual({ sent: true });
  });
});

describe("requestPasswordReset : quota", () => {
  it("décompte sur `reset:<email>` en minuscules, 3 par 24 h", async () => {
    await requestPasswordReset({ email: "Camille@Example.TEST" });

    expect(consumeRateLimit).toHaveBeenCalledWith(
      "reset:camille@example.test",
      3,
      24 * 60 * 60 * 1000,
    );
  });

  it("décompte AVANT de lire le compte, et sur une adresse inconnue aussi", async () => {
    // PLAN S4 §11.2 : un compteur qui n'existerait que pour les comptes connus
    // serait un oracle. Et décompter après la lecture laisserait marteler
    // l'action avec des adresses inconnues sans rien consommer.
    findAccountForPasswordReset.mockResolvedValue(null);

    await requestPasswordReset({ email: "inconnu@example.test" });

    expect(consumeRateLimit).toHaveBeenCalledTimes(1);
    const ordreQuota = consumeRateLimit.mock.invocationCallOrder[0]!;
    const ordreLecture =
      findAccountForPasswordReset.mock.invocationCallOrder[0]!;
    expect(ordreQuota).toBeLessThan(ordreLecture);
  });

  it("refuse la quatrième demande : aucun jeton, aucun email", async () => {
    consumeRateLimit.mockResolvedValue({ allowed: false, retryAfterMs: 1_000 });

    const resultat = await requestPasswordReset({
      email: "camille@example.test",
    });

    expect(replacePendingPasswordResetToken).not.toHaveBeenCalled();
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
    expect(resultat?.data).toEqual({ sent: true });
  });

  it("lit quand même le compte au-delà du plafond, pour ne pas répondre plus vite", async () => {
    consumeRateLimit.mockResolvedValue({ allowed: false, retryAfterMs: 1_000 });

    await requestPasswordReset({ email: "camille@example.test" });

    expect(findAccountForPasswordReset).toHaveBeenCalledTimes(1);
  });
});

describe("requestPasswordReset : anti-énumération", () => {
  // DoD complémentaire de T-V3-05 : même message pour un email inconnu, un
  // compte inactif et une demande au-delà du plafond, vérifié par test.
  it("rend exactement la même réponse pour les quatre issues", async () => {
    const reponses = [];

    findAccountForPasswordReset.mockResolvedValue(COMPTE);
    reponses.push(await requestPasswordReset({ email: "actif@example.test" }));

    // `findAccountForPasswordReset` ne rend que les comptes éligibles : un
    // compte inconnu, inactif ou sans mot de passe local y vaut null.
    findAccountForPasswordReset.mockResolvedValue(null);
    reponses.push(
      await requestPasswordReset({ email: "inconnu@example.test" }),
    );
    reponses.push(
      await requestPasswordReset({ email: "inactif@example.test" }),
    );

    findAccountForPasswordReset.mockResolvedValue(COMPTE);
    consumeRateLimit.mockResolvedValue({ allowed: false, retryAfterMs: 1_000 });
    reponses.push(await requestPasswordReset({ email: "actif@example.test" }));

    for (const reponse of reponses) {
      expect(reponse).toEqual(reponses[0]);
    }
  });

  it("n'émet rien pour un compte inconnu ou inéligible", async () => {
    findAccountForPasswordReset.mockResolvedValue(null);

    await requestPasswordReset({ email: "inconnu@example.test" });

    expect(replacePendingPasswordResetToken).not.toHaveBeenCalled();
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
  });

  it("vaut refus quand le quota est illisible, sans lever et sans envoi", async () => {
    // Constat B2 de la PR #63 : une panne du quota qui remonterait donnerait à
    // cette seule issue une réponse que les autres n'ont pas.
    const erreur = vi.spyOn(console, "error").mockImplementation(() => {});
    consumeRateLimit.mockRejectedValue(new Error("transaction expirée"));

    const resultat = await requestPasswordReset({
      email: "camille@example.test",
    });

    expect(resultat?.data).toEqual({ sent: true });
    expect(resultat?.serverError).toBeUndefined();
    expect(replacePendingPasswordResetToken).not.toHaveBeenCalled();
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
    expect(erreur).toHaveBeenCalled();
    erreur.mockRestore();
  });

  it("rend l'accusé générique quand l'écriture du jeton échoue, et le journalise", async () => {
    // Seul un compte éligible écrit un jeton : une panne qui remonterait
    // dirait l'existence du compte (même famille que le constat B1).
    const erreur = vi.spyOn(console, "error").mockImplementation(() => {});
    replacePendingPasswordResetToken.mockRejectedValue(new Error("deadlock"));

    const resultat = await requestPasswordReset({
      email: "camille@example.test",
    });

    expect(resultat?.data).toEqual({ sent: true });
    expect(resultat?.serverError).toBeUndefined();
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
    expect(erreur).toHaveBeenCalled();
    erreur.mockRestore();
  });
});

describe("requestPasswordResetFormAction", () => {
  it("rend `sent` après une demande valide", async () => {
    const etat = await requestPasswordResetFormAction(
      {},
      formulaire({ email: "camille@example.test" }),
    );

    expect(etat).toEqual({ sent: true });
  });

  it("rend une erreur de saisie pour une adresse mal formée, sans rien décompter", async () => {
    const etat = await requestPasswordResetFormAction(
      {},
      formulaire({ email: "pas-un-email" }),
    );

    expect(etat.sent).toBeUndefined();
    expect(etat.error).toBe("Renseignez une adresse email valide.");
    expect(consumeRateLimit).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────
// La réinitialisation
// ─────────────────────────────────────────────────────────────────────────

const SAISIE = {
  token: JETON,
  password: MOT_DE_PASSE,
  passwordConfirmation: MOT_DE_PASSE,
};

describe("resetPassword : états du jeton", () => {
  it("cherche le jeton par son HASH", async () => {
    await reinitialiser(SAISIE);

    expect(findPasswordResetToken).toHaveBeenCalledWith(
      hashVerificationToken(JETON),
    );
  });

  it("refuse un jeton inconnu : « invalid »", async () => {
    findPasswordResetToken.mockResolvedValue(null);

    const resultat = await reinitialiser(SAISIE);

    expect(resultat?.data).toEqual({ outcome: "invalid" });
    expect(resetPasswordWithToken).not.toHaveBeenCalled();
  });

  it("refuse un jeton dont le compte n'est plus éligible : « invalid »", async () => {
    findPasswordResetToken.mockResolvedValue(jetonEnBase({ account: null }));

    const resultat = await reinitialiser(SAISIE);

    expect(resultat?.data).toEqual({ outcome: "invalid" });
    expect(hashPassword).not.toHaveBeenCalled();
  });

  it("refuse un jeton expiré", async () => {
    findPasswordResetToken.mockResolvedValue(
      jetonEnBase({ expiresAt: new Date(Date.now() - 1_000) }),
    );

    const resultat = await reinitialiser(SAISIE);

    expect(resultat?.data).toEqual({ outcome: "expired" });
    expect(resetPasswordWithToken).not.toHaveBeenCalled();
  });

  it("refuse un jeton déjà consommé", async () => {
    findPasswordResetToken.mockResolvedValue(
      jetonEnBase({ usedAt: new Date(Date.now() - 60_000) }),
    );

    const resultat = await reinitialiser(SAISIE);

    expect(resultat?.data).toEqual({ outcome: "already_used" });
    expect(resetPasswordWithToken).not.toHaveBeenCalled();
  });

  it("rend « already_used » quand la garde de la transaction ne retient rien", async () => {
    // Course perdue entre deux soumissions, ou jeton échu entre la lecture
    // et l'écriture. Même message que pour un jeton consommé.
    resetPasswordWithToken.mockResolvedValue(false);

    const resultat = await reinitialiser(SAISIE);

    expect(resultat?.data).toEqual({ outcome: "already_used" });
    expect(redirect).not.toHaveBeenCalled();
    expect(sendPasswordChangedEmail).not.toHaveBeenCalled();
  });
});

describe("resetPassword : politique du mot de passe", () => {
  it("refuse un mot de passe courant sans consommer le jeton", async () => {
    const resultat = await reinitialiser({
      ...SAISIE,
      password: "123456789012",
      passwordConfirmation: "123456789012",
    });

    expect(resultat?.data).toEqual({ policy: "common" });
    expect(hashPassword).not.toHaveBeenCalled();
    expect(resetPasswordWithToken).not.toHaveBeenCalled();
  });

  it("refuse un mot de passe porteur d'un terme du contexte du COMPTE", async () => {
    // Les termes se lisent sur le compte (prénom, nom, partie locale de
    // l'email) : le formulaire de réinitialisation ne les demande pas.
    const resultat = await reinitialiser({
      ...SAISIE,
      password: "durand-et-son-velo-rouge",
      passwordConfirmation: "durand-et-son-velo-rouge",
    });

    expect(resultat?.data).toEqual({ policy: "context" });
    expect(resetPasswordWithToken).not.toHaveBeenCalled();
  });

  it("ne lit pas la politique sur un jeton déjà refusé", async () => {
    // Le refus du lien prime : dire « mot de passe trop courant » à qui
    // tient un lien mort l'inviterait à corriger pour rien.
    findPasswordResetToken.mockResolvedValue(null);

    const resultat = await reinitialiser({
      ...SAISIE,
      password: "123456789012",
      passwordConfirmation: "123456789012",
    });

    expect(resultat?.data).toEqual({ outcome: "invalid" });
  });
});

describe("resetPassword : succès", () => {
  it("hache le nouveau mot de passe et le pose avec le jeton, dans une écriture unique", async () => {
    await reinitialiser(SAISIE);

    expect(hashPassword).toHaveBeenCalledWith(MOT_DE_PASSE);
    expect(resetPasswordWithToken).toHaveBeenCalledWith({
      tokenId: "token-1",
      userId: "user-1",
      passwordHash: "$argon2id$v=19$m=19456,t=2,p=1$sel$hash",
      now: expect.any(Date),
    });
  });

  it("efface le verrou de connexion du compte", async () => {
    // Plan validé, point 6 : sans quoi la personne lirait « connectez-vous »
    // puis « trop de tentatives ».
    await reinitialiser(SAISIE);

    expect(clearRateLimit).toHaveBeenCalledWith("login:camille@example.test");
  });

  it("aboutit même si l'effacement du verrou échoue, et le journalise", async () => {
    const erreur = vi.spyOn(console, "error").mockImplementation(() => {});
    clearRateLimit.mockRejectedValue(new Error("tunnel tombé"));

    await reinitialiser(SAISIE);

    expect(redirect).toHaveBeenCalledWith(APRES_REINITIALISATION);
    expect(erreur).toHaveBeenCalled();
    erreur.mockRestore();
  });

  it("envoie la notification « mot de passe modifié » à l'adresse du compte", async () => {
    await reinitialiser(SAISIE);

    expect(sendPasswordChangedEmail).toHaveBeenCalledWith({
      to: "camille@example.test",
      firstname: "Camille",
    });
  });

  it("redirige vers la connexion avec le marqueur de succès", async () => {
    await reinitialiser(SAISIE);

    expect(redirect).toHaveBeenCalledWith(APRES_REINITIALISATION);
  });
});

describe("resetPasswordFormAction", () => {
  function soumettre(champs: Record<string, string>) {
    return resetPasswordFormAction({}, formulaire(champs));
  }

  it("porte le refus de politique sur le champ mot de passe, avec le message de l'inscription", async () => {
    const etat = await soumettre({
      ...SAISIE,
      password: "123456789012",
      passwordConfirmation: "123456789012",
    });

    expect(etat.fieldErrors?.password).toBe(PASSWORD_POLICY_MESSAGES.common);
    expect(etat.outcome).toBeUndefined();
  });

  it("porte la longueur sur le champ mot de passe", async () => {
    const etat = await soumettre({
      ...SAISIE,
      password: "court",
      passwordConfirmation: "court",
    });

    expect(etat.fieldErrors?.password).toBe(
      "Mot de passe : 12 caractères minimum",
    );
    expect(findPasswordResetToken).not.toHaveBeenCalled();
  });

  it("porte la non-correspondance sur le champ de confirmation", async () => {
    const etat = await soumettre({
      ...SAISIE,
      passwordConfirmation: "une-autre-phrase-de-passe",
    });

    expect(etat.fieldErrors?.passwordConfirmation).toBe(
      "Les mots de passe ne correspondent pas",
    );
  });

  it("rend l'état du lien quand le jeton est refusé", async () => {
    findPasswordResetToken.mockResolvedValue(
      jetonEnBase({ expiresAt: new Date(Date.now() - 1_000) }),
    );

    const etat = await soumettre(SAISIE);

    expect(etat.outcome).toBe("expired");
  });

  it("vaut « invalid » pour un jeton malformé, qui n'atteint pas l'action", async () => {
    const etat = await soumettre({ ...SAISIE, token: "pas/un+jeton=" });

    expect(etat.outcome).toBe("invalid");
    expect(findPasswordResetToken).not.toHaveBeenCalled();
  });

  it("rend le message générique sur une panne serveur", async () => {
    const erreur = vi.spyOn(console, "error").mockImplementation(() => {});
    hashPassword.mockRejectedValue(new Error("module natif absent"));

    const etat = await soumettre(SAISIE);

    expect(etat.error).toBe(
      "Une erreur est survenue. Réessayez dans un instant.",
    );
    erreur.mockRestore();
  });
});

describe("resetPasswordFormAction : repli de validation", () => {
  // Constat B2 de l'agent testeur : quand aucun message ne s'extrait des
  // champs (forme d'erreur de next-safe-action qui change à une montée de
  // version, erreur portée au niveau du formulaire), le repli rendait
  // « Lien invalide » et le formulaire retirait un lien parfaitement bon.
  it("ne déclare pas le lien invalide sur une erreur qui ne porte pas sur le jeton", async () => {
    vi.resetModules();
    vi.doMock("@/lib/safe-action", () => ({
      actionClient: {
        inputSchema: () => ({
          action: () => async () => ({
            validationErrors: { _errors: ["Formulaire illisible"] },
          }),
        }),
      },
    }));
    const isole = await import("./password-reset");

    const etat = await isole.resetPasswordFormAction(
      {},
      formulaire({
        token: JETON,
        password: MOT_DE_PASSE,
        passwordConfirmation: MOT_DE_PASSE,
      }),
    );

    expect(etat.outcome).toBeUndefined();
    expect(etat.error).toBe("Vérifiez les champs du formulaire.");
    vi.doUnmock("@/lib/safe-action");
  });
});
