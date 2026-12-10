import { PrismaClient } from "@prisma/client";
import { test } from "@playwright/test";

import {
  declarerRefusAdmin,
  retirerComptesNonAdmin,
  semerComptesNonAdmin,
  type ComptesNonAdmin,
} from "../support/refus-admin";

/// L'accueil de l'espace d'administration, `/admin`, qui redirige vers la
/// première entrée de l'espace. Un fichier par surface (patron admin) : cette
/// page n'appartient à aucun écran.
///
/// Le refus doit tomber AVANT la redirection : sans garde, `/admin` mènerait à
/// `/admin/forfaits`, dont le propre 403 ferait passer un oracle de statut
/// seul. `verifierRefusAdmin` vérifie aussi que l'URL n'a pas bougé.

let db: PrismaClient;
let comptes: ComptesNonAdmin | undefined;

test.beforeAll(async () => {
  db = new PrismaClient();
  comptes = await semerComptesNonAdmin(db, "accueil-403");
});

test.afterAll(async () => {
  await retirerComptesNonAdmin(db, comptes);
  await db.$disconnect();
});

declarerRefusAdmin(
  () => comptes,
  [{ libelle: "/admin", chemin: () => "/admin" }],
);
