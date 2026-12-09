// Jetons d'activation et d'invitation contre un vrai PostgreSQL (T-B1-05).
//
// `auth.test.ts` mocke la base : il prouve la forme des requêtes, pas ce que
// PostgreSQL en fait. Ici : le verrou consultatif sous vraie concurrence (DoD,
// report de T-V3-05), et les filtres de relation (`authProviders: { some }` /
// `{ none }`) qui distinguent un invité d'un inscrit, que seul le SQL réel
// valide.
//
// `pnpm test:db` : base de dev par le tunnel en local, base jetable du job
// `e2e` en CI. Les comptes portent un email unique et sont retirés à la fin.
import { randomBytes } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

if (!process.env["DATABASE_URL"]) {
  throw new Error("DATABASE_URL absente : `pnpm test:db` exige une base.");
}

const { db } = await import("@/lib/db/client");
const { generateVerificationToken } =
  await import("@/lib/auth/verification-token");
const {
  acceptInvitationWithToken,
  activateAccountWithToken,
  findEmailVerificationToken,
  findInvitationToken,
  replacePendingEmailVerificationToken,
} = await import("./auth");

const JOUR = 24 * 60 * 60 * 1000;
const comptes: string[] = [];

async function creerCompte(options: { motDePasse: boolean }): Promise<string> {
  const user = await db.user.create({
    data: {
      email: `auth-db-${randomBytes(6).toString("hex")}@example.test`,
      firstname: "Inès",
      lastname: "Garnier",
      roles: ["ROLE_TECH"],
      isActive: false,
    },
    select: { id: true },
  });
  comptes.push(user.id);
  if (options.motDePasse) {
    await db.authProvider.create({
      data: { userId: user.id, provider: "local", passwordHash: "$argon2id$x" },
    });
  }
  return user.id;
}

async function poserJeton(
  userId: string,
): Promise<{ token: string; id: string }> {
  const { token, tokenHash } = generateVerificationToken();
  const ligne = await db.verificationToken.create({
    data: {
      userId,
      tokenHash,
      purpose: "email_verification",
      expiresAt: new Date(Date.now() + JOUR),
    },
    select: { id: true },
  });
  return { token, id: ligne.id };
}

afterAll(async () => {
  for (const id of comptes) {
    await db.verificationToken.deleteMany({ where: { userId: id } });
    await db.authProvider.deleteMany({ where: { userId: id } });
    await db.user.deleteMany({ where: { id } });
  }
  await db.$disconnect();
});

describe("replacePendingEmailVerificationToken contre PostgreSQL", () => {
  it("ne laisse qu'un lien vivant sous des réémissions simultanées", async () => {
    // Même course que le constat B1 de T-V3-05 sur la réinitialisation : sans
    // verrou, chaque transaction efface ce qu'elle voit (rien de non commité)
    // et insère le sien.
    const id = await creerCompte({ motDePasse: false });

    await Promise.all(
      Array.from({ length: 5 }, () => {
        const { tokenHash } = generateVerificationToken();
        return replacePendingEmailVerificationToken({
          userId: id,
          tokenHash,
          expiresAt: new Date(Date.now() + JOUR),
        });
      }),
    );

    expect(
      await db.verificationToken.count({
        where: { userId: id, purpose: "email_verification", usedAt: null },
      }),
    ).toBe(1);
  });
});

describe("invité et inscrit : un jeton ne change pas de parcours", () => {
  it("le lien d'un invité n'est pas reconnu par l'activation", async () => {
    const id = await creerCompte({ motDePasse: false });
    const { tokenHash } = generateVerificationToken();
    await db.verificationToken.create({
      data: {
        userId: id,
        tokenHash,
        purpose: "email_verification",
        expiresAt: new Date(Date.now() + JOUR),
      },
    });

    expect(await findEmailVerificationToken(tokenHash)).toBeNull();
    expect((await findInvitationToken(tokenHash))?.account).not.toBeNull();
  });

  it("l'activation ne passe pas sur un compte sans mot de passe, même appelée de front", async () => {
    const id = await creerCompte({ motDePasse: false });
    const jeton = await poserJeton(id);

    await expect(
      activateAccountWithToken({
        tokenId: jeton.id,
        userId: id,
        now: new Date(),
      }),
    ).rejects.toMatchObject({ code: "P2025" });

    const compte = await db.user.findUniqueOrThrow({
      where: { id },
      select: { isActive: true, emailVerifiedAt: true },
    });
    expect(compte).toEqual({ isActive: false, emailVerifiedAt: null });
    // La transaction a annulé la consommation du jeton avec elle.
    expect(
      (
        await db.verificationToken.findUniqueOrThrow({
          where: { id: jeton.id },
        })
      ).usedAt,
    ).toBeNull();
  });

  it("l'acceptation active l'invité, pose son mot de passe et tue ses autres liens", async () => {
    const id = await creerCompte({ motDePasse: false });
    const jeton = await poserJeton(id);
    const maintenant = new Date();

    expect(
      await acceptInvitationWithToken({
        tokenId: jeton.id,
        userId: id,
        passwordHash: "$argon2id$pose",
        now: maintenant,
      }),
    ).toBe(true);

    const compte = await db.user.findUniqueOrThrow({
      where: { id },
      select: {
        isActive: true,
        emailVerifiedAt: true,
        authProviders: { select: { provider: true, passwordHash: true } },
      },
    });
    expect(compte.isActive).toBe(true);
    expect(compte.emailVerifiedAt).not.toBeNull();
    expect(compte.authProviders).toEqual([
      { provider: "local", passwordHash: "$argon2id$pose" },
    ]);
  });

  it("l'acceptation n'écrit rien sur un compte qui a déjà un mot de passe", async () => {
    const id = await creerCompte({ motDePasse: true });
    const jeton = await poserJeton(id);

    expect(
      await acceptInvitationWithToken({
        tokenId: jeton.id,
        userId: id,
        passwordHash: "$argon2id$autre",
        now: new Date(),
      }),
    ).toBe(false);

    const provider = await db.authProvider.findFirstOrThrow({
      where: { userId: id, provider: "local" },
      select: { passwordHash: true },
    });
    expect(provider.passwordHash).toBe("$argon2id$x");
    expect(
      (
        await db.verificationToken.findUniqueOrThrow({
          where: { id: jeton.id },
        })
      ).usedAt,
    ).toBeNull();
  });

  it("de deux acceptations simultanées du même lien, une seule aboutit", async () => {
    const id = await creerCompte({ motDePasse: false });
    const jeton = await poserJeton(id);

    const issues = await Promise.all(
      ["$argon2id$a", "$argon2id$b"].map((passwordHash) =>
        acceptInvitationWithToken({
          tokenId: jeton.id,
          userId: id,
          passwordHash,
          now: new Date(),
        }),
      ),
    );

    expect(issues.filter(Boolean)).toHaveLength(1);
    expect(await db.authProvider.count({ where: { userId: id } })).toBe(1);
  });
});
