// Filtre « Clients » contre un vrai PostgreSQL (T-B1-06).
//
// `users.test.ts` prouve la FORME de la requête sur un client simulé. Ce
// fichier prouve ce que seul le SQL réel dit : le `_count` filtré de Prisma
// compte bien les interventions du client hors annulées, et le tri par date
// d'inscription suit `created_at`.
//
// Fichier à part, et non un `describe` de `users.db.test.ts` : celui-ci
// désactive les administrateurs de la base visée dans un `beforeAll` de niveau
// fichier, sous un GO dédié. Ici rien n'est désactivé : seules des lignes
// créées par ce fichier sont écrites, puis retirées dans `afterAll` (plan
// validé de T-B1-06).
//
// `pnpm test:db` : base de dev par le tunnel en local, base jetable du job
// `e2e` en CI.
import { randomBytes } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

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
    `clients.db.test.ts refuse la base ${cible.hostname}:${cible.port} : ` +
      "seules la base de dev (localhost:5433) et la base jetable de la CI " +
      "(127.0.0.1:5435) sont permises.",
  );
}

const { db } = await import("@/lib/db/client");
const { listClientsAdmin } = await import("./users");

const PREFIXE = `clidb${randomBytes(4).toString("hex")}`;

let ancien = "";
let recent = "";
let techId = "";
let addressId = 0;
const interventions: number[] = [];

async function creerClient(suffixe: string, inscritLe: Date): Promise<string> {
  const compte = await db.user.create({
    data: {
      email: `${PREFIXE}-${suffixe}@example.test`,
      firstname: "Client",
      lastname: `Essai ${suffixe}`,
      roles: ["ROLE_CLIENT"],
      isActive: true,
      emailVerifiedAt: inscritLe,
      createdAt: inscritLe,
    },
    select: { id: true },
  });
  return compte.id;
}

beforeAll(async () => {
  ancien = await creerClient("a", new Date("2024-01-10T10:00:00.000Z"));
  recent = await creerClient("b", new Date("2025-06-20T10:00:00.000Z"));

  // Le technicien est un compte du fichier, lui aussi : aucun oracle sur le
  // seed, et le `EXCLUDE USING gist` ne voit que ses propres rendez-vous.
  const tech = await db.user.create({
    data: {
      email: `${PREFIXE}-tech@example.test`,
      firstname: "Tech",
      lastname: "Essai",
      roles: ["ROLE_TECH"],
      isActive: true,
      emailVerifiedAt: new Date(),
    },
    select: { id: true },
  });
  techId = tech.id;

  const ville = await db.city.findFirstOrThrow();
  const adresse = await db.$queryRaw<{ id: number }[]>`
    INSERT INTO addresses (street, city_id, location, is_active)
    VALUES ('3 rue de l''Essai', ${ville.id},
            ST_SetSRID(ST_MakePoint(4.8310, 45.7620), 4326)::geography, true)
    RETURNING id
  `;
  addressId = adresse[0]!.id;

  const service = await db.service.findFirstOrThrow({
    where: { isActive: true },
  });

  // Une intervention par statut, pour le client ancien.
  const statuts = ["PLANNED", "IN_PROGRESS", "DONE", "CANCELLED"] as const;
  for (const [rang, status] of statuts.entries()) {
    const intervention = await db.intervention.create({
      data: {
        status,
        appointmentAt: new Date(Date.UTC(2097, 0, 5 + rang, 6, 0, 0)),
        priceSnapshot: service.price,
        durationSnapshot: service.duration,
        clientId: ancien,
        techId,
        addressId,
        serviceId: service.id,
      },
      select: { id: true },
    });
    interventions.push(intervention.id);
  }
});

afterAll(async () => {
  await db.intervention.deleteMany({ where: { id: { in: interventions } } });
  await db.address.deleteMany({ where: { id: addressId } });
  await db.user.deleteMany({
    where: { id: { in: [ancien, recent, techId].filter((id) => id !== "") } },
  });
  await db.$disconnect();
});

describe("listClientsAdmin, contre PostgreSQL", () => {
  it("compte les interventions du client hors annulées", async () => {
    const page = await listClientsAdmin({
      page: 1,
      recherche: PREFIXE,
      tri: "nom",
      sens: "asc",
    });

    const parId = new Map(
      page.clients.map((client) => [client.id, client.nombreInterventions]),
    );
    // PLANNED, IN_PROGRESS et DONE : trois. CANCELLED n'y entre pas.
    expect(parId.get(ancien)).toBe(3);
    expect(parId.get(recent)).toBe(0);
    // Le technicien du fichier n'est pas un client.
    expect(parId.has(techId)).toBe(false);
  });

  it("trie par date d'inscription dans les deux sens", async () => {
    const croissant = await listClientsAdmin({
      page: 1,
      recherche: PREFIXE,
      tri: "inscription",
      sens: "asc",
    });
    expect(croissant.clients.map((client) => client.id)).toEqual([
      ancien,
      recent,
    ]);

    const decroissant = await listClientsAdmin({
      page: 1,
      recherche: PREFIXE,
      tri: "inscription",
      sens: "desc",
    });
    expect(decroissant.clients.map((client) => client.id)).toEqual([
      recent,
      ancien,
    ]);
    expect(decroissant.clients[0]?.inscritLe).toEqual(
      new Date("2025-06-20T10:00:00.000Z"),
    );
  });
});
