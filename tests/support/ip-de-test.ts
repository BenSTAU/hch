import { randomBytes } from "node:crypto";

import type { Page } from "@playwright/test";

/// `X-Real-IP` propre à chaque test, sur les seules requêtes vers
/// l'application.
///
/// `verifierAdresse` est plafonnée par IP depuis T-B1-08, lue sur
/// `X-Real-IP` que nginx pose en production. Sans nginx devant (local, CI),
/// toutes les requêtes tomberaient sur la clé partagée `geocodage:sans-ip`,
/// et des passes successives épuiseraient le plafond. Une adresse tirée au
/// hasard dans le préfixe de documentation `2001:db8::/32` (RFC 3849) donne à
/// chaque test son propre /64.
///
/// Par `page.route` sur l'origine de l'application et non par
/// `extraHTTPHeaders`, qui ajouterait l'en-tête aux appels du navigateur vers
/// la BAN : un en-tête non standard y déclencherait une requête CORS
/// préalable.
export async function poserIpDeTest(page: Page, baseURL: string | undefined) {
  if (!baseURL)
    throw new Error("baseURL absente de la configuration Playwright");
  const octets = randomBytes(4).toString("hex");
  const ip = `2001:db8:${octets.slice(0, 4)}:${octets.slice(4)}::1`;

  await page.route(`${new URL(baseURL).origin}/**`, (route) =>
    route.continue({
      headers: { ...route.request().headers(), "x-real-ip": ip },
    }),
  );
}
