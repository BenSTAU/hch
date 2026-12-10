import { randomBytes } from "node:crypto";

import { PrismaClient } from "@prisma/client";
import { expect, test, type Browser, type Page } from "@playwright/test";

import { creerClientActive, seConnecterClient } from "../support/compte-client";
import { seConnecter } from "../support/connexion";
import { verifierTableauSansDebordement } from "../support/mesure-tableau";
import {
  declarerRefusAdmin,
  retirerComptesNonAdmin,
  semerComptesNonAdmin,
  type ComptesNonAdmin,
} from "../support/refus-admin";

/// Le catalogue des produits en administration, écran du patron repris par
/// T-B1-03. Ce fichier éprouve ce qu'un `tx` simulé ne peut pas éprouver :
///
///   · **le stock compté face à une vraie vente** : le client achète par
///     l'écran, sous le verrou de `vendreProduits`, pendant que la fiche de
///     l'administrateur est ouverte ;
///   · **la désactivation de bout en bout** : le produit sort de l'ajout T+n,
///     la ligne déjà vendue ne bouge pas ;
///   · **le tableau à 375 px**, que jsdom ne sait pas mettre en page.
///
/// Les données sont celles du fichier (produits à libellé unique, client,
/// intervention), retirées à la fin : la base de développement est partagée
/// entre les deux postes.

const ADMIN_EMAIL = "admin@homecyclhome.fr";

function motDePasseAdmin(): string {
  const password = process.env["SEED_ADMIN_PASSWORD"];
  if (!password) {
    throw new Error(
      "SEED_ADMIN_PASSWORD absente. La renseigner dans .env.local (poste) ou " +
        "par le secret d'Environment (CI).",
    );
  }
  return password;
}

let db: PrismaClient;
let serviceId: number;
let techId: string;
let addressId: number;

const produitsCrees: number[] = [];
const interventionsCreees: number[] = [];
let comptesNonAdmin: ComptesNonAdmin | undefined;

test.beforeAll(async () => {
  db = new PrismaClient();

  const service = await db.service.findFirstOrThrow({
    where: { isActive: true },
  });
  serviceId = service.id;

  const tech = await db.user.findFirstOrThrow({
    where: { roles: { has: "ROLE_TECH" } },
  });
  techId = tech.id;

  const ville = await db.city.findFirstOrThrow();
  const adresse = await db.$queryRaw<{ id: number }[]>`
    INSERT INTO addresses (street, city_id, location, is_active)
    VALUES ('8 quai Saint-Antoine', ${ville.id},
            ST_SetSRID(ST_MakePoint(4.8310, 45.7620), 4326)::geography, true)
    RETURNING id
  `;
  addressId = adresse[0]!.id;

  comptesNonAdmin = await semerComptesNonAdmin(db, "produits-403");
});

test.afterAll(async () => {
  await retirerComptesNonAdmin(db, comptesNonAdmin);
  await db.interventionProduct.deleteMany({
    where: { interventionId: { in: interventionsCreees } },
  });
  await db.intervention.deleteMany({
    where: { id: { in: interventionsCreees } },
  });
  await db.address.deleteMany({ where: { id: addressId } });
  await db.product.deleteMany({ where: { id: { in: produitsCrees } } });
  await db.$disconnect();
});

async function semerProduit(stock: number): Promise<{
  id: number;
  label: string;
}> {
  const produit = await db.product.create({
    data: {
      label: `Sonnette E2E ${randomBytes(4).toString("hex")}`,
      price: "14.50",
      stock,
    },
    select: { id: true, label: true },
  });
  produitsCrees.push(produit.id);
  return produit;
}

/// Une intervention `PLANNED` posée en base, comme dans
/// `mes-interventions.spec.ts` : le tunnel est couvert par `gp-02`.
let decalage = 0;
async function semerIntervention(clientId: string): Promise<number> {
  decalage += 1;
  const quand = new Date();
  quand.setUTCDate(quand.getUTCDate() + 40 + decalage);
  quand.setUTCHours(9, 0, 0, 0);

  const service = await db.service.findUniqueOrThrow({
    where: { id: serviceId },
  });
  const intervention = await db.intervention.create({
    data: {
      status: "PLANNED",
      appointmentAt: quand,
      priceSnapshot: service.price,
      durationSnapshot: service.duration,
      clientId,
      techId,
      addressId,
      serviceId,
    },
    select: { id: true },
  });
  interventionsCreees.push(intervention.id);
  return intervention.id;
}

/// Un client connecté dans son propre contexte, avec une intervention à venir.
async function clientAvecIntervention(
  browser: Browser,
  prefixe: string,
): Promise<{ page: Page; interventionId: number }> {
  const contexte = await browser.newContext();
  const page = await contexte.newPage();
  const client = await creerClientActive(page, db, prefixe);
  const interventionId = await semerIntervention(client.userId);
  await seConnecterClient(page, client.email);
  return { page, interventionId };
}

async function stockEnBase(id: number): Promise<number> {
  const produit = await db.product.findUniqueOrThrow({
    where: { id },
    select: { stock: true },
  });
  return produit.stock;
}

test("la saisie du stock est refusée quand une vente est passée depuis l'ouverture", async ({
  page,
  browser,
}) => {
  const produit = await semerProduit(5);

  // 1. L'administrateur ouvre la fiche : stock 5, jeton de cette version.
  await seConnecter(page, ADMIN_EMAIL, motDePasseAdmin());
  await page.goto(`/admin/produits/${String(produit.id)}`);
  await expect(page.getByLabel("Stock", { exact: true })).toHaveValue("5");

  // 2. Un client achète une unité par l'écran : une vraie vente, sous verrou.
  const client = await clientAvecIntervention(browser, "stock-compte");
  await client.page.getByRole("button", { name: /Ajouter un produit/ }).click();
  await client.page
    .getByRole("button", { name: `Ajouter ${produit.label}` })
    .click();
  await expect(async () => {
    expect(await stockEnBase(produit.id)).toBe(4);
  }).toPass();

  // 3. L'administrateur enregistre le stock qu'il a compté : refusé, rien
  //    n'est écrit.
  await page.getByLabel("Stock", { exact: true }).fill("9");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "Ce produit a changé entre-temps, rechargez la fiche",
  );
  expect(await stockEnBase(produit.id)).toBe(4);

  // 4. Rechargée, la fiche montre la vente et s'enregistre.
  await page.reload();
  await expect(page.getByLabel("Stock", { exact: true })).toHaveValue("4");
  await page.getByLabel("Stock", { exact: true }).fill("9");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page).toHaveURL(/\/admin\/produits\?modifie=/);
  await expect(page.getByRole("status")).toHaveText(
    `Produit ${produit.label} modifié`,
  );
  expect(await stockEnBase(produit.id)).toBe(9);
});

test("un produit désactivé n'est plus proposé, la ligne vendue ne change pas", async ({
  page,
  browser,
}) => {
  const produit = await semerProduit(5);

  const client = await clientAvecIntervention(browser, "desactivation");
  await client.page.getByRole("button", { name: /Ajouter un produit/ }).click();
  await client.page
    .getByRole("button", { name: `Ajouter ${produit.label}` })
    .click();
  await expect(client.page.getByText(`${produit.label} x 1`)).toBeVisible();
  const vendue = await db.interventionProduct.findUniqueOrThrow({
    where: {
      interventionId_productId: {
        interventionId: client.interventionId,
        productId: produit.id,
      },
    },
  });

  await seConnecter(page, ADMIN_EMAIL, motDePasseAdmin());
  await page.goto(`/admin/produits/${String(produit.id)}`);
  await page.getByLabel("Proposé à la vente").uncheck();
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page).toHaveURL(/\/admin\/produits\?modifie=/);

  // L'ajout T+n ne le propose plus ; la ligne déjà vendue reste affichée.
  await client.page.reload();
  await client.page.getByRole("button", { name: /Ajouter un produit/ }).click();
  await expect(
    client.page.getByRole("button", { name: `Ajouter ${produit.label}` }),
  ).toHaveCount(0);
  await expect(client.page.getByText(`${produit.label} x 1`)).toBeVisible();

  const apres = await db.interventionProduct.findUniqueOrThrow({
    where: {
      interventionId_productId: {
        interventionId: client.interventionId,
        productId: produit.id,
      },
    },
  });
  expect(apres.quantity).toBe(vendue.quantity);
  expect(apres.unitPriceSnapshot.toFixed(2)).toBe(
    vendue.unitPriceSnapshot.toFixed(2),
  );
});

test("le tableau des produits ne déborde pas de sa largeur à 375 px", async ({
  page,
}) => {
  // Cinq colonnes là où les forfaits en ont quatre : la propriété du patron se
  // vérifie sur cet écran-ci, pas par héritage.
  await semerProduit(3);
  await page.setViewportSize({ width: 375, height: 812 });
  await seConnecter(page, ADMIN_EMAIL, motDePasseAdmin());
  await page.goto("/admin/produits");

  await verifierTableauSansDebordement(page);
});

/// Les trois pages des produits, refusées à qui n'est pas administrateur. La
/// fiche vise un produit du fichier, qui existe : sans garde, la page rendrait
/// sa fiche (200), là où un identifiant inventé répondrait 404 et masquerait
/// l'absence de garde.
let produitRefuse: { id: number; label: string } | undefined;
test.describe("le 403 sur les pages des produits", () => {
  test.beforeAll(async () => {
    produitRefuse = await semerProduit(2);
  });

  declarerRefusAdmin(
    () => comptesNonAdmin,
    [
      { libelle: "/admin/produits", chemin: () => "/admin/produits" },
      {
        libelle: "/admin/produits/nouveau",
        chemin: () => "/admin/produits/nouveau",
      },
      {
        libelle: "/admin/produits/[id]",
        chemin: () => `/admin/produits/${String(produitRefuse?.id)}`,
        absents: () => (produitRefuse ? [produitRefuse.label] : []),
      },
    ],
  );
});
