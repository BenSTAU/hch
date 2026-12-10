// `modifierProduit` contre un vrai PostgreSQL (T-B1-07).
//
// Même preuve que `forfaits.db.test.ts`, sur le cas que les produits ajoutent
// au patron : le stock entre dans le jeton ET dans le `where` (règle 3 du
// patron). Une vente qui décrémente le stock pendant que l'`updateMany` de
// l'administrateur attend son verrou de ligne doit faire refuser la fiche,
// même si l'administrateur n'a pas touché au stock : il enregistrait une fiche
// dont le stock affiché n'est plus le vrai.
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
    `produits.db.test.ts refuse la base ${cible.hostname}:${cible.port} : ` +
      "seules la base de dev (localhost:5433) et la base jetable de la CI " +
      "(127.0.0.1:5435) sont permises.",
  );
}

const { db } = await import("@/lib/db/client");
const { lireProduitAdmin, modifierProduit } = await import("./produits");

const PREFIXE = `pdb${randomBytes(4).toString("hex")}`;

let acteurId = "";
const produits: number[] = [];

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
  await db.auditLog.deleteMany({ where: { actorId: acteurId } });
  await db.product.deleteMany({ where: { id: { in: produits } } });
  if (acteurId) await db.user.deleteMany({ where: { id: acteurId } });
  await db.$disconnect();
});

async function semerProduit(): Promise<number> {
  const produit = await db.product.create({
    data: {
      label: `Produit ${PREFIXE} ${String(produits.length)}`,
      price: "14.50",
      stock: 5,
    },
    select: { id: true },
  });
  produits.push(produit.id);
  return produit.id;
}

describe("modifierProduit, contre PostgreSQL", () => {
  it("refuse la fiche quand une vente commite pendant son attente du verrou", async () => {
    const id = await semerProduit();
    const ouverte = await lireProduitAdmin(id);
    if (!ouverte) throw new Error("fixture introuvable");

    const resultat = await ecrireSousVerrouConcurrent(
      db,
      // L'écriture d'une vente (`vendreProduits`), sans commettre.
      (tx) =>
        tx.$executeRaw`UPDATE products SET stock = stock - 1 WHERE id = ${id}`,
      // L'administrateur change le prix ; le stock qu'il renvoie est celui
      // qu'il voyait, 5.
      () =>
        modifierProduit(
          {
            id,
            version: ouverte.version,
            label: ouverte.label,
            description: ouverte.description,
            price: "16.00",
            stock: ouverte.stock,
            categoryId: ouverte.categoryId,
            isActive: ouverte.isActive,
          },
          acteurId,
        ),
    );

    expect(resultat).toEqual({ ok: false, reason: "perime" });

    // La vente reste, le prix n'a pas bougé, aucun audit de l'acte refusé.
    const apres = await db.product.findUniqueOrThrow({ where: { id } });
    expect(apres.stock).toBe(4);
    expect(apres.price.toFixed(2)).toBe("14.50");
    expect(
      await db.auditLog.count({
        where: { entityType: "products", entityId: String(id) },
      }),
    ).toBe(0);
  });

  it("enregistre quand rien n'a bougé : le refus vient bien de la vente", async () => {
    const id = await semerProduit();
    const ouverte = await lireProduitAdmin(id);
    if (!ouverte) throw new Error("fixture introuvable");

    const resultat = await modifierProduit(
      {
        id,
        version: ouverte.version,
        label: ouverte.label,
        description: ouverte.description,
        price: "16.00",
        stock: ouverte.stock,
        categoryId: ouverte.categoryId,
        isActive: ouverte.isActive,
      },
      acteurId,
    );

    expect(resultat.ok).toBe(true);
    const apres = await db.product.findUniqueOrThrow({ where: { id } });
    expect(apres.price.toFixed(2)).toBe("16.00");
    expect(apres.stock).toBe(5);
  });
});
