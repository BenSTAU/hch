import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

import {
  creerCompte,
  seConnecterTechnicien,
  supprimerCompteSeme,
  type TechnicienSeme,
} from "../support/compte-technicien";

/// Revocation des sessions par `users.sessions_revoked_at` (ADR-018 §8,
/// DoD 7 de T-B1-04).
///
/// Ce que les tests co-localises ne peuvent PAS prouver : `dal.test.ts` mocke
/// `findUserById` et lui rend une `Date` fabriquee en JavaScript. La colonne
/// est un `TIMESTAMPTZ(6)` neuf, et c'est le trajet Postgres -> Prisma -> `iat`
/// qui porte le risque : une colonne lue comme un instant decale d'un fuseau
/// rendrait la revocation soit inoperante, soit immediate pour tout le monde.
/// Aucun mock ne peut le dire.
///
/// Et surtout : **personne n'ecrit cette colonne en v1**. La reinitialisation
/// qui la renseigne est T-V3-05 ; d'ici la, le mecanisme n'est exerce nulle
/// part hors des mocks. Ce fichier ecrit la colonne lui-meme, comme le fera
/// cette tache, et verifie l'effet au bout de la chaine reelle : cookie, DAL,
/// garde de page.
///
/// Serial : le second scenario depend de l'etat laisse par le premier.
test.describe.configure({ mode: "serial" });

let db: PrismaClient;
let technicien: TechnicienSeme;

/// Le refus compare `iat` (secondes entieres) a la seconde de revocation, et
/// un jeton emis dans la MEME seconde survit, fenetre assumee au plan de
/// T-B1-04. Attendre un peu plus d'une seconde apres la connexion est donc ce
/// qui rend une revocation « maintenant » posterieure a l'emission - sans
/// fabriquer une date dans le futur, qui ne ressemblerait a rien de reel.
const APRES_UNE_SECONDE_MS = 1_300;

test.beforeAll(async () => {
  db = new PrismaClient();
  technicien = await creerCompte(db, "revocation", ["ROLE_TECH"]);
});

test.afterAll(async () => {
  await supprimerCompteSeme(db, technicien.id);
  await db.$disconnect();
});

test("une session emise avant la revocation ne passe plus la garde de page", async ({
  page,
}) => {
  await seConnecterTechnicien(page, technicien.email);

  await page.waitForTimeout(APRES_UNE_SECONDE_MS);
  await db.user.update({
    where: { id: technicien.id },
    data: { sessionsRevokedAt: new Date() },
  });

  // Le cookie est TOUJOURS la : `src/proxy.ts` ne regarde que sa presence et
  // laisse donc passer. C'est la lecture du compte qui refuse.
  const cookies = await page.context().cookies();
  expect(cookies.some((c) => c.name === "hch_session")).toBe(true);

  await page.goto("/interventions/du-jour");
  await expect(page).toHaveURL(/\/connexion$/);
});

test("une session emise APRES la revocation est acceptee", async ({ page }) => {
  // La moitie qui compte : une revocation qui refuserait aussi les jetons
  // suivants fermerait le compte definitivement, et la reinitialisation de
  // T-V3-05 deviendrait un suicide de compte. La colonne reste renseignee,
  // c'est l'`iat` du nouveau jeton qui la depasse.
  const compte = await db.user.findUniqueOrThrow({
    where: { id: technicien.id },
    select: { sessionsRevokedAt: true },
  });
  expect(compte.sessionsRevokedAt).not.toBeNull();

  await page.waitForTimeout(APRES_UNE_SECONDE_MS);
  await seConnecterTechnicien(page, technicien.email);

  await page.goto("/interventions/du-jour");
  await expect(page).toHaveURL(/\/interventions\/du-jour$/);
});
