import type { PrismaClient } from "@prisma/client";
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";

import {
  creerCompte,
  seConnecterCompte,
  supprimerCompteSeme,
  type TechnicienSeme,
} from "./compte-technicien";

/// Le 403 de bout en bout sur l'espace d'administration (T-B1-07, DoD 5), une
/// seule assertion pour les quatre fichiers qui l'emploient.
///
/// Sur le modèle du refus de `/admin/parametres`
/// (`connexion-deconnexion.spec.ts`, « cloisonnement des rôles ») : le proxy
/// laisse passer un compte qui porte un cookie, c'est `requireAdmin()` dans la
/// page qui refuse, et c'est lui qu'on éprouve.

/// Deux comptes non administrateurs : le client du modèle, et le technicien,
/// le rôle privilégié le plus proche de l'administration.
export type ComptesNonAdmin = {
  client: TechnicienSeme;
  technicien: TechnicienSeme;
};

export async function semerComptesNonAdmin(
  db: PrismaClient,
  prefixe: string,
): Promise<ComptesNonAdmin> {
  return {
    client: await creerCompte(db, `${prefixe}-client`, ["ROLE_CLIENT"]),
    technicien: await creerCompte(db, `${prefixe}-tech`, ["ROLE_TECH"]),
  };
}

export async function retirerComptesNonAdmin(
  db: PrismaClient,
  comptes: ComptesNonAdmin | undefined,
): Promise<void> {
  if (!comptes) return;
  await supprimerCompteSeme(db, comptes.client.id);
  await supprimerCompteSeme(db, comptes.technicien.id);
}

/// Une page refusée, et ce qui ne doit pas en fuir.
export type PageRefusee = {
  /// Le chemin tel qu'écrit dans le titre du test, `[id]` compris.
  libelle: string;
  chemin: () => string;
  /// Textes de la fixture que la page rendrait sans garde (libellé, email).
  absents?: () => string[];
};

/// Ouvre la page et vérifie le refus :
///   · statut 403, sans redirection (une page qui redirige avant sa garde
///     finirait sur le 403 d'une AUTRE page, et le statut seul passerait) ;
///   · la page « Accès refusé » de `src/app/forbidden.tsx` ;
///   · ni la navigation d'administration, ni la donnée de la fixture.
export async function verifierRefusAdmin(
  page: Page,
  { chemin, absents }: PageRefusee,
): Promise<void> {
  const cible = chemin();
  const reponse = await page.goto(cible);

  expect(reponse?.status(), `${cible} doit répondre 403`).toBe(403);
  expect(new URL(page.url()).pathname).toBe(cible);
  await expect(
    page.getByRole("heading", { level: 1, name: "Accès refusé" }),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Administration" }),
  ).toHaveCount(0);
  for (const texte of absents?.() ?? []) {
    await expect(page.getByText(texte)).toHaveCount(0);
  }
}

/// Déclare, pour chaque rôle non administrateur, un test par page : un rouge
/// nomme la page et le rôle. Une connexion par rôle, partagée par ses tests.
///
/// `comptes` est lu à l'exécution : les comptes naissent dans le `beforeAll`
/// du fichier appelant, après la déclaration des tests.
export function declarerRefusAdmin(
  comptes: () => ComptesNonAdmin | undefined,
  pages: PageRefusee[],
): void {
  for (const role of ["client", "technicien"] as const) {
    test.describe(`le 403 de bout en bout, compte ${role}`, () => {
      let contexte: BrowserContext;
      let page: Page;

      test.beforeAll(async ({ browser }: { browser: Browser }) => {
        contexte = await browser.newContext();
        page = await contexte.newPage();
        const semes = comptes();
        if (!semes) throw new Error("comptes non semés par le beforeAll");
        await seConnecterCompte(page, semes[role].email);
      });

      test.afterAll(async () => {
        await contexte.close();
      });

      for (const cible of pages) {
        test(`un ${role} reçoit 403 sur ${cible.libelle}`, async () => {
          await verifierRefusAdmin(page, cible);
        });
      }
    });
  }
}
