import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

import {
  creerCompte,
  seConnecterTechnicien,
  supprimerCompteSeme,
  type TechnicienSeme,
} from "../support/compte-technicien";

/// Migration des hashs au login, bout en bout (ADR-018 §3, DoD 2 de T-B1-04).
///
/// Ce que les tests co-localises ne peuvent PAS prouver : ils mockent
/// `replaceLocalPasswordHash`, donc ils verifient qu'une ecriture est demandee
/// avec les bons arguments, jamais qu'une colonne de PostgreSQL change de
/// valeur. Or la migration est une ecriture CONDITIONNELLE (`updateMany` sur
/// l'ancien hash) : une clause `where` qui ne matche rien se compte `count: 0`
/// sans lever, la connexion reussit quand meme, et le compte reste en bcrypt
/// indefiniment. L'echec est invisible par construction.
///
/// `tests/support/compte-technicien.ts` seme encore ses comptes en **bcrypt**,
/// a dessein (plan de T-B1-04, choix 7) : toute la barriere exerce donc la
/// migration. Elle ne l'ASSERTAIT nulle part, c'est ce que ce fichier ajoute.
///
/// Serial : le second scenario relit ce que le premier a ecrit.
test.describe.configure({ mode: "serial" });

let db: PrismaClient;
let technicien: TechnicienSeme;

/// Le hash stocke du provider local, lu sans passer par l'application.
async function hashStocke(userId: string): Promise<string> {
  const provider = await db.authProvider.findFirstOrThrow({
    where: { userId, provider: "local" },
    select: { passwordHash: true },
  });
  if (provider.passwordHash === null) {
    throw new Error("provider local sans hash");
  }
  return provider.passwordHash;
}

let hashApresMigration = "";

test.beforeAll(async () => {
  db = new PrismaClient();
  technicien = await creerCompte(db, "migration-hash", ["ROLE_TECH"]);
});

test.afterAll(async () => {
  await supprimerCompteSeme(db, technicien.id);
  await db.$disconnect();
});

test("une connexion reussie remplace le hash bcrypt par un Argon2id en base", async ({
  page,
}) => {
  const avant = await hashStocke(technicien.id);
  // Garde-fou : si la fabrique passait a Argon2id, le scenario ne prouverait
  // plus rien et il faut qu'il le dise au lieu de verdir.
  expect(avant).toMatch(/^\$2b\$/);

  await seConnecterTechnicien(page, technicien.email);

  hashApresMigration = await hashStocke(technicien.id);
  expect(hashApresMigration).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  expect(hashApresMigration).not.toBe(avant);
});

test("le compte se reconnecte avec le MEME mot de passe, et le hash ne bouge plus", async ({
  page,
}) => {
  // La moitie qui compte : un recalcul qui ecrirait un hash inutilisable
  // laisserait la premiere connexion verte et fermerait le compte a la
  // suivante. Et un hash deja aux parametres courants ne doit plus etre
  // reecrit a chaque connexion (`needsRehash` rend faux).
  expect(hashApresMigration).not.toBe("");

  await seConnecterTechnicien(page, technicien.email);

  expect(await hashStocke(technicien.id)).toBe(hashApresMigration);
});
