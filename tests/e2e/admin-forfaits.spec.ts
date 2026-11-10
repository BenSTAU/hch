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
/// **T-B1-07 est annoncé pour étendre ce fichier, et c'est là que ça
/// coûtera** : ne pas appliquer ce helper à une cellule qui porte des
/// éléments.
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

    // Les deux colonnes courtes, durée puis prix : l'alignement des colonnes
    // voisines, que la revue demandait de ne pas perdre.
    //
    // ⚠️ **Ces deux assertions sont vraies mais VIDES au HEAD**, mesuré par
    // l'agent testeur (T6) : retirer `whitespace-nowrap` des deux `TableCell`
    // de `table-forfaits.tsx` les laisse vertes. `TableHead` garde le refus
    // (`src/components/ui/table.tsx`), donc la largeur min-content de la
    // colonne est fixée par le libellé de tri, bien plus large que « 60 min » :
    // la cellule mesure 76 px et une ligne de 375 px jusqu'à 240 px de
    // fenêtre. Aucune largeur ne peut casser cette colonne. **Arbitrage en
    // attente** : retirer ces assertions, ou réexaminer le `className` par
    // colonne qu'elles prétendent garder. Elles ne sont pas fausses, donc
    // l'exception « test fautif » n'est pas ouverte et rien n'est modifié ici.
    const entetes = ligne.page().getByRole("columnheader");
    const cellules = ligne.getByRole("cell");
    for (const [index, nom] of [
      [1, "Durée"],
      [2, "Prix"],
    ] as const) {
      // L'index est ancré sur l'en-tête : une colonne insérée déplaçait
      // l'oracle en silence (agent testeur, T8).
      await expect(
        entetes.nth(index),
        `la colonne ${String(index)} doit bien être « ${nom} »`,
      ).toContainText(nom);

      expect(
        await lignesDe(cellules.nth(index)),
        `la colonne ${nom} ne doit pas se replier`,
      ).toBe(1);
    }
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
    const mesure = await page
      .locator('[data-slot="table-container"]')
      .evaluate((conteneur) => ({
        contenu: conteneur.scrollWidth,
        visible: conteneur.clientWidth,
      }));

    expect(
      mesure.contenu,
      `le tableau rend ${mesure.contenu} px de contenu dans un conteneur de ` +
        `${mesure.visible} px : une cellule refuse le retour à la ligne et ` +
        "étire le tableau en poussant ses voisines",
    ).toBeLessThanOrEqual(mesure.visible);
  });
});
