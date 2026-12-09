// @vitest-environment node
//
// Cas hostiles du mot de passe oublié, `US-COMPTE-MOT-DE-PASSE-OUBLIE`.
//
// `password-reset.test.ts` couvre les chemins nominaux et les refus attendus.
// Ce fichier-ci prend le point de vue de qui cherche à faire parler l'action :
// classer une adresse par ce qui lui est répondu, faire consommer un jeton
// sans poser de mot de passe, ou lire dans la réponse ce qu'elle ne doit pas
// porter.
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
  // Les vraies implémentations : la forme de la clé fait partie de ce que ce
  // fichier éprouve.
  passwordResetRateLimitKey: (email: string) =>
    `reset:${email.trim().toLowerCase()}`,
  loginRateLimitKey: (email: string) => `login:${email}`,
  PASSWORD_RESET_LIMIT: 3,
  PASSWORD_RESET_WINDOW_MS: 24 * 60 * 60 * 1000,
}));

const HASH_NEUF = "$argon2id$v=19$m=19456,t=2,p=1$sel$hash";
const hashPassword = vi.fn();
vi.mock("@/lib/auth/password", () => ({
  hashPassword: (plain: string) => hashPassword(plain),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), {
      digest: `NEXT_REDIRECT;push;${url};307;`,
    });
  },
}));

const {
  requestPasswordReset,
  requestPasswordResetFormAction,
  resetPassword,
  resetPasswordFormAction,
} = await import("./password-reset");
const { PASSWORD_POLICY_MESSAGES } = await import("@/lib/validations/auth");

const JETON = "a".repeat(43);
const MOT_DE_PASSE = "une-phrase-de-passe-solide";
const EMAIL_COMPTE = "camille@example.test";

const COMPTE = { id: "user-1", firstname: "Camille" };

function jetonEnBase(overrides: Record<string, unknown> = {}) {
  return {
    id: "token-1",
    userId: "user-1",
    expiresAt: new Date(Date.now() + 30 * 60_000),
    usedAt: null,
    account: {
      email: EMAIL_COMPTE,
      firstname: "Camille",
      lastname: "Durand",
    },
    ...overrides,
  };
}

const SAISIE = {
  token: JETON,
  password: MOT_DE_PASSE,
  passwordConfirmation: MOT_DE_PASSE,
};

function reinitialiser(input: Parameters<typeof resetPassword>[0]) {
  return resetPassword(input).catch(() => undefined);
}

function formulaire(champs: Record<string, string>): FormData {
  const donnees = new FormData();
  for (const [nom, valeur] of Object.entries(champs)) donnees.set(nom, valeur);
  return donnees;
}

let journal: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  journal = vi.spyOn(console, "error").mockImplementation(() => {});
  findAccountForPasswordReset.mockResolvedValue(COMPTE);
  replacePendingPasswordResetToken.mockResolvedValue(undefined);
  findPasswordResetToken.mockResolvedValue(jetonEnBase());
  resetPasswordWithToken.mockResolvedValue(true);
  consumeRateLimit.mockResolvedValue({ allowed: true });
  clearRateLimit.mockResolvedValue(undefined);
  hashPassword.mockResolvedValue(HASH_NEUF);
  sendPasswordResetEmail.mockResolvedValue(undefined);
  sendPasswordChangedEmail.mockResolvedValue(undefined);
});

// ─────────────────────────────────────────────────────────────────────────
// La demande
// ─────────────────────────────────────────────────────────────────────────

describe("requestPasswordReset : ce que la réponse ne doit pas porter", () => {
  it("ne laisse fuir ni le jeton émis, ni l'identifiant du compte", async () => {
    // Le jeton ne doit vivre que dans l'email. Rendu à l'appelant, il ferait
    // de l'action un distributeur de liens de réinitialisation pour toute
    // adresse dont on connaît l'existence.
    const resultat = await requestPasswordReset({ email: EMAIL_COMPTE });

    const [entree] = replacePendingPasswordResetToken.mock.calls[0] as [
      { tokenHash: string },
    ];
    const [envoi] = sendPasswordResetEmail.mock.calls[0] as [{ token: string }];
    const serialise = JSON.stringify(resultat);
    expect(serialise).not.toContain(envoi.token);
    expect(serialise).not.toContain(entree.tokenHash);
    expect(serialise).not.toContain(COMPTE.id);
    expect(serialise).not.toContain("Camille");
  });
});

describe("requestPasswordReset : la panne de la lecture du compte", () => {
  // Plan validé, point 6 : cette panne REMONTE. Elle frappe toutes les
  // adresses de la même façon, donc ne classe personne, et la déguiser en
  // accusé ferait croire à un envoi qui n'a pas eu lieu.
  it("remonte en erreur serveur plutôt que de passer pour un accusé", async () => {
    findAccountForPasswordReset.mockRejectedValue(new Error("P1001"));

    const resultat = await requestPasswordReset({ email: EMAIL_COMPTE });

    expect(resultat?.data).toBeUndefined();
    expect(resultat?.serverError).toBe(
      "Une erreur est survenue. Réessayez dans un instant.",
    );
    expect(replacePendingPasswordResetToken).not.toHaveBeenCalled();
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
  });

  it("rend la même erreur quelle que soit l'adresse, et le formulaire la dit", async () => {
    findAccountForPasswordReset.mockRejectedValue(new Error("P1001"));

    const connu = await requestPasswordResetFormAction(
      {},
      formulaire({ email: EMAIL_COMPTE }),
    );
    const inconnu = await requestPasswordResetFormAction(
      {},
      formulaire({ email: "inconnu@example.test" }),
    );

    expect(connu).toEqual(inconnu);
    expect(connu.sent).toBeUndefined();
    expect(connu.error).toBe(
      "Une erreur est survenue. Réessayez dans un instant.",
    );
  });
});

describe("requestPasswordReset : forme de l'adresse", () => {
  it("décompte et cherche le compte sur une seule et même forme", async () => {
    // La clé du quota est normalisée (`reset:<email>` en minuscules, sans
    // espaces de bord). Si la lecture du compte portait une autre forme, une
    // demande légitime serait décomptée pour un compte jamais cherché : aucun
    // email, et l'accusé générique dirait pourtant que tout va bien.
    for (const saisie of [
      EMAIL_COMPTE,
      "Camille@Example.TEST",
      ` ${EMAIL_COMPTE} `,
    ]) {
      vi.clearAllMocks();
      consumeRateLimit.mockResolvedValue({ allowed: true });
      findAccountForPasswordReset.mockResolvedValue(COMPTE);
      replacePendingPasswordResetToken.mockResolvedValue(undefined);

      const resultat = await requestPasswordReset({ email: saisie });

      // Une saisie refusée par le schéma ne décompte rien : rien à comparer,
      // et le formulaire affiche « adresse email valide ».
      if (resultat?.validationErrors) {
        expect(consumeRateLimit).not.toHaveBeenCalled();
        expect(findAccountForPasswordReset).not.toHaveBeenCalled();
        continue;
      }

      const cle = consumeRateLimit.mock.calls[0]![0] as string;
      const lue = findAccountForPasswordReset.mock.calls[0]![0] as string;
      expect(cle, saisie).toBe(`reset:${lue}`);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────
// La réinitialisation
// ─────────────────────────────────────────────────────────────────────────

describe("resetPassword : rien ne s'écrit sur un refus", () => {
  it("n'appelle ni hachage ni écriture quand le compte du jeton n'est plus éligible", async () => {
    findPasswordResetToken.mockResolvedValue(jetonEnBase({ account: null }));

    await reinitialiser(SAISIE);

    expect(hashPassword).not.toHaveBeenCalled();
    expect(resetPasswordWithToken).not.toHaveBeenCalled();
    expect(sendPasswordChangedEmail).not.toHaveBeenCalled();
    expect(clearRateLimit).not.toHaveBeenCalled();
  });

  it("ne notifie ni ne déverrouille quand la garde de la transaction refuse", async () => {
    // Course perdue : le mot de passe n'a pas été posé. Annoncer « votre mot
    // de passe a été modifié » et libérer le verrou de connexion seraient
    // deux effets d'une écriture qui n'a pas eu lieu.
    resetPasswordWithToken.mockResolvedValue(false);

    await reinitialiser(SAISIE);

    expect(sendPasswordChangedEmail).not.toHaveBeenCalled();
    expect(clearRateLimit).not.toHaveBeenCalled();
  });

  it.each([
    ["jeton inconnu", () => findPasswordResetToken.mockResolvedValue(null)],
    [
      "jeton expiré",
      () =>
        findPasswordResetToken.mockResolvedValue(
          jetonEnBase({ expiresAt: new Date(Date.now() - 1_000) }),
        ),
    ],
    [
      "jeton consommé",
      () =>
        findPasswordResetToken.mockResolvedValue(
          jetonEnBase({ usedAt: new Date(Date.now() - 1_000) }),
        ),
    ],
    [
      "compte inéligible",
      () =>
        findPasswordResetToken.mockResolvedValue(
          jetonEnBase({ account: null }),
        ),
    ],
    ["course perdue", () => resetPasswordWithToken.mockResolvedValue(false)],
  ])(
    "ne renvoie ni adresse, ni nom, ni hash au porteur du lien (%s)",
    async (_cas, preparer) => {
      // Le porteur d'un lien n'a pas à apprendre à QUEL compte il appartient :
      // un lien intercepté dirait l'adresse de sa victime.
      preparer();

      const resultat = await reinitialiser(SAISIE);

      const serialise = JSON.stringify(resultat);
      expect(serialise).not.toContain(EMAIL_COMPTE);
      expect(serialise).not.toContain("Durand");
      expect(serialise).not.toContain("argon2id");
      expect(serialise).not.toContain("user-1");
    },
  );
});

describe("resetPasswordFormAction : les trois causes de refus de politique", () => {
  // SPEC §Cas d'erreur, précisé le 2026-12-09 : « les messages sont ceux de
  // `US-COMPTE-CREER`, un par cause : trop long, trop courant, terme du
  // contexte ». Aucune ne consomme le jeton.
  function soumettre(mot: string) {
    return resetPasswordFormAction(
      {},
      formulaire({
        token: JETON,
        password: mot,
        passwordConfirmation: mot,
      }),
    );
  }

  it("dit « trop long » au-delà de 128 caractères, sans toucher au jeton", async () => {
    const etat = await soumettre("a".repeat(129));

    expect(etat.fieldErrors?.password).toBe(
      "Mot de passe : 128 caractères maximum",
    );
    expect(etat.outcome).toBeUndefined();
    expect(findPasswordResetToken).not.toHaveBeenCalled();
    expect(resetPasswordWithToken).not.toHaveBeenCalled();
  });

  it("dit « terme du contexte » pour un mot de passe porteur du nom du compte", async () => {
    const etat = await soumettre("durand-et-son-velo-rouge");

    expect(etat.fieldErrors?.password).toBe(PASSWORD_POLICY_MESSAGES.context);
    expect(etat.outcome).toBeUndefined();
    expect(resetPasswordWithToken).not.toHaveBeenCalled();
  });

  it("dit « trop courant » et laisse le formulaire ouvert pour corriger", async () => {
    const etat = await soumettre("123456789012");

    expect(etat.fieldErrors?.password).toBe(PASSWORD_POLICY_MESSAGES.common);
    expect(etat.outcome).toBeUndefined();
    expect(resetPasswordWithToken).not.toHaveBeenCalled();
  });

  it("refuse une confirmation différente avant toute lecture en base", async () => {
    const etat = await resetPasswordFormAction(
      {},
      formulaire({
        token: JETON,
        password: MOT_DE_PASSE,
        passwordConfirmation: "une-autre-phrase-de-passe",
      }),
    );

    expect(etat.fieldErrors?.passwordConfirmation).toBe(
      "Les mots de passe ne correspondent pas",
    );
    expect(findPasswordResetToken).not.toHaveBeenCalled();
  });

  it("ne confond pas un champ manquant avec un lien invalide", async () => {
    // Un POST forgé sans `password` ne doit pas annoncer « Lien invalide » :
    // le lien, lui, est bon, et le message enverrait refaire une demande.
    const etat = await resetPasswordFormAction(
      {},
      formulaire({ token: JETON }),
    );

    expect(etat.outcome).toBeUndefined();
    expect(etat.fieldErrors?.password).toBeTruthy();
  });
});

describe("journal", () => {
  it("n'écrit jamais le mot de passe en clair dans les traces", async () => {
    hashPassword.mockRejectedValue(new Error("module natif absent"));

    await reinitialiser(SAISIE);

    const trace = JSON.stringify(journal.mock.calls);
    expect(trace).not.toContain(MOT_DE_PASSE);
  });
});
