// Mot de passe oublié contre un vrai PostgreSQL (T-V3-05).
//
// `password-reset.test.ts` mocke la base : il prouve ce que l'action demande,
// pas ce que PostgreSQL écrit. Ici le quota, la garde de consommation, la
// révocation et l'audit tournent pour de vrai. Seuls l'envoi (`after()`, hors
// contexte Next) et `redirect()` sont remplacés.
//
// `pnpm test:db` : base de dev par le tunnel en local, base jetable du job
// `e2e` en CI. Les comptes portent un email unique et sont retirés à la fin.
import { randomBytes } from "node:crypto";

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const dispatchEmail = vi.fn();
vi.mock("@/lib/email/dispatch", () => ({
  dispatchEmail: (libelle: string, envoyer: () => Promise<void>) =>
    dispatchEmail(libelle, envoyer),
}));

const redirect = vi.fn((url: string) => {
  throw Object.assign(new Error("NEXT_REDIRECT"), {
    digest: `NEXT_REDIRECT;push;${url};307;`,
  });
});
vi.mock("next/navigation", () => ({
  redirect: (url: string) => redirect(url),
}));

if (!process.env["DATABASE_URL"]) {
  // Un test de base sauté en silence vaut moins que pas de test.
  throw new Error("DATABASE_URL absente : `pnpm test:db` exige une base.");
}

const { db } = await import("@/lib/db/client");
const { hashPassword, verifyPassword } = await import("@/lib/auth/password");
const { generateVerificationToken } =
  await import("@/lib/auth/verification-token");
const { requestPasswordReset, resetPassword } =
  await import("./password-reset");
const { replacePendingPasswordResetToken } =
  await import("@/lib/db/queries/auth");

const NOUVEAU = "une-phrase-de-passe-toute-neuve";
const ANCIEN = "l-ancienne-phrase-de-passe";
const UNE_HEURE = 60 * 60 * 1000;

const comptes: Array<{ id: string; email: string }> = [];

async function creerCompte(
  options: { isActive?: boolean } = {},
): Promise<{ id: string; email: string }> {
  const email = `reset-db-${randomBytes(6).toString("hex")}@example.test`;
  const user = await db.user.create({
    data: {
      email,
      firstname: "Lucien",
      lastname: "Ferrand",
      roles: ["ROLE_CLIENT"],
      isActive: options.isActive ?? true,
      emailVerifiedAt: new Date(),
    },
    select: { id: true },
  });
  await db.authProvider.create({
    data: {
      userId: user.id,
      provider: "local",
      passwordHash: await hashPassword(ANCIEN),
    },
  });
  const compte = { id: user.id, email };
  comptes.push(compte);
  return compte;
}

async function poserJeton(
  userId: string,
  expiresAt: Date,
): Promise<{ token: string; id: string }> {
  const { token, tokenHash } = generateVerificationToken();
  const ligne = await db.verificationToken.create({
    data: { userId, tokenHash, purpose: "password_reset", expiresAt },
    select: { id: true },
  });
  return { token, id: ligne.id };
}

async function hashLocal(userId: string): Promise<string> {
  const provider = await db.authProvider.findFirstOrThrow({
    where: { userId, provider: "local" },
    select: { passwordHash: true },
  });
  return provider.passwordHash ?? "";
}

function reinitialiser(token: string, password = NOUVEAU) {
  return resetPassword({ token, password, passwordConfirmation: password });
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterAll(async () => {
  for (const { id, email } of comptes) {
    await db.auditLog.deleteMany({ where: { actorId: id } });
    await db.verificationToken.deleteMany({ where: { userId: id } });
    await db.authProvider.deleteMany({ where: { userId: id } });
    await db.user.deleteMany({ where: { id } });
    await db.rateLimit.deleteMany({
      where: { key: { in: [`reset:${email}`, `login:${email}`] } },
    });
  }
  await db.$disconnect();
});

describe("requestPasswordReset contre PostgreSQL", () => {
  it("refuse la quatrième demande dans les 24 h, avec la même réponse", async () => {
    const { id, email } = await creerCompte();

    const reponses = [];
    for (let i = 0; i < 4; i += 1) {
      reponses.push(await requestPasswordReset({ email }));
    }

    for (const reponse of reponses) {
      expect(reponse?.data).toEqual({ sent: true });
    }
    expect(dispatchEmail).toHaveBeenCalledTimes(3);
    expect(await db.rateLimit.count({ where: { key: `reset:${email}` } })).toBe(
      3,
    );
    // Chaque demande remplace la précédente : un seul lien vivant.
    expect(
      await db.verificationToken.count({
        where: { userId: id, purpose: "password_reset", usedAt: null },
      }),
    ).toBe(1);
  });

  it("ne laisse qu'un lien vivant sous des remplacements simultanés", async () => {
    // Constat B1 de l'agent testeur : en READ COMMITTED, une transaction ne
    // voit pas le jeton non commité d'une autre, n'efface rien et insère le
    // sien. Par l'action, le verrou du quota espace les appels et la course
    // ne se montre pas ; elle se montre en appelant le remplacement de front.
    const { id } = await creerCompte();

    await Promise.all(
      Array.from({ length: 5 }, () => {
        const { tokenHash } = generateVerificationToken();
        return replacePendingPasswordResetToken({
          userId: id,
          tokenHash,
          expiresAt: new Date(Date.now() + UNE_HEURE),
        });
      }),
    );

    expect(
      await db.verificationToken.count({
        where: { userId: id, purpose: "password_reset", usedAt: null },
      }),
    ).toBe(1);
  });

  it("compte les variantes de casse sur le même plafond", async () => {
    const { email } = await creerCompte();
    const variantes = [email.toUpperCase(), ` ${email} `, email, email];

    for (const variante of variantes) {
      await requestPasswordReset({ email: variante.trim() });
    }

    expect(dispatchEmail).toHaveBeenCalledTimes(3);
  });

  it("décompte une demande sur un compte inactif sans émettre de jeton", async () => {
    const { id, email } = await creerCompte({ isActive: false });

    const reponse = await requestPasswordReset({ email });

    expect(reponse?.data).toEqual({ sent: true });
    expect(dispatchEmail).not.toHaveBeenCalled();
    expect(await db.verificationToken.count({ where: { userId: id } })).toBe(0);
    expect(await db.rateLimit.count({ where: { key: `reset:${email}` } })).toBe(
      1,
    );
  });
});

describe("resetPassword contre PostgreSQL", () => {
  it("refuse un jeton expiré et n'écrit rien", async () => {
    const { id } = await creerCompte();
    const avant = await hashLocal(id);
    const { token, id: jetonId } = await poserJeton(
      id,
      new Date(Date.now() - 1_000),
    );

    const resultat = await reinitialiser(token);

    expect(resultat?.data).toEqual({ outcome: "expired" });
    expect(await hashLocal(id)).toBe(avant);
    const jeton = await db.verificationToken.findUniqueOrThrow({
      where: { id: jetonId },
    });
    expect(jeton.usedAt).toBeNull();
    const user = await db.user.findUniqueOrThrow({ where: { id } });
    expect(user.sessionsRevokedAt).toBeNull();
  });

  it("ne consomme pas le jeton sur un refus de politique", async () => {
    const { id } = await creerCompte();
    const { token, id: jetonId } = await poserJeton(
      id,
      new Date(Date.now() + UNE_HEURE),
    );

    const resultat = await reinitialiser(token, "123456789012");

    expect(resultat?.data).toEqual({ policy: "common" });
    const jeton = await db.verificationToken.findUniqueOrThrow({
      where: { id: jetonId },
    });
    expect(jeton.usedAt).toBeNull();
  });

  it("pose le mot de passe, consomme le jeton, révoque, journalise et libère le verrou", async () => {
    const { id, email } = await creerCompte();
    const { token, id: jetonId } = await poserJeton(
      id,
      new Date(Date.now() + UNE_HEURE),
    );
    const { id: autreJetonId } = await poserJeton(
      id,
      new Date(Date.now() + UNE_HEURE),
    );
    await db.rateLimit.create({ data: { key: `login:${email}` } });
    const debut = Date.now();

    await expect(reinitialiser(token)).rejects.toThrow("NEXT_REDIRECT");

    expect(redirect).toHaveBeenCalledWith("/connexion?mot-de-passe=modifie");
    expect(await verifyPassword(NOUVEAU, await hashLocal(id))).toBe(true);
    expect(await verifyPassword(ANCIEN, await hashLocal(id))).toBe(false);

    const jeton = await db.verificationToken.findUniqueOrThrow({
      where: { id: jetonId },
    });
    expect(jeton.usedAt).not.toBeNull();
    expect(
      await db.verificationToken.findUnique({ where: { id: autreJetonId } }),
    ).toBeNull();

    // `TIMESTAMPTZ(6)` relu par Prisma : un décalage de fuseau rendrait la
    // révocation inopérante ou immédiate pour tous (ADR-018 §8).
    const user = await db.user.findUniqueOrThrow({ where: { id } });
    const revoque = user.sessionsRevokedAt?.getTime() ?? 0;
    expect(revoque).toBeGreaterThanOrEqual(debut - 1_000);
    expect(revoque).toBeLessThanOrEqual(Date.now() + 1_000);

    const audits = await db.auditLog.findMany({ where: { actorId: id } });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      entityType: "auth_providers",
      entityId: id,
      action: "UPDATE",
      details: { reason: "password_reset" },
    });

    expect(await db.rateLimit.count({ where: { key: `login:${email}` } })).toBe(
      0,
    );
    expect(dispatchEmail).toHaveBeenCalledTimes(1);
  });

  it("ne laisse aboutir qu'une soumission sur deux simultanées du même lien", async () => {
    const { id } = await creerCompte();
    const { token } = await poserJeton(id, new Date(Date.now() + UNE_HEURE));

    const issues = await Promise.allSettled([
      reinitialiser(token),
      reinitialiser(token),
    ]);

    const abouties = issues.filter((issue) => issue.status === "rejected");
    const refusees = issues.filter(
      (issue) =>
        issue.status === "fulfilled" &&
        JSON.stringify(issue.value?.data) ===
          JSON.stringify({ outcome: "already_used" }),
    );
    expect(abouties).toHaveLength(1);
    expect(refusees).toHaveLength(1);
    expect(await db.auditLog.count({ where: { actorId: id } })).toBe(1);
  });
});
