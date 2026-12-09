// @vitest-environment node
//
// Acceptation d'une invitation - `US-UTILISATEUR-AJOUTER` §Cas nominal : le
// lien ouvre l'écran partagé « Définir un mot de passe », le mot de passe suit
// ADR-018, et le compte devient actif à ce moment-là (T-B1-05).
//
// Comme pour la réinitialisation, ce chemin peut dire pourquoi il refuse : le
// jeton est un secret de 256 bits, son porteur n'apprend rien.
import { beforeEach, describe, expect, it, vi } from "vitest";

const findInvitationToken = vi.fn();
const acceptInvitationWithToken = vi.fn();
vi.mock("@/lib/db/queries/auth", () => ({
  findInvitationToken: (hash: string) => findInvitationToken(hash),
  acceptInvitationWithToken: (input: unknown) =>
    acceptInvitationWithToken(input),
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

const { acceptInvitation, acceptInvitationFormAction } =
  await import("./invitation");
const { hashVerificationToken } = await import("@/lib/auth/verification-token");

const JETON = "b".repeat(43);
const BON = "une-phrase-de-passe-solide";

function invitation(overrides: Record<string, unknown> = {}) {
  return {
    id: "token-1",
    userId: "user-9",
    expiresAt: new Date(Date.now() + 60_000),
    usedAt: null,
    account: {
      email: "ines.garnier@example.test",
      firstname: "Inès",
      lastname: "Garnier",
    },
    ...overrides,
  };
}

function accepter(password = BON, token = JETON) {
  return acceptInvitation({
    token,
    password,
    passwordConfirmation: password,
  }).catch(() => undefined);
}

beforeEach(() => {
  vi.clearAllMocks();
  findInvitationToken.mockResolvedValue(invitation());
  acceptInvitationWithToken.mockResolvedValue(true);
  hashPassword.mockResolvedValue("$argon2id$hash");
});

describe("acceptInvitation : états du jeton", () => {
  it("cherche le jeton par son HASH", async () => {
    await accepter();
    expect(findInvitationToken).toHaveBeenCalledWith(
      hashVerificationToken(JETON),
    );
  });

  it("refuse un jeton inconnu : « invalid »", async () => {
    findInvitationToken.mockResolvedValue(null);
    expect((await accepter())?.data).toEqual({ outcome: "invalid" });
  });

  it("refuse un jeton dont le compte n'est plus un invité : « invalid »", async () => {
    findInvitationToken.mockResolvedValue(invitation({ account: null }));
    expect((await accepter())?.data).toEqual({ outcome: "invalid" });
    expect(acceptInvitationWithToken).not.toHaveBeenCalled();
  });

  it("dit « déjà utilisé » pour un lien consommé, même si le compte est actif depuis", async () => {
    // Le cas ordinaire : l'invité a déjà choisi son mot de passe, donc son
    // compte n'est plus « invité ». « Connectez-vous » le sert mieux que
    // « lien invalide ».
    findInvitationToken.mockResolvedValue(
      invitation({ usedAt: new Date(), account: null }),
    );
    expect((await accepter())?.data).toEqual({ outcome: "already_used" });
  });

  it("refuse un jeton expiré", async () => {
    findInvitationToken.mockResolvedValue(
      invitation({ expiresAt: new Date(Date.now() - 1) }),
    );
    expect((await accepter())?.data).toEqual({ outcome: "expired" });
    expect(hashPassword).not.toHaveBeenCalled();
  });

  it("rend « already_used » quand la garde de la transaction ne retient rien", async () => {
    acceptInvitationWithToken.mockResolvedValue(false);
    expect((await accepter())?.data).toEqual({ outcome: "already_used" });
    expect(redirect).not.toHaveBeenCalled();
  });
});

describe("acceptInvitation : politique du mot de passe (ADR-018)", () => {
  it("refuse un mot de passe courant sans consommer le jeton", async () => {
    expect((await accepter("motdepasse123"))?.data).toEqual({
      policy: "common",
    });
    expect(acceptInvitationWithToken).not.toHaveBeenCalled();
  });

  it("lit les termes du contexte sur le compte INVITÉ", async () => {
    // Le formulaire ne saisit ni nom ni email : ce sont ceux que
    // l'administrateur a posés qui comptent.
    expect((await accepter("garnier-et-son-velo"))?.data).toEqual({
      policy: "context",
    });
    expect((await accepter("ines.garnier-2026!"))?.data).toEqual({
      policy: "context",
    });
  });

  it("refuse le nom du service", async () => {
    expect((await accepter("homecyclhome-pour-moi"))?.data).toEqual({
      policy: "context",
    });
  });

  it("refuse un mot de passe trop court, sans lire le jeton", async () => {
    await accepter("court");
    expect(findInvitationToken).not.toHaveBeenCalled();
  });
});

describe("acceptInvitation : succès", () => {
  it("hache puis pose le mot de passe avec le jeton, dans une écriture unique", async () => {
    await accepter();

    expect(hashPassword).toHaveBeenCalledWith(BON);
    expect(acceptInvitationWithToken).toHaveBeenCalledWith({
      tokenId: "token-1",
      userId: "user-9",
      passwordHash: "$argon2id$hash",
      now: expect.any(Date) as Date,
    });
  });

  it("redirige vers la connexion avec le message d'activation", async () => {
    await accepter();
    expect(redirect).toHaveBeenCalledWith("/connexion?compte=active");
  });
});

describe("acceptInvitationFormAction", () => {
  function formulaire(champs: Record<string, string>): FormData {
    const data = new FormData();
    for (const [cle, valeur] of Object.entries(champs)) data.set(cle, valeur);
    return data;
  }

  it("porte le refus de politique sur le champ mot de passe", async () => {
    const etat = await acceptInvitationFormAction(
      {},
      formulaire({
        token: JETON,
        password: "motdepasse123",
        passwordConfirmation: "motdepasse123",
      }),
    );

    expect(etat.fieldErrors?.password).toBe(
      "Ce mot de passe fait partie des plus courants : choisissez-en un autre",
    );
  });

  it("rend l'état du lien quand le jeton est refusé", async () => {
    findInvitationToken.mockResolvedValue(null);
    const etat = await acceptInvitationFormAction(
      {},
      formulaire({
        token: JETON,
        password: BON,
        passwordConfirmation: BON,
      }),
    );
    expect(etat).toEqual({ outcome: "invalid" });
  });

  it("vaut « invalid » pour un jeton malformé", async () => {
    const etat = await acceptInvitationFormAction(
      {},
      formulaire({
        token: "pas un jeton !",
        password: BON,
        passwordConfirmation: BON,
      }),
    );
    expect(etat).toEqual({ outcome: "invalid" });
    expect(findInvitationToken).not.toHaveBeenCalled();
  });

  it("porte la non-correspondance sur le champ de confirmation", async () => {
    const etat = await acceptInvitationFormAction(
      {},
      formulaire({
        token: JETON,
        password: BON,
        passwordConfirmation: `${BON}-autre`,
      }),
    );
    expect(etat.fieldErrors?.passwordConfirmation).toBe(
      "Les mots de passe ne correspondent pas",
    );
  });
});
