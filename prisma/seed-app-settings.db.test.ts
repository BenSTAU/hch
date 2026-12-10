// Passe `app_settings` du seed contre un vrai PostgreSQL (correctif R-02 de
// la recette du bloc 1).
//
// Le seed tourne à chaque déploiement, production comprise. Ce fichier prouve
// ce que seule la base dit : `updated_at` ne bouge que si la valeur bouge, et
// une valeur posée par un administrateur n'est jamais écrasée.
//
// Clés de fixture propres au fichier, posées en SQL avec une date ancienne,
// retirées après chaque test. Aucune clé réelle n'est lue ni écrite.
//
// `pnpm test:db` : base de dev par le tunnel en local, base jetable du job
// `e2e` en CI.
import { randomBytes } from "node:crypto";

import { PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { type ParametreSeed, seedAppSettings } from "./seed-app-settings";

// ── Garde de base, AVANT toute connexion ─────────────────────────────────
// Même garde que `users.db.test.ts` : la base de dev (tunnel `localhost:5433`)
// ou la base jetable de la CI (`127.0.0.1:5435`), jamais staging ni production.
const BASES_AUTORISEES = new Set(["5433", "5435"]);
const HOTES_LOCAUX = new Set(["localhost", "127.0.0.1"]);

const url = process.env["DATABASE_URL"];
if (!url) {
  throw new Error("DATABASE_URL absente : `pnpm test:db` exige une base.");
}
const cible = new URL(url);
if (!HOTES_LOCAUX.has(cible.hostname) || !BASES_AUTORISEES.has(cible.port)) {
  throw new Error(
    `seed-app-settings.db.test.ts refuse la base ${cible.hostname}:${cible.port} : ` +
      "seules la base de dev (localhost:5433) et la base jetable de la CI " +
      "(127.0.0.1:5435) sont permises.",
  );
}

const db = new PrismaClient();

const PREFIXE = `test.r02.${randomBytes(4).toString("hex")}`;

/// Date de la dernière modification « réelle » des fixtures : tout passage du
/// seed qui la déplace a réécrit la ligne.
const DATE_ANCIENNE = new Date("2026-01-01T00:00:00Z");

let administrateurId = "";

async function poser(
  suffixe: string,
  valeur: string | null,
  modifiePar: string | null = null,
): Promise<string> {
  const cle = `${PREFIXE}.${suffixe}`;
  await db.$executeRaw`
    INSERT INTO app_settings (key, value, value_type, description, updated_at, updated_by)
    VALUES (${cle}, ${valeur}, 'string', 'Fixture R-02', ${DATE_ANCIENNE}, ${modifiePar}::uuid)
  `;
  return cle;
}

function parametre(cle: string, valeur: string): ParametreSeed {
  return {
    key: cle,
    value: valeur,
    valueType: "string",
    description: "Fixture R-02",
  };
}

async function lire(cle: string) {
  return db.appSetting.findUniqueOrThrow({
    where: { key: cle },
    select: { value: true, updatedAt: true },
  });
}

beforeAll(async () => {
  const compte = await db.user.create({
    data: {
      email: `${PREFIXE.replaceAll(".", "-")}@example.test`,
      firstname: "Admin",
      lastname: "Essai R-02",
      roles: ["ROLE_ADMIN"],
      isActive: true,
    },
  });
  administrateurId = compte.id;
});

afterEach(async () => {
  await db.appSetting.deleteMany({ where: { key: { startsWith: PREFIXE } } });
});

afterAll(async () => {
  await db.appSetting.deleteMany({ where: { key: { startsWith: PREFIXE } } });
  if (administrateurId) {
    await db.user.delete({ where: { id: administrateurId } });
  }
  await db.$disconnect();
});

describe("seedAppSettings, la date ne bouge que si la valeur bouge", () => {
  it("ne redate pas une clé jamais touchée dont la valeur de seed est vide", async () => {
    // Défaut R-02 : le dimanche (« fermé », valeur `""`) était réécrit à
    // l'identique à chaque déploiement, et l'écran affichait « Modifié le »
    // à l'heure du déploiement.
    const cle = await poser("vide-vide", "");

    await seedAppSettings(db, [parametre(cle, "")]);

    expect(await lire(cle)).toEqual({ value: "", updatedAt: DATE_ANCIENNE });
  });

  it("laisse NULL une clé jamais renseignée dont la valeur de seed est vide", async () => {
    // `NULL` et `""` décrivent le même état, « non renseigné » : rien à
    // combler, donc rien à dater.
    const cle = await poser("null-vide", null);

    await seedAppSettings(db, [parametre(cle, "")]);

    expect(await lire(cle)).toEqual({ value: null, updatedAt: DATE_ANCIENNE });
  });

  it("comble une clé vide jamais touchée, et la date suit la valeur", async () => {
    const cle = await poser("vide-plein", "");

    await seedAppSettings(db, [parametre(cle, "08:00-18:00")]);

    const lue = await lire(cle);
    expect(lue.value).toBe("08:00-18:00");
    expect(lue.updatedAt.getTime()).toBeGreaterThan(DATE_ANCIENNE.getTime());
  });

  it("n'écrase pas une clé vidée par un administrateur", async () => {
    const cle = await poser("videe-par-admin", "", administrateurId);

    await seedAppSettings(db, [parametre(cle, "08:00-18:00")]);

    expect(await lire(cle)).toEqual({ value: "", updatedAt: DATE_ANCIENNE });
  });
});
