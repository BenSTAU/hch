// Garde du dernier administrateur contre un vrai PostgreSQL (T-B1-05).
//
// `users.test.ts` prouve l'ORDRE (verrou, puis compte) sur un client simulé.
// Ce fichier prouve l'EFFET : deux administrateurs qui agissent en même temps
// n'en laissent jamais zéro, par l'action comme par un SQL qui la contourne
// (le trigger, second filet de PLAN S2 §5.2).
//
// ⚠️ L'invariant est GLOBAL. Pour que les deux administrateurs du test soient
// « les derniers », ce fichier DÉSACTIVE le temps du test tous les autres
// administrateurs actifs de la base visée (ceux du seed, en dev), puis les
// réactive par identifiant dans `afterAll`, qui tourne même si un test échoue.
// GO dédié de Benjamin du 2026-12-09, sous trois conditions : restauration
// garantie, commande manuelle écrite ici et dans la PR, refus de toute base
// qui n'est ni celle de dev ni celle de la CI.
//
// 🔧 RESTAURATION MANUELLE, si le processus a été tué avant `afterAll` (les
// identifiants désactivés sont aussi écrits en sortie au démarrage) :
//
//   UPDATE "users" SET "is_active" = true
//   WHERE "email" IN ('admin@homecyclhome.fr', 'admin2@homecyclhome.fr');
//
// à lancer par `psql` dans le conteneur `hch-postgres-dev` (tunnel ouvert), ou
// `pnpm exec prisma db execute --stdin` avec la même requête. `prisma db seed`
// ne suffit PAS : il ne réécrit pas un compte existant (`seed.ts:342-349`).
//
// `pnpm test:db` : base de dev par le tunnel en local, base jetable du job
// `e2e` en CI.
import { randomBytes } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// ── Garde de base, AVANT toute connexion ─────────────────────────────────
// Condition 3 du GO : ce fichier désactive des administrateurs. Il ne
// tourne que sur la base de dev (tunnel `localhost:5433`) ou sur la base
// jetable de la CI (`127.0.0.1:5435`), jamais sur staging ni production, dont
// l'hôte est un conteneur du réseau Docker du VPS.
const BASES_AUTORISEES = new Set(["5433", "5435"]);
const HOTES_LOCAUX = new Set(["localhost", "127.0.0.1"]);

const url = process.env["DATABASE_URL"];
if (!url) {
  throw new Error("DATABASE_URL absente : `pnpm test:db` exige une base.");
}
const cible = new URL(url);
if (!HOTES_LOCAUX.has(cible.hostname) || !BASES_AUTORISEES.has(cible.port)) {
  throw new Error(
    `users.db.test.ts refuse la base ${cible.hostname}:${cible.port} : ` +
      "seules la base de dev (localhost:5433) et la base jetable de la CI " +
      "(127.0.0.1:5435) sont permises, ce fichier y désactive des administrateurs.",
  );
}

const { db } = await import("@/lib/db/client");
const {
  changerActiviteUtilisateur,
  lireUtilisateurAdmin,
  modifierUtilisateur,
} = await import("./users");

const ROLE_ADMIN = "ROLE_ADMIN";

let adminA = "";
let adminB = "";
let desactives: string[] = [];

async function creerAdmin(): Promise<string> {
  const user = await db.user.create({
    data: {
      email: `admin-db-${randomBytes(6).toString("hex")}@example.test`,
      firstname: "Admin",
      lastname: "De Test",
      roles: [ROLE_ADMIN],
      isActive: true,
      emailVerifiedAt: new Date(),
    },
    select: { id: true },
  });
  return user.id;
}

async function version(id: string): Promise<string> {
  const fiche = await lireUtilisateurAdmin(id);
  if (!fiche) throw new Error(`compte ${id} introuvable`);
  return fiche.version;
}

async function adminsActifsDuTest(): Promise<number> {
  return db.user.count({
    where: {
      id: { in: [adminA, adminB] },
      roles: { has: ROLE_ADMIN },
      isActive: true,
      deletedAt: null,
    },
  });
}

beforeAll(async () => {
  adminA = await creerAdmin();
  adminB = await creerAdmin();

  const autres = await db.user.findMany({
    where: {
      id: { notIn: [adminA, adminB] },
      roles: { has: ROLE_ADMIN },
      isActive: true,
      deletedAt: null,
    },
    select: { id: true, email: true },
  });
  desactives = autres.map((autre) => autre.id);
  // Trace écrite AVANT la désactivation : un processus tué laisse au moins
  // la liste de ce qu'il faut rouvrir.
  console.info(
    "[users.db.test] administrateurs désactivés le temps du test :",
    autres.map((autre) => `${autre.id} <${autre.email}>`).join(", "),
  );
  await db.user.updateMany({
    where: { id: { in: desactives } },
    data: { isActive: false },
  });
});

beforeEach(async () => {
  // Chaque test repart de deux administrateurs actifs, et d'eux seuls.
  await db.user.updateMany({
    where: { id: { in: [adminA, adminB] } },
    data: { roles: [ROLE_ADMIN], isActive: true },
  });
});

afterAll(async () => {
  try {
    // Condition 1 du GO : la restauration d'abord, par identifiant.
    await db.user.updateMany({
      where: { id: { in: desactives } },
      data: { isActive: true },
    });
  } finally {
    const ids = [adminA, adminB].filter((id) => id !== "");
    await db.auditLog.deleteMany({
      where: { OR: [{ actorId: { in: ids } }, { entityId: { in: ids } }] },
    });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
});

describe("dernier administrateur, par l'action, sous concurrence", () => {
  it("de deux retraits de rôle croisés et simultanés, un seul passe", async () => {
    for (let tour = 0; tour < 5; tour += 1) {
      await db.user.updateMany({
        where: { id: { in: [adminA, adminB] } },
        data: { roles: [ROLE_ADMIN], isActive: true },
      });
      const [versionA, versionB] = await Promise.all([
        version(adminA),
        version(adminB),
      ]);

      const issues = await Promise.all([
        modifierUtilisateur(
          {
            id: adminA,
            version: versionA,
            firstname: "Admin",
            lastname: "De Test",
            phone: null,
            roles: ["ROLE_CLIENT"],
          },
          adminB,
        ),
        modifierUtilisateur(
          {
            id: adminB,
            version: versionB,
            firstname: "Admin",
            lastname: "De Test",
            phone: null,
            roles: ["ROLE_CLIENT"],
          },
          adminA,
        ),
      ]);

      expect(issues.filter((issue) => issue.ok)).toHaveLength(1);
      expect(issues).toContainEqual({ ok: false, reason: "dernier_admin" });
      expect(await adminsActifsDuTest()).toBe(1);
    }
  });

  it("de deux désactivations croisées et simultanées, une seule passe", async () => {
    for (let tour = 0; tour < 5; tour += 1) {
      await db.user.updateMany({
        where: { id: { in: [adminA, adminB] } },
        data: { roles: [ROLE_ADMIN], isActive: true },
      });
      const [versionA, versionB] = await Promise.all([
        version(adminA),
        version(adminB),
      ]);

      const issues = await Promise.all([
        changerActiviteUtilisateur(
          { id: adminA, version: versionA, actif: false },
          adminB,
          new Date(),
        ),
        changerActiviteUtilisateur(
          { id: adminB, version: versionB, actif: false },
          adminA,
          new Date(),
        ),
      ]);

      expect(issues.filter((issue) => issue.ok)).toHaveLength(1);
      expect(await adminsActifsDuTest()).toBe(1);
    }
  });

  it("une désactivation et un retrait de rôle simultanés n'en laissent pas zéro", async () => {
    const [versionA, versionB] = await Promise.all([
      version(adminA),
      version(adminB),
    ]);

    const issues = await Promise.all([
      changerActiviteUtilisateur(
        { id: adminA, version: versionA, actif: false },
        adminB,
        new Date(),
      ),
      modifierUtilisateur(
        {
          id: adminB,
          version: versionB,
          firstname: "Admin",
          lastname: "De Test",
          phone: null,
          roles: ["ROLE_TECH"],
        },
        adminA,
      ),
    ]);

    expect(issues.filter((issue) => issue.ok)).toHaveLength(1);
    expect(await adminsActifsDuTest()).toBe(1);
  });
});

describe("trigger `prevent_last_admin_removal`, second filet", () => {
  it("refuse un UPDATE SQL qui désactive le dernier administrateur", async () => {
    await db.user.update({
      where: { id: adminB },
      data: { roles: ["ROLE_CLIENT"] },
    });

    await expect(
      db.$executeRaw`UPDATE "users" SET "is_active" = false WHERE "id" = ${adminA}::uuid`,
    ).rejects.toThrow(/last administrator/);
    expect(await adminsActifsDuTest()).toBe(1);
  });

  it("refuse un UPDATE SQL qui retire le rôle au dernier administrateur", async () => {
    await db.user.update({ where: { id: adminB }, data: { isActive: false } });

    await expect(
      db.$executeRaw`UPDATE "users" SET "roles" = ARRAY['ROLE_CLIENT']::varchar[] WHERE "id" = ${adminA}::uuid`,
    ).rejects.toThrow(/last administrator/);
  });

  it("refuse un DELETE du dernier administrateur", async () => {
    await db.user.update({ where: { id: adminB }, data: { isActive: false } });

    await expect(
      db.$executeRaw`DELETE FROM "users" WHERE "id" = ${adminA}::uuid`,
    ).rejects.toThrow(/last administrator/);
  });

  it("laisse passer quand un autre administrateur actif reste", async () => {
    await db.$executeRaw`UPDATE "users" SET "is_active" = false WHERE "id" = ${adminA}::uuid`;
    expect(await adminsActifsDuTest()).toBe(1);
  });

  it("laisse passer toute modification qui garde l'administrateur actif", async () => {
    await db.user.update({ where: { id: adminB }, data: { isActive: false } });
    await db.$executeRaw`UPDATE "users" SET "firstname" = 'Renommé' WHERE "id" = ${adminA}::uuid`;
    expect(await adminsActifsDuTest()).toBe(1);
  });

  it("tient sans l'action : deux transactions SQL croisées n'en laissent pas zéro", async () => {
    // Le cœur de l'écart à PLAN S2 §5.2 : son trigger compte SANS verrou. En
    // READ COMMITTED, la seconde transaction compterait la première comme
    // encore active (non commitée) et passerait. La première tient sa
    // transaction ouverte 400 ms pour ouvrir la fenêtre.
    const premiere = db.$transaction(async (tx) => {
      await tx.$executeRaw`UPDATE "users" SET "is_active" = false WHERE "id" = ${adminA}::uuid`;
      await tx.$executeRaw`SELECT pg_sleep(0.4)`;
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const seconde = db.$transaction(async (tx) => {
      await tx.$executeRaw`UPDATE "users" SET "is_active" = false WHERE "id" = ${adminB}::uuid`;
    });

    const issues = await Promise.allSettled([premiere, seconde]);

    expect(issues.filter((issue) => issue.status === "fulfilled")).toHaveLength(
      1,
    );
    expect(await adminsActifsDuTest()).toBe(1);
  });
});
