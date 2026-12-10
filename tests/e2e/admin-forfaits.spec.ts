import { randomBytes } from "node:crypto";

import AxeBuilder from "@axe-core/playwright";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Locator, type Page } from "@playwright/test";

import {
  creerCompte,
  seConnecterCompte,
  supprimerCompteSeme,
  type TechnicienSeme,
} from "../support/compte-technicien";
import { seConnecter } from "../support/connexion";
import { verifierTableauSansDebordement } from "../support/mesure-tableau";
import {
  declarerRefusAdmin,
  retirerComptesNonAdmin,
  semerComptesNonAdmin,
  type ComptesNonAdmin,
} from "../support/refus-admin";

/// Le catalogue d'administration, écran du patron CRUD livré par T-B1-01.
///
/// ⚠️ **Fichier ouvert par la PR de correction de T-B1-02, sur un seul
/// point.** Il garde le repli de la description, écart relevé à la revue du
/// 2026-11-10 : `TableCell` posait `whitespace-nowrap` sur TOUTES les cellules,
/// `white-space` est héritée, donc la description du forfait ne pouvait pas
/// passer à la ligne et sa cellule étirait le tableau en poussant les colonnes
/// voisines. Onze écrans d'administration héritaient du piège.
///
/// **Étendu par T-B1-07** : GP-06 (l'administration change ce que voit le
/// client), le second enregistrement d'une fiche sans rechargement, le 403 des
/// trois pages et le scan `@axe-core/playwright` du catalogue. Un fichier par
/// surface d'administration : ne pas en ouvrir un second pour les forfaits, les
/// deux s'ignoreraient.
///
/// Pourquoi au navigateur et pas en unitaire : jsdom n'applique pas Tailwind et
/// ne calcule aucune mise en page. Un test qui vérifierait la présence de la
/// classe ne dirait rien du repli, qui est la propriété visée.

/// Le premier des deux administrateurs de `prisma/seed.ts`. Adresse de fiction
/// dans un dépôt public : ce n'est pas un secret, seul le mot de passe en est
/// un.
const ADMIN_EMAIL = "admin@homecyclhome.fr";

/// Un forfait du seed dont la description est assez longue pour se replier.
///
/// ⚠️ Ce commentaire disait « la plus longue ». C'est faux, et relevé par
/// l'agent testeur (T7) : 130 caractères contre 134 pour « Changement pneus »
/// (`prisma/seed.ts:135-156`). Sans effet sur l'oracle, les trois descriptions
/// du seed rendent 6 à 10 lignes à 375 px, soit un facteur 6 de marge sur le
/// seuil. Le choix de celle-ci n'a donc rien de load-bearing.
const FORFAIT = "Révision complète";

function motDePasseAdmin(): string {
  const password = process.env["SEED_ADMIN_PASSWORD"];
  if (!password) {
    throw new Error(
      "SEED_ADMIN_PASSWORD absente. Le seed pose le hash à partir de cette " +
        "valeur : sans elle, aucun mot de passe ne peut être deviné. La " +
        "renseigner dans .env.local (poste) ou par le secret d'Environment " +
        "(CI).",
    );
  }
  return password;
}

/// Nombre de **rectangles** que le contenu rend, et non une hauteur comparée à
/// une interligne calculée : la mesure du repli sans supposer la valeur de
/// `line-height`.
///
/// ⚠️ **Ce n'est le nombre de lignes QUE sur un contenu de texte homogène.**
/// Le docstring annonçait « lignes de texte réellement peintes » ; l'agent
/// testeur (T7) a mesuré qu'un `Range` rend un rectangle par **fragment**, et
/// que les frontières d'éléments en créent : la cellule Statut, qui ne porte
/// qu'une ligne dans un `Badge`, en rend **2**. Juste pour les deux usages
/// d'ici, un paragraphe de texte pur et des cellules à nœud texte unique.
/// Ne pas l'appliquer à une cellule qui porte des éléments.
function lignesDe(cible: Locator): Promise<number> {
  return cible.evaluate((element) => {
    const etendue = document.createRange();
    etendue.selectNodeContents(element);
    return etendue.getClientRects().length;
  });
}

test.describe("Catalogue des forfaits - le tableau en petite largeur", () => {
  test.beforeEach(async ({ page }) => {
    // 375 px, la largeur de référence du portage mobile. C'est là que le
    // débordement a été constaté à la revue.
    await page.setViewportSize({ width: 375, height: 812 });
    await seConnecter(page, ADMIN_EMAIL, motDePasseAdmin());
  });

  test("la description passe à la ligne", async ({ page }) => {
    const ligne = page
      .getByRole("row")
      .filter({ has: page.getByRole("link", { name: FORFAIT }) });

    // La description est le seul paragraphe de la ligne.
    const description = ligne.locator("p");
    await expect(description).toBeVisible();

    expect(
      await lignesDe(description),
      "la description doit se replier : une seule ligne de texte à 375 px " +
        "signifie que `whitespace-nowrap` est hérité et que la cellule étire " +
        "le tableau",
    ).toBeGreaterThan(1);

    // ⚠️ **Deux assertions ont été retirées ici**, sur les colonnes durée et
    // prix. L'agent testeur les a mesurées vraies mais VIDES (T6) : retirer
    // `whitespace-nowrap` des deux `TableCell` de `table-forfaits.tsx` les
    // laissait vertes. `TableHead` garde le refus
    // (`src/components/ui/table.tsx`), donc la largeur min-content de la
    // colonne vient du libellé de tri et « 60 min » tient sur une ligne de
    // 375 px jusqu'à 240 px de fenêtre. Une assertion qui ne peut pas rougir
    // pour le motif qu'elle énonce coûte une relecture et ne rapporte rien.
    // Arbitré par Benjamin le 2026-11-10 : le `className` des deux colonnes
    // reste, il documente l'intention et mordrait si un en-tête rétrécissait,
    // mais **rien ne le garde au navigateur** et c'est dit là-bas.
    //
    // Ce que la revue demandait vraiment de ne pas perdre, l'alignement des
    // colonnes voisines, est gardé par le test de non-débordement ci-dessous,
    // qui mesure la propriété au lieu de son symptôme.
  });

  /// ⚠️ **Ajouté par l'agent testeur à la vérification du lot T-B1-02.** Le
  /// test ci-dessus mesure le repli de la description, qui est le symptôme. La
  /// propriété que la revue visait est le débordement du tableau, et elle se
  /// mesure directement, sans dépendre de la longueur des descriptions du
  /// seed : mesuré le 2026-11-10, le conteneur rend 876 px de contenu pour
  /// 335 px de large quand `whitespace-nowrap` est hérité par les cellules, et
  /// 335 pour 335 quand il ne l'est pas.
  ///
  /// 375 px porte l'oracle et c'est assumé : l'en-tête de tri garde
  /// `whitespace-nowrap`, donc la largeur minimale du tableau est de 305 px et
  /// il déborde de toute façon sous ~340 px, corrigé ou non. 375 px est la
  /// largeur de référence du portage mobile.
  test("le tableau ne déborde pas de sa largeur à 375 px", async ({ page }) => {
    await verifierTableauSansDebordement(page);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// T-B1-07 : comptes et forfaits semés par le fichier, retirés à la fin. Aucun
// oracle sur le seed ; l'administrateur aussi est semé, `users.db.test.ts`
// désactivant ceux du seed sur la base qu'il vise.
// ─────────────────────────────────────────────────────────────────────────

let db: PrismaClient;
let admin: TechnicienSeme | undefined;
let comptesNonAdmin: ComptesNonAdmin | undefined;
const forfaitsSemes: number[] = [];

test.beforeAll(async () => {
  db = new PrismaClient();
  admin = await creerCompte(db, "forfaits-admin", ["ROLE_ADMIN"]);
  comptesNonAdmin = await semerComptesNonAdmin(db, "forfaits-403");
});

test.afterAll(async () => {
  await db.servicePriceHistory.deleteMany({
    where: { serviceId: { in: forfaitsSemes } },
  });
  await db.auditLog.deleteMany({
    where: {
      entityType: "services",
      entityId: { in: forfaitsSemes.map(String) },
    },
  });
  await db.service.deleteMany({ where: { id: { in: forfaitsSemes } } });
  if (admin) await supprimerCompteSeme(db, admin.id);
  await retirerComptesNonAdmin(db, comptesNonAdmin);
  await db.$disconnect();
});

async function connecterAdmin(page: Page): Promise<void> {
  if (!admin) throw new Error("administrateur non semé");
  await seConnecterCompte(page, admin.email);
}

/// Libellé unique par exécution : l'index `UNIQUE (label) WHERE is_active` est
/// réel, et la base de développement survit d'un run à l'autre.
function libelleUnique(prefixe: string): string {
  return `${prefixe} ${randomBytes(4).toString("hex")}`;
}

async function semerForfait(label: string): Promise<number> {
  const forfait = await db.service.create({
    data: {
      label,
      description: "Description d'origine",
      duration: 45,
      price: "42.00",
      isActive: true,
    },
    select: { id: true },
  });
  forfaitsSemes.push(forfait.id);
  return forfait.id;
}

/// Le forfait tel que le tunnel le propose : un bouton radio dont le nom
/// accessible porte le libellé (`etape-forfait.tsx`).
function forfaitAuTunnel(page: Page, label: string): Locator {
  return page.getByRole("radio", { name: new RegExp(label) });
}

/// GP-06 `admin-forfait-tunnel` (ADR-014 §5, amendement au writeback de
/// T-B1-07) : le seul parcours qui prouve que l'administration change ce que
/// voit le client, de l'écran de l'un au tunnel de l'autre, sur une vraie base.
test.describe("GP-06 admin-forfait-tunnel", () => {
  test("un forfait créé par l'administrateur est proposé au tunnel, puis retiré à sa désactivation", async ({
    page,
    browser,
  }) => {
    const label = libelleUnique("Forfait GP-06");

    // 1. L'administrateur crée le forfait par l'écran.
    await connecterAdmin(page);
    await page.goto("/admin/forfaits/nouveau");
    await page.getByLabel("Nom du forfait").fill(label);
    await page.getByLabel("Description").fill("Créé par le golden path GP-06");
    await page.getByLabel("Prix TTC (€)").fill("37,50");
    await page.getByLabel("Durée (min)").fill("50");
    await page.getByRole("button", { name: "Ajouter au catalogue" }).click();

    await expect(page).toHaveURL(/\/admin\/forfaits\?ajoute=\d+/);
    await expect(page.getByRole("status")).toHaveText(
      `Forfait ${label} ajouté`,
    );
    const cree = await db.service.findFirstOrThrow({
      where: { label },
      select: { id: true, isActive: true },
    });
    forfaitsSemes.push(cree.id);
    expect(cree.isActive).toBe(true);

    // 2. Un visiteur, sans compte ni cookie, le voit au tunnel.
    const visiteur = await browser.newContext();
    try {
      const tunnel = await visiteur.newPage();
      await tunnel.goto("/reserver");
      await expect(
        tunnel.getByRole("heading", { name: /quel forfait vous convient/i }),
      ).toBeVisible();
      await expect(forfaitAuTunnel(tunnel, label)).toHaveCount(1);
      await expect(tunnel.locator("label", { hasText: label })).toContainText(
        "37,50",
      );

      // 3. L'administrateur le désactive depuis sa fiche.
      await page.goto(`/admin/forfaits/${String(cree.id)}`);
      await page.getByLabel("Proposé à la réservation").uncheck();
      await page.getByRole("button", { name: "Enregistrer" }).click();
      await expect(page).toHaveURL(/\/admin\/forfaits\?modifie=\d+/);

      // 4. Le visiteur ne le voit plus. Le titre de l'étape d'abord : sans
      // lui, un `toHaveCount(0)` passerait sur une page qui n'a rien rendu.
      await tunnel.reload();
      await expect(
        tunnel.getByRole("heading", { name: /quel forfait vous convient/i }),
      ).toBeVisible();
      await expect(tunnel.getByRole("radio").first()).toBeVisible();
      await expect(forfaitAuTunnel(tunnel, label)).toHaveCount(0);
    } finally {
      await visiteur.close();
    }

    const desactive = await db.service.findUniqueOrThrow({
      where: { id: cree.id },
      select: { isActive: true },
    });
    expect(desactive.isActive).toBe(false);
  });
});

/// Report de T-B1-01 : la moitié serveur du second enregistrement. Les
/// unitaires prouvent que le formulaire resoumet le jeton qu'il a reçu ; seul
/// le navigateur prouve que la fiche rouverte SANS rechargement porte le
/// nouveau jeton, faute de quoi le second enregistrement du même champ serait
/// refusé comme « modifié entre-temps ».
test("le même champ s'enregistre deux fois de suite sans recharger la page", async ({
  page,
}) => {
  // « A » en tête : le tri par défaut est le libellé croissant, la fiche doit
  // être sur la première page de la liste pour qu'on y clique.
  const label = libelleUnique("A E2E second enregistrement");
  const id = await semerForfait(label);

  await connecterAdmin(page);
  await page.goto(`/admin/forfaits/${String(id)}`);

  // Le témoin de non-rechargement : une propriété posée sur `window` ne
  // survit qu'à des navigations côté client.
  await page.evaluate(() => {
    (window as unknown as { temoinT_B1_07?: boolean }).temoinT_B1_07 = true;
  });

  // Premier enregistrement.
  await page.getByLabel("Description").fill("Première saisie");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page).toHaveURL(/\/admin\/forfaits\?modifie=\d+/);
  await expect(page.getByRole("status")).toHaveText(`Forfait ${label} modifié`);

  // Retour à la fiche par la liste, navigation client.
  await page.getByRole("link", { name: label }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/forfaits/${String(id)}$`));
  await expect(page.getByLabel("Description")).toHaveValue("Première saisie");

  // Second enregistrement, même champ.
  await page.getByLabel("Description").fill("Seconde saisie");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page).toHaveURL(/\/admin\/forfaits\?modifie=\d+/);
  await expect(page.getByRole("status")).toHaveText(`Forfait ${label} modifié`);

  expect(
    await page.evaluate(
      () =>
        (window as unknown as { temoinT_B1_07?: boolean }).temoinT_B1_07 ===
        true,
    ),
    "la page a été rechargée : le scénario ne prouve plus rien",
  ).toBe(true);
  const apres = await db.service.findUniqueOrThrow({ where: { id } });
  expect(apres.description).toBe("Seconde saisie");
});

/// Promis par l'en-tête de ce fichier depuis T-B1-02, hors DoD de T-B1-07 et
/// déclaré dans sa PR.
test("le catalogue des forfaits ne présente aucune violation axe", async ({
  page,
}) => {
  await semerForfait(libelleUnique("Forfait axe"));
  await connecterAdmin(page);
  await page.goto("/admin/forfaits");
  // L'audit doit porter sur un tableau peuplé, pas sur l'état vide.
  await expect(page.getByRole("table").getByRole("row").nth(1)).toBeVisible();

  const resultats = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(resultats.violations).toEqual([]);
});

/// Les trois pages des forfaits, refusées à qui n'est pas administrateur. La
/// fiche vise un forfait du fichier, qui existe : sans garde, la page rendrait
/// sa fiche (200), là où un identifiant inventé répondrait 404 et masquerait
/// l'absence de garde.
let forfaitRefuse: { id: number; label: string } | undefined;
test.describe("le 403 sur les pages des forfaits", () => {
  test.beforeAll(async () => {
    const label = libelleUnique("Forfait refusé");
    forfaitRefuse = { id: await semerForfait(label), label };
  });

  declarerRefusAdmin(
    () => comptesNonAdmin,
    [
      { libelle: "/admin/forfaits", chemin: () => "/admin/forfaits" },
      {
        libelle: "/admin/forfaits/nouveau",
        chemin: () => "/admin/forfaits/nouveau",
      },
      {
        libelle: "/admin/forfaits/[id]",
        chemin: () => `/admin/forfaits/${String(forfaitRefuse?.id)}`,
        absents: () => (forfaitRefuse ? [forfaitRefuse.label] : []),
      },
    ],
  );
});
