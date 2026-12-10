// `consumeRateLimit` contre un vrai PostgreSQL (T-B1-04, DoD 8). Le SQL de la
// fenêtre glissante, la purge et l'insertion n'avaient jamais tourné que contre
// un Prisma mocké, et la course entre lecture et écriture ne se prouve que
// sur une base réelle.
//
// `pnpm test:db` : base de dev par le tunnel en local, base jetable du job
// `e2e` en CI. Les clés portent un préfixe unique et sont effacées à la fin.
import { randomUUID } from "node:crypto";

import { PrismaClient } from "@prisma/client";
import { afterAll, describe, expect, it } from "vitest";

import { db } from "@/lib/db/client";
import { isPrismaError } from "@/lib/db/prisma-error";

import { consumeLockout, consumeRateLimit } from "./rate-limit";

if (!process.env["DATABASE_URL"]) {
  // Un test de base sauté en silence vaut moins que pas de test.
  throw new Error("DATABASE_URL absente : `pnpm test:db` exige une base.");
}

const PREFIXE = `test-db:${randomUUID()}`;
const UNE_HEURE = 60 * 60 * 1000;

function cle(nom: string): string {
  return `${PREFIXE}:${nom}`;
}

async function lignes(key: string): Promise<number> {
  return db.rateLimit.count({ where: { key } });
}

/// Contrat de production d'une rafale sur une même clé : exactement autant
/// d'appels autorisés que le plafond, les autres refusés ou rejetés en P2028
/// (connexion non obtenue dans le délai de Prisma). Les Server Actions
/// traitent ce rejet comme un refus ; seul le Route Handler de dépôt de
/// photos le laisse remonter en 500. Combien de rejets, cela dépend du pool
/// et de la latence, pas du code : seule leur nature est assertée.
function verifierContratDeRafale(
  issues: PromiseSettledResult<Awaited<ReturnType<typeof consumeRateLimit>>>[],
  plafond = 3,
): void {
  const autorises = issues.filter(
    (i) => i.status === "fulfilled" && i.value.allowed,
  );
  expect(autorises).toHaveLength(plafond);
  for (const issue of issues) {
    if (issue.status === "rejected") {
      expect(isPrismaError(issue.reason, "P2028")).toBe(true);
    }
  }
}

afterAll(async () => {
  await db.rateLimit.deleteMany({ where: { key: { startsWith: PREFIXE } } });
  await db.$disconnect();
});

describe("consumeRateLimit contre PostgreSQL", () => {
  it("autorise jusqu'au plafond, inscrit une ligne par tentative autorisée, refuse ensuite", async () => {
    const key = cle("sequentiel");
    const verdicts = [];
    for (let i = 0; i < 4; i += 1) {
      verdicts.push(await consumeRateLimit(key, 3, UNE_HEURE));
    }

    expect(verdicts.map((v) => v.allowed)).toEqual([true, true, true, false]);
    const refus = verdicts[3];
    if (refus?.allowed !== false) throw new Error("quatrième non refusée");
    // Le délai part de la plus ancienne tentative : presque une heure.
    expect(refus.retryAfterMs).toBeGreaterThan(UNE_HEURE - 60_000);
    expect(refus.retryAfterMs).toBeLessThanOrEqual(UNE_HEURE);
    // Rien n'est inscrit sur un refus.
    expect(await lignes(key)).toBe(3);
  });

  it("ne compte pas une tentative sortie de la fenêtre, et purge au-delà de 24 h", async () => {
    const key = cle("fenetre");
    const maintenant = new Date();
    await db.rateLimit.createMany({
      data: [
        // Hors fenêtre d'une heure, mais dans les 24 h : conservée, ignorée.
        { key, attemptedAt: new Date(maintenant.getTime() - 2 * UNE_HEURE) },
        { key, attemptedAt: new Date(maintenant.getTime() - 2 * UNE_HEURE) },
        // Au-delà de 24 h : purgée à la lecture.
        { key, attemptedAt: new Date(maintenant.getTime() - 25 * UNE_HEURE) },
      ],
    });

    const verdict = await consumeRateLimit(key, 2, UNE_HEURE, {
      now: maintenant,
    });

    expect(verdict.allowed).toBe(true);
    expect(await lignes(key)).toBe(3);
    expect(
      await db.rateLimit.count({
        where: {
          key,
          attemptedAt: { lt: new Date(maintenant.getTime() - 24 * UNE_HEURE) },
        },
      }),
    ).toBe(0);
  });

  it("tient le plafond sous vingt appels simultanés sur la même clé", async () => {
    // La course du point ouvert : sans verrou, plusieurs appels lisent tous
    // un compteur sous le plafond, puis inscrivent tous leur tentative.
    const key = cle("rafale");
    const issues = await Promise.allSettled(
      Array.from({ length: 20 }, () => consumeRateLimit(key, 3, UNE_HEURE)),
    );

    verifierContratDeRafale(issues);
    expect(await lignes(key)).toBe(3);
  });

  it("tient le plafond quand la rafale dépasse le délai d'ouverture des transactions", async () => {
    // Le cas que le tunnel produisait au hasard de sa latence, rendu
    // déterministe : une autre connexion tient la clé 2,5 s, au-delà des 2 s
    // que Prisma accorde pour obtenir une connexion du pool.
    const key = cle("rafale-tenue");
    const autre = new PrismaClient();
    let verrouPose: () => void = () => {};
    const pose = new Promise<void>((resolve) => {
      verrouPose = resolve;
    });
    const transactionTierce = autre.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
        verrouPose();
        await new Promise((r) => setTimeout(r, 2_500));
      },
      { timeout: 20_000 },
    );

    await pose;
    const issues = await Promise.allSettled(
      Array.from({ length: 20 }, () => consumeRateLimit(key, 3, UNE_HEURE)),
    );
    await transactionTierce;
    await autre.$disconnect();

    verifierContratDeRafale(issues);
    expect(await lignes(key)).toBe(3);
  }, 30_000);

  it("ne fait pas attendre une AUTRE clé (le verrou est porté par la clé)", async () => {
    // Miroir du test suivant, et le seul qui distingue un verrou PAR CLÉ d'un
    // verrou global : `pg_advisory_xact_lock(0)` passerait les trois autres
    // tests du fichier, et sérialiserait toutes les inscriptions du site
    // derrière un compteur. L'intention d'ADR-018 et du plan de T-B1-04 est
    // « les seules requêtes de la même clé ».
    const tenue = cle("verrou-autre-cle");
    const libre = cle("cle-independante");
    const autre = new PrismaClient();
    let relacher: () => void = () => {};
    const tenu = new Promise<void>((resolve) => {
      relacher = resolve;
    });
    let verrouPose: () => void = () => {};
    const pose = new Promise<void>((resolve) => {
      verrouPose = resolve;
    });

    const transactionTierce = autre.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${tenue}, 0))`;
        verrouPose();
        await tenu;
      },
      { timeout: 20_000 },
    );

    await pose;
    const debut = Date.now();
    await expect(consumeRateLimit(libre, 3, UNE_HEURE)).resolves.toEqual({
      allowed: true,
    });
    // Généreux pour le tunnel SSH. Le test suivant prouve l'inverse sur la
    // clé tenue : toujours en attente au bout d'une seconde.
    expect(Date.now() - debut).toBeLessThan(3_000);

    relacher();
    await transactionTierce;
    await autre.$disconnect();
  }, 30_000);

  it("attend qu'une autre transaction relâche la clé avant de compter", async () => {
    // Preuve du mécanisme, pas seulement de l'effet : une autre connexion tient
    // le verrou consultatif de la clé, l'appel doit attendre son commit.
    const key = cle("verrou");
    const autre = new PrismaClient();
    let relacher: () => void = () => {};
    const tenu = new Promise<void>((resolve) => {
      relacher = resolve;
    });
    let verrouPose: () => void = () => {};
    const pose = new Promise<void>((resolve) => {
      verrouPose = resolve;
    });

    const transactionTierce = autre.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
        verrouPose();
        await tenu;
      },
      { timeout: 20_000 },
    );

    await pose;
    let termine = false;
    const appel = consumeRateLimit(key, 3, UNE_HEURE).then((v) => {
      termine = true;
      return v;
    });

    await new Promise((r) => setTimeout(r, 1_000));
    expect(termine).toBe(false);

    relacher();
    await transactionTierce;
    await expect(appel).resolves.toEqual({ allowed: true });
    await autre.$disconnect();
  }, 30_000);
});

describe("consumeLockout contre PostgreSQL", () => {
  const DIX_MINUTES = 10 * 60 * 1000;

  it("ne réserve pas plus que le plafond sous vingt tentatives simultanées", async () => {
    // La course de la connexion (T-B1-08) : lire le compteur, vérifier le mot
    // de passe, PUIS inscrire l'échec laissait toute une rafale passer sous
    // le plafond. La réservation sous verrou la borne à cinq.
    const key = cle("verrou-ferme");
    const issues = await Promise.allSettled(
      Array.from({ length: 20 }, () => consumeLockout(key, 5, DIX_MINUTES)),
    );

    verifierContratDeRafale(issues, 5);
    expect(await lignes(key)).toBe(5);
  });

  it("refuse la sixième tentative et date le verrou sur la cinquième", async () => {
    const key = cle("verrou-sequentiel");
    const verdicts = [];
    for (let i = 0; i < 6; i += 1) {
      verdicts.push(await consumeLockout(key, 5, DIX_MINUTES));
    }

    expect(verdicts.map((v) => v.allowed)).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
    ]);
    const refus = verdicts[5];
    if (refus?.allowed !== false) throw new Error("sixième non refusée");
    expect(refus.retryAfterMs).toBeGreaterThan(DIX_MINUTES - 60_000);
    expect(refus.retryAfterMs).toBeLessThanOrEqual(DIX_MINUTES);
    expect(await lignes(key)).toBe(5);
  });
});
