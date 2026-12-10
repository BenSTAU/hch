// `modifierForfait` contre un vrai PostgreSQL (T-B1-07).
//
// `forfaits.test.ts` fige le CONTENU du `where` de l'écriture sur un `tx`
// simulé : un `tx` simulé rendrait vert un code sans aucun prédicat. Ce fichier
// prouve ce que seule la base dit : quand une écriture concurrente commite
// pendant que l'`updateMany` attend son verrou de ligne, PostgreSQL réévalue le
// prédicat sur la nouvelle version, n'apparie plus rien, et `count: 0` vaut
// refus (cf. flux-catalogue-forfaits).
//
// Fixtures du fichier, retirées en `afterAll`. `pnpm test:db`.
import { randomBytes } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ecrireSousVerrouConcurrent } from "@/test/verrou-ligne";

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
    `forfaits.db.test.ts refuse la base ${cible.hostname}:${cible.port} : ` +
      "seules la base de dev (localhost:5433) et la base jetable de la CI " +
      "(127.0.0.1:5435) sont permises.",
  );
}

const { db } = await import("@/lib/db/client");
const { lireForfaitAdmin, modifierForfait } = await import("./forfaits");

const PREFIXE = `fdb${randomBytes(4).toString("hex")}`;

let acteurId = "";
const forfaits: number[] = [];

beforeAll(async () => {
  const acteur = await db.user.create({
    data: {
      email: `${PREFIXE}-admin@example.test`,
      firstname: "Admin",
      lastname: "Essai",
      roles: ["ROLE_ADMIN"],
      isActive: true,
      emailVerifiedAt: new Date(),
    },
    select: { id: true },
  });
  acteurId = acteur.id;
});

afterAll(async () => {
  await db.servicePriceHistory.deleteMany({
    where: { serviceId: { in: forfaits } },
  });
  await db.auditLog.deleteMany({ where: { actorId: acteurId } });
  await db.service.deleteMany({ where: { id: { in: forfaits } } });
  if (acteurId) await db.user.deleteMany({ where: { id: acteurId } });
  await db.$disconnect();
});

async function semerForfait(): Promise<number> {
  const forfait = await db.service.create({
    data: {
      // Libellé unique : l'index `UNIQUE (label) WHERE is_active` est réel ici.
      label: `Forfait ${PREFIXE} ${String(forfaits.length)}`,
      description: "Description d'origine",
      duration: 60,
      price: "50.00",
      isActive: true,
    },
    select: { id: true },
  });
  forfaits.push(forfait.id);
  return forfait.id;
}

describe("modifierForfait, contre PostgreSQL", () => {
  it("refuse l'enregistrement quand une écriture commite pendant son attente du verrou", async () => {
    const id = await semerForfait();
    const ouverte = await lireForfaitAdmin(id);
    if (!ouverte) throw new Error("fixture introuvable");

    const resultat = await ecrireSousVerrouConcurrent(
      db,
      // Le collègue écrit la même colonne, sans commettre.
      (tx) =>
        tx.service.update({
          where: { id },
          data: { description: "Écrite par le collègue" },
        }),
      // L'administrateur enregistre la fiche ouverte avant, jeton juste.
      () =>
        modifierForfait(
          {
            id,
            version: ouverte.version,
            label: ouverte.label,
            description: "Écrite par l'administrateur",
            duration: ouverte.duration,
            price: "55.00",
            isActive: ouverte.isActive,
          },
          acteurId,
        ),
    );

    expect(resultat).toEqual({ ok: false, reason: "perime" });

    // Aucun écrasement : la valeur du collègue reste, et rien de l'acte refusé
    // n'est écrit, ni le prix, ni son historique, ni l'audit.
    const apres = await db.service.findUniqueOrThrow({ where: { id } });
    expect(apres.description).toBe("Écrite par le collègue");
    expect(apres.price.toFixed(2)).toBe("50.00");
    expect(
      await db.servicePriceHistory.count({ where: { serviceId: id } }),
    ).toBe(0);
    expect(
      await db.auditLog.count({
        where: { entityType: "services", entityId: String(id) },
      }),
    ).toBe(0);
  });

  it("enregistre quand rien n'a bougé : le refus vient bien de l'écriture concurrente", async () => {
    // Témoin : sans concurrent, la même saisie passe. Sans lui, le test
    // ci-dessus resterait vert sur un code qui refuserait tout.
    const id = await semerForfait();
    const ouverte = await lireForfaitAdmin(id);
    if (!ouverte) throw new Error("fixture introuvable");

    const resultat = await modifierForfait(
      {
        id,
        version: ouverte.version,
        label: ouverte.label,
        description: "Écrite par l'administrateur",
        duration: ouverte.duration,
        price: "55.00",
        isActive: ouverte.isActive,
      },
      acteurId,
    );

    expect(resultat.ok).toBe(true);
    const apres = await db.service.findUniqueOrThrow({ where: { id } });
    expect(apres.description).toBe("Écrite par l'administrateur");
  });
});
