import { expect, type Page } from "@playwright/test";

/// Le non-débordement d'un tableau d'administration, mesuré au navigateur
/// (jsdom ne met rien en page). Partagé par les trois écrans qui le gardent à
/// 375 px : produits, forfaits, clients.
///
/// ⚠️ **La mesure attend les polices web** (`document.fonts.ready`). Report de
/// PR #65 traité par T-B1-07 : `admin-produits.spec.ts` est sorti rouge puis
/// vert au nouvel essai dans le run `48285300828` (355 px pour 335). La piste
/// des badges « Désactivé » et « Rupture » a été réfutée en local (308 px de
/// largeur minimale avec les deux, 27 px de marge). Reste, plausible et NON
/// prouvée faute de runner Linux en local : une mesure prise avant que Manrope
/// ne remplace une police de repli plus large. Mesurer avant revenait à
/// mesurer un état transitoire, pas la mise en page de l'écran.
///
/// Si le rouge revient malgré l'attente, son message porte la largeur de chaque
/// colonne et l'état des polices : il se diagnostique sans le rejouer.
export async function verifierTableauSansDebordement(
  page: Page,
): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
  });

  const mesure = await page
    .locator('[data-slot="table-container"]')
    .evaluate((conteneur) => ({
      contenu: conteneur.scrollWidth,
      visible: conteneur.clientWidth,
      colonnes: [...conteneur.querySelectorAll("thead th")].map(
        (entete) =>
          `${entete.textContent?.trim() ?? "?"}=${String(
            Math.round(entete.getBoundingClientRect().width),
          )}`,
      ),
      polices: [...document.fonts]
        .filter((police) => police.status === "loaded")
        .map((police) => police.family),
    }));

  expect(
    mesure.contenu,
    `le tableau rend ${String(mesure.contenu)} px de contenu dans un ` +
      `conteneur de ${String(mesure.visible)} px : une cellule refuse le ` +
      `retour à la ligne et étire le tableau. Colonnes : ` +
      `${mesure.colonnes.join(", ")} ; polices chargées : ` +
      `${mesure.polices.join(", ") || "aucune"}`,
  ).toBeLessThanOrEqual(mesure.visible);
}
