import { expect, test, type Locator } from "@playwright/test";

import { seConnecter } from "../support/connexion";

/// Le catalogue d'administration, écran du patron CRUD livré par T-B1-01.
///
/// ⚠️ **Fichier ouvert par la PR de correction de T-B1-02, sur un seul
/// point.** Il garde le repli de la description, écart relevé à la revue du
/// 2026-11-10 : `TableCell` posait `whitespace-nowrap` sur TOUTES les cellules,
/// `white-space` est héritée, donc la description du forfait ne pouvait pas
/// passer à la ligne et sa cellule étirait le tableau en poussant les colonnes
/// voisines. Onze écrans d'administration héritaient du piège.
///
/// **T-B1-07 reprendra et étendra ce fichier** : son périmètre est l'E2E admin
/// bout en bout, le 403 sur les pages restantes et le scan
/// `@axe-core/playwright` du catalogue. Ne pas ouvrir un second spec e2e
/// d'administration à côté de celui-ci, les deux s'ignoreraient.
///
/// Pourquoi au navigateur et pas en unitaire : jsdom n'applique pas Tailwind et
/// ne calcule aucune mise en page. Un test qui vérifierait la présence de la
/// classe ne dirait rien du repli, qui est la propriété visée.

/// Le premier des deux administrateurs de `prisma/seed.ts`. Adresse de fiction
/// dans un dépôt public : ce n'est pas un secret, seul le mot de passe en est
/// un.
const ADMIN_EMAIL = "admin@homecyclhome.fr";

/// Le forfait seedé dont la description est la plus longue, donc celui qui
/// révèle le débordement le premier.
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

/// Nombre de lignes de texte réellement peintes, et non une hauteur comparée à
/// une interligne calculée. Un `Range` sur le contenu rend un rectangle par
/// fragment de ligne : c'est la mesure directe du repli, sans supposer la
/// valeur de `line-height`.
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

  test("la description passe à la ligne, les colonnes courtes non", async ({
    page,
  }) => {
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

    // Les deux colonnes courtes, durée puis prix. « 60 min » porte une espace
    // ordinaire et se casserait sans le refus reposé sur la cellule ; le prix
    // est gardé par l'espace insécable d'`Intl`, et on le vérifie quand même -
    // c'est l'alignement des colonnes voisines que la revue demandait de ne
    // pas perdre.
    const cellules = ligne.getByRole("cell");
    for (const [index, nom] of [
      [1, "durée"],
      [2, "prix"],
    ] as const) {
      expect(
        await lignesDe(cellules.nth(index)),
        `la colonne ${nom} ne doit pas se replier`,
      ).toBe(1);
    }
  });
});
