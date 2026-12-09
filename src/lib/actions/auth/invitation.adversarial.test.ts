// @vitest-environment node
//
// Cas hostiles de l'invitation (T-B1-05), contre les requêtes RÉELLES de
// `queries/auth.ts` et une base simulée : ce qui est éprouvé, c'est qu'un
// jeton ne change pas de parcours. Le lien d'activation d'une inscription ne
// pose pas un second mot de passe par `/invitation`, et le lien d'invitation
// n'ouvre pas un compte sans mot de passe par `/activation`.
import { beforeEach, describe, expect, it, vi } from "vitest";

type CompteSimule = {
  email: string;
  firstname: string;
  lastname: string;
  isActive: boolean;
  deletedAt: Date | null;
  emailVerifiedAt: Date | null;
  authProviders: { provider: string }[];
};

const JETON_INVITATION = "i".repeat(43);
const JETON_INSCRIPTION = "s".repeat(43);

let comptes: Record<string, CompteSimule> = {};
let jetons: Record<
  string,
  {
    id: string;
    userId: string;
    purpose: string;
    expiresAt: Date;
    usedAt: Date | null;
  }
> = {};

const tokenUpdate = vi.fn();
const tokenUpdateMany = vi.fn();
const userUpdate = vi.fn();
const userUpdateMany = vi.fn();
const authProviderCreate = vi.fn();
const tokenDeleteMany = vi.fn();

vi.mock("@/lib/db/client", () => ({
  db: {
    verificationToken: {
      findUnique: ({ where }: { where: { tokenHash: string } }) => {
        const jeton = jetons[where.tokenHash];
        if (!jeton) return Promise.resolve(null);
        return Promise.resolve({ ...jeton, user: comptes[jeton.userId] });
      },
    },
    $transaction: (rappel: (tx: unknown) => unknown) =>
      rappel({
        verificationToken: {
          update: tokenUpdate,
          updateMany: tokenUpdateMany,
          deleteMany: tokenDeleteMany,
        },
        user: { update: userUpdate, updateMany: userUpdateMany },
        authProvider: { create: authProviderCreate },
      }),
  },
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

vi.mock("@/lib/email/dispatch", () => ({ dispatchEmail: vi.fn() }));

const { hashVerificationToken } = await import("@/lib/auth/verification-token");
const { acceptInvitation } = await import("./invitation");
const { activateAccount } = await import("./activate");

const BON = "une-phrase-de-passe-solide";

beforeEach(() => {
  vi.clearAllMocks();
  tokenUpdateMany.mockResolvedValue({ count: 1 });
  userUpdateMany.mockResolvedValue({ count: 1 });
  hashPassword.mockResolvedValue("$argon2id$hash");

  comptes = {
    invite: {
      email: "ines@example.test",
      firstname: "Inès",
      lastname: "Garnier",
      isActive: false,
      deletedAt: null,
      emailVerifiedAt: null,
      authProviders: [],
    },
    inscrit: {
      email: "camille@example.test",
      firstname: "Camille",
      lastname: "Durand",
      isActive: false,
      deletedAt: null,
      emailVerifiedAt: null,
      authProviders: [{ provider: "local" }],
    },
  };
  const demain = new Date(Date.now() + 24 * 60 * 60 * 1000);
  jetons = {
    [hashVerificationToken(JETON_INVITATION)]: {
      id: "jeton-invitation",
      userId: "invite",
      purpose: "email_verification",
      expiresAt: demain,
      usedAt: null,
    },
    [hashVerificationToken(JETON_INSCRIPTION)]: {
      id: "jeton-inscription",
      userId: "inscrit",
      purpose: "email_verification",
      expiresAt: demain,
      usedAt: null,
    },
  };
});

describe("un jeton ne change pas de parcours", () => {
  it("le lien d'invitation collé dans `/activation` n'active rien", async () => {
    const reponse = await activateAccount({ token: JETON_INVITATION }).catch(
      () => undefined,
    );

    expect(reponse?.data).toEqual({ outcome: "invalid" });
    expect(tokenUpdate).not.toHaveBeenCalled();
    expect(userUpdate).not.toHaveBeenCalled();
  });

  it("le lien d'activation d'une inscription ne pose pas de mot de passe par `/invitation`", async () => {
    const reponse = await acceptInvitation({
      token: JETON_INSCRIPTION,
      password: BON,
      passwordConfirmation: BON,
    }).catch(() => undefined);

    expect(reponse?.data).toEqual({ outcome: "invalid" });
    expect(hashPassword).not.toHaveBeenCalled();
    expect(authProviderCreate).not.toHaveBeenCalled();
  });

  it("le lien d'invitation d'un compte désactivé depuis ne rouvre rien", async () => {
    // Un administrateur ne peut pas désactiver un invité (point 8 du plan),
    // mais un compte vérifié puis fermé ne doit jamais repasser par là.
    const invite = comptes["invite"];
    if (!invite) throw new Error("fixture");
    invite.emailVerifiedAt = new Date();

    const reponse = await acceptInvitation({
      token: JETON_INVITATION,
      password: BON,
      passwordConfirmation: BON,
    }).catch(() => undefined);

    expect(reponse?.data).toEqual({ outcome: "invalid" });
    expect(authProviderCreate).not.toHaveBeenCalled();
  });

  it("le lien d'invitation d'un compte effacé ne ressuscite rien", async () => {
    const invite = comptes["invite"];
    if (!invite) throw new Error("fixture");
    invite.deletedAt = new Date();

    const reponse = await acceptInvitation({
      token: JETON_INVITATION,
      password: BON,
      passwordConfirmation: BON,
    }).catch(() => undefined);

    expect(reponse?.data).toEqual({ outcome: "invalid" });
  });

  it("un rôle glissé dans la charge utile n'atteint rien", async () => {
    await acceptInvitation({
      token: JETON_INVITATION,
      password: BON,
      passwordConfirmation: BON,
      roles: ["ROLE_ADMIN"],
    } as never).catch(() => undefined);

    const appel = userUpdateMany.mock.calls[0]?.[0] as {
      data: Record<string, unknown>;
    };
    expect(appel.data).not.toHaveProperty("roles");
  });
});
