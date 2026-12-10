import { randomBytes } from "node:crypto";

import AxeBuilder from "@axe-core/playwright";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { seConnecter } from "../support/connexion";
import { verifierTableauSansDebordement } from "../support/mesure-tableau";
import {
  declarerRefusAdmin,
  retirerComptesNonAdmin,
  semerComptesNonAdmin,
  type ComptesNonAdmin,
} from "../support/refus-admin";

/// Le filtre « Clients » et la fiche client (T-B1-06), de bout en bout. Ce que
/// les tests co-localisés ne peuvent pas éprouver :
///
///   · **la liste rendue par le serveur** : nombre d'interventions compté en
///     base, date d'inscription, tri par l'URL qui garde la recherche ;
///   · **la fiche ouverte depuis la ligne**, l'enregistrement, le message de
///     retour et la trace d'audit écrite ;
///   · **le refus concurrent** sur une ligne modifiée pendant que la fiche est
///     ouverte ;
///   · **le tableau à 375 px**, que jsdom ne sait pas mettre en page.
///
/// Les données sont celles du fichier (deux clients et un technicien à préfixe
/// aléatoire, leurs interventions), retirées à la fin. La recherche par le
/// préfixe borne la liste à eux : aucun oracle ne suppose une ligne du seed.
///
/// Serial : la fiche du client A est modifiée d'un scénario à l'autre.
test.describe.configure({ mode: "serial" });

const ADMIN_EMAIL = "admin@homecyclhome.fr";
const PREFIXE = `clie2e${randomBytes(4).toString("hex")}`;
const EMAIL_A = `${PREFIXE}-a@example.test`;
const EMAIL_B = `${PREFIXE}-b@example.test`;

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

/// Le repère d'alerte de la PAGE, pas l'annonceur de route que Next monte avec
/// `role="alert"` hors de `<main>` dans le build de production.
function alerte(page: Page) {
  return page.getByRole("main").getByRole("alert");
}

async function auditAxe(page: Page): Promise<void> {
  const resultats = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(resultats.violations).toEqual([]);
}

let db: PrismaClient;
let idA = "";
let idB = "";
let idTech = "";
let addressId = 0;
const interventions: number[] = [];
let comptesNonAdmin: ComptesNonAdmin | undefined;

test.beforeAll(async () => {
  db = new PrismaClient();

  const creer = async (donnees: {
    email: string;
    firstname: string;
    lastname: string;
    phone: string | null;
    roles: string[];
    createdAt: Date;
  }) =>
    (
      await db.user.create({
        data: {
          ...donnees,
          isActive: true,
          emailVerifiedAt: donnees.createdAt,
        },
        select: { id: true },
      })
    ).id;

  // Même nom, prénoms dans l'ordre alphabétique, inscriptions dans l'ordre
  // inverse : le tri par nom et le tri par inscription ne donnent pas le même
  // ordre, chacun se voit.
  idA = await creer({
    email: EMAIL_A,
    firstname: "Basile",
    lastname: `Essai ${PREFIXE}`,
    phone: "+33611111111",
    roles: ["ROLE_CLIENT"],
    createdAt: new Date("2024-01-10T10:00:00.000Z"),
  });
  idB = await creer({
    email: EMAIL_B,
    firstname: "Aline",
    lastname: `Essai ${PREFIXE}`,
    phone: null,
    roles: ["ROLE_CLIENT"],
    createdAt: new Date("2025-06-20T10:00:00.000Z"),
  });
  idTech = await creer({
    email: `${PREFIXE}-tech@example.test`,
    firstname: "Tech",
    lastname: `Essai ${PREFIXE}`,
    phone: null,
    roles: ["ROLE_TECH"],
    createdAt: new Date("2025-01-01T10:00:00.000Z"),
  });

  const ville = await db.city.findFirstOrThrow();
  const adresse = await db.$queryRaw<{ id: number }[]>`
    INSERT INTO addresses (street, city_id, location, is_active)
    VALUES ('5 rue de l''Essai', ${ville.id},
            ST_SetSRID(ST_MakePoint(4.8310, 45.7620), 4326)::geography, true)
    RETURNING id
  `;
  addressId = adresse[0]!.id;
  const service = await db.service.findFirstOrThrow({
    where: { isActive: true },
  });

  // Client A : une faite, une planifiée, une annulée. Deux comptent.
  for (const [rang, status] of (
    ["DONE", "PLANNED", "CANCELLED"] as const
  ).entries()) {
    const intervention = await db.intervention.create({
      data: {
        status,
        appointmentAt: new Date(Date.UTC(2096, 1, 3 + rang, 6, 0, 0)),
        priceSnapshot: service.price,
        durationSnapshot: service.duration,
        clientId: idA,
        techId: idTech,
        addressId,
        serviceId: service.id,
      },
      select: { id: true },
    });
    interventions.push(intervention.id);
  }

  comptesNonAdmin = await semerComptesNonAdmin(db, "clients-403");
});

test.afterAll(async () => {
  await retirerComptesNonAdmin(db, comptesNonAdmin);
  const ids = [idA, idB, idTech].filter((id) => id !== "");
  await db.intervention.deleteMany({ where: { id: { in: interventions } } });
  await db.address.deleteMany({ where: { id: addressId } });
  await db.auditLog.deleteMany({ where: { entityId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
});

/// Le filtre « Clients » borné aux comptes du fichier, par le formulaire `GET`.
async function filtrerClients(page: Page): Promise<void> {
  await page.goto("/admin/utilisateurs");
  await page.getByLabel("Rôle").selectOption("clients");
  await page.getByLabel("Rechercher par nom ou email").fill(PREFIXE);
  await page.getByRole("button", { name: "Filtrer" }).click();
  await expect(page).toHaveURL(/role=clients/);
}

function ligne(page: Page, email: string) {
  return page.getByRole("row").filter({ hasText: email });
}

/// Les emails des lignes, dans l'ordre affiché.
async function ordre(page: Page): Promise<string[]> {
  const lignes = page.getByRole("row").filter({ hasText: PREFIXE });
  const textes = await lignes.allInnerTexts();
  return textes.map((texte) => (texte.includes(EMAIL_A) ? "A" : "B"));
}

test("le filtre « Clients » montre téléphone, inscription et nombre d'interventions", async ({
  page,
}) => {
  await seConnecter(page, ADMIN_EMAIL, motDePasseAdmin());
  await filtrerClients(page);

  for (const entete of ["Téléphone", "Inscription", "Interventions"]) {
    await expect(
      page.getByRole("columnheader", { name: new RegExp(entete) }),
    ).toBeVisible();
  }

  const a = ligne(page, EMAIL_A);
  await expect(a).toContainText("+33611111111");
  await expect(a).toContainText("10 janvier 2024");
  // DONE et PLANNED, pas CANCELLED (plan validé, point 1).
  await expect(a.getByRole("cell").nth(4)).toHaveText("2");

  const b = ligne(page, EMAIL_B);
  await expect(b).toContainText("20 juin 2025");
  await expect(b.getByRole("cell").nth(4)).toHaveText("0");

  // Le technicien du fichier n'est pas un client.
  await expect(page.getByRole("row").filter({ hasText: "-tech@" })).toHaveCount(
    0,
  );
  await auditAxe(page);
});

test("le tri par nom ou par inscription passe par l'URL et garde la recherche", async ({
  page,
}) => {
  await seConnecter(page, ADMIN_EMAIL, motDePasseAdmin());
  await filtrerClients(page);

  // Par défaut, par nom : Aline (B) avant Basile (A).
  expect(await ordre(page)).toEqual(["B", "A"]);

  const inscription = page.getByRole("columnheader", { name: /Inscription/ });
  await inscription.getByRole("link").click();
  await expect(inscription).toHaveAttribute("aria-sort", "ascending");
  await expect(page).toHaveURL(new RegExp(`q=${PREFIXE}`));
  expect(await ordre(page)).toEqual(["A", "B"]);

  await inscription.getByRole("link").click();
  await expect(inscription).toHaveAttribute("aria-sort", "descending");
  expect(await ordre(page)).toEqual(["B", "A"]);

  // Une nouvelle recherche garde le tri : il voyage en champs cachés.
  await page.getByRole("button", { name: "Filtrer" }).click();
  await expect(inscription).toHaveAttribute("aria-sort", "descending");
  expect(await ordre(page)).toEqual(["B", "A"]);
});

test("la fiche client modifie le téléphone, sans email ni rôles, et l'audit le trace", async ({
  page,
}) => {
  await seConnecter(page, ADMIN_EMAIL, motDePasseAdmin());
  await filtrerClients(page);

  await ligne(page, EMAIL_A).getByRole("link").click();
  await expect(page).toHaveURL(
    new RegExp(`/admin/utilisateurs/${idA}/client$`),
  );

  const email = page.getByLabel("Email");
  await expect(email).toHaveValue(EMAIL_A);
  await expect(email).toHaveAttribute("readonly", "");
  await expect(
    page.getByText("Seul le client peut changer son email."),
  ).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Rôles et accès du compte" }),
  ).toHaveAttribute("href", `/admin/utilisateurs/${idA}`);
  await auditAxe(page);

  await page.getByLabel("Téléphone (facultatif)").fill("06 22 33 44 55");
  await page.getByRole("button", { name: "Enregistrer" }).click();

  await expect(page).toHaveURL(/role=clients/);
  await expect(page.getByRole("status")).toHaveText(
    `Fiche de Basile Essai ${PREFIXE} modifiée`,
  );

  const compte = await db.user.findUniqueOrThrow({
    where: { id: idA },
    select: { phone: true, roles: true, email: true },
  });
  expect(compte).toEqual({
    phone: "+33622334455",
    roles: ["ROLE_CLIENT"],
    email: EMAIL_A,
  });

  const trace = await db.auditLog.findFirstOrThrow({
    where: { entityType: "users", entityId: idA, action: "UPDATE" },
    select: { details: true },
  });
  expect(trace.details).toEqual({
    phone: { before: "+33611111111", after: "+33622334455" },
  });
});

test("rien de changé : « Aucune modification », et rien n'est écrit", async ({
  page,
}) => {
  await seConnecter(page, ADMIN_EMAIL, motDePasseAdmin());
  await page.goto(`/admin/utilisateurs/${idB}/client`);
  await page.getByRole("button", { name: "Enregistrer" }).click();

  await expect(page.getByRole("status")).toHaveText("Aucune modification");
  expect(
    await db.auditLog.count({ where: { entityId: idB, action: "UPDATE" } }),
  ).toBe(0);
});

test("un téléphone invalide reçoit le message de l'inscription", async ({
  page,
}) => {
  await seConnecter(page, ADMIN_EMAIL, motDePasseAdmin());
  await page.goto(`/admin/utilisateurs/${idB}/client`);
  await page.getByLabel("Téléphone (facultatif)").fill("12");
  await page.getByRole("button", { name: "Enregistrer" }).click();

  await expect(
    page.getByText("Téléphone invalide (exemple : 06 12 34 56 78)"),
  ).toBeVisible();
  const compte = await db.user.findUniqueOrThrow({
    where: { id: idB },
    select: { phone: true },
  });
  expect(compte.phone).toBeNull();
});

test("une fiche modifiée entre-temps est refusée, rien n'est écrit", async ({
  page,
}) => {
  await seConnecter(page, ADMIN_EMAIL, motDePasseAdmin());
  await page.goto(`/admin/utilisateurs/${idB}/client`);

  // Un autre acte modifie la ligne pendant que la fiche est ouverte.
  await db.user.update({ where: { id: idB }, data: { firstname: "Alina" } });

  await page.getByLabel("Nom", { exact: true }).fill("Autrement");
  await page.getByRole("button", { name: "Enregistrer" }).click();

  await expect(alerte(page)).toHaveText(
    "Ce compte a été modifié entre-temps, rechargez la fiche",
  );
  const compte = await db.user.findUniqueOrThrow({
    where: { id: idB },
    select: { firstname: true, lastname: true },
  });
  expect(compte).toEqual({
    firstname: "Alina",
    lastname: `Essai ${PREFIXE}`,
  });
});

test("un compte qui n'est pas client n'a pas de fiche client", async ({
  page,
}) => {
  await seConnecter(page, ADMIN_EMAIL, motDePasseAdmin());

  // Le témoin d'abord : la route existe pour un client. Sans lui, un 404 dû à
  // l'absence de la route passerait pour le refus.
  const temoin = await page.goto(`/admin/utilisateurs/${idB}/client`);
  expect(temoin?.status()).toBe(200);

  const reponse = await page.goto(`/admin/utilisateurs/${idTech}/client`);
  expect(reponse?.status()).toBe(404);
});

test("le tableau des clients ne déborde pas de sa largeur à 375 px", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await seConnecter(page, ADMIN_EMAIL, motDePasseAdmin());
  await filtrerClients(page);
  // C'est le tableau des CLIENTS qui est mesuré : « Inscription » est sa
  // colonne propre, visible à 375 px (« Interventions » s'y replie).
  await expect(
    page.getByRole("columnheader", { name: /Inscription/ }),
  ).toBeVisible();

  await verifierTableauSansDebordement(page);
});

/// La fiche client (T-B1-06), refusée à qui n'est pas administrateur. La cible
/// est le client A du fichier : sans garde, la page rendrait sa fiche, et son
/// email fuirait.
declarerRefusAdmin(
  () => comptesNonAdmin,
  [
    {
      libelle: "/admin/utilisateurs/[id]/client",
      chemin: () => `/admin/utilisateurs/${idA}/client`,
      absents: () => [EMAIL_A],
    },
  ],
);
