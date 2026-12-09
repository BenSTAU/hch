import { createHash, randomBytes } from "node:crypto";

import AxeBuilder from "@axe-core/playwright";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import {
  creerCompte,
  seConnecterTechnicien,
  supprimerCompteSeme,
  type TechnicienSeme,
} from "../support/compte-technicien";

/// Mot de passe oublie, bout en bout (T-V3-05, `US-COMPTE-MOT-DE-PASSE-OUBLIE`).
///
/// Ce que les tests co-localises ne prouvent pas : le trajet reel du lien
/// (page serveur qui lit le jeton sans le consommer, formulaire, action), et
/// surtout la DoD « session ouverte sur un autre appareil, refusee a sa requete
/// suivante » : cookie, DAL, garde de page, apres une revocation ecrite par
/// l'application elle-meme et non par le test.
///
/// Le jeton en clair n'existe qu'en memoire et dans l'email : la base n'en
/// garde que le hash. Le scenario du lien pose donc SON jeton, comme
/// `inscription-activation.spec.ts`, et laisse la demande prouver a part
/// qu'un jeton est bien emis.
///
/// Serial : un seul compte, les scenarios s'enchainent sur lui.
test.describe.configure({ mode: "serial" });

const NOUVEAU_MOT_DE_PASSE = "une-phrase-de-passe-toute-neuve";

/// Meme mou que `compte-technicien.ts` : hachage, tunnel, compilation a la
/// demande par le serveur de developpement.
const DELAI_MS = 30_000;

/// Le refus compare `iat` (secondes entieres) a la seconde de revocation, et
/// un jeton emis dans la MEME seconde survit (ADR-018 §8). La session de
/// l'autre appareil s'ouvre donc plus d'une seconde avant la reinitialisation,
/// sans quoi elle survivrait par construction et le test deviendrait instable.
const APRES_UNE_SECONDE_MS = 1_300;

let db: PrismaClient;
let compte: TechnicienSeme;

function hash(jeton: string): string {
  return createHash("sha256").update(jeton).digest("hex");
}

async function poserJeton(expiresAt: Date): Promise<string> {
  const jeton = randomBytes(32).toString("base64url");
  await db.verificationToken.create({
    data: {
      userId: compte.id,
      tokenHash: hash(jeton),
      purpose: "password_reset",
      expiresAt,
    },
  });
  return jeton;
}

/// Le repère d'alerte de la PAGE, pas l'annonceur de route que Next monte
/// avec `role="alert"` hors de `<main>` dans le build de production
/// (`inscription-activation.spec.ts`). Absent sous `pnpm dev`, d'où un test
/// vert en local et rouge en CI.
function alerte(page: Page) {
  return page.getByRole("main").getByRole("alert");
}

async function auditAxe(page: Page): Promise<void> {
  const resultats = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(resultats.violations).toEqual([]);
}

test.beforeAll(async () => {
  db = new PrismaClient();
  compte = await creerCompte(db, "mot-de-passe-oublie", ["ROLE_TECH"]);
});

test.afterAll(async () => {
  await db.verificationToken.deleteMany({ where: { userId: compte.id } });
  await db.rateLimit.deleteMany({
    where: {
      key: { in: [`reset:${compte.email}`, `login:${compte.email}`] },
    },
  });
  await supprimerCompteSeme(db, compte.id);
  await db.$disconnect();
});

test("la demande part de la connexion et repond le meme accuse pour une adresse inconnue", async ({
  page,
}) => {
  await page.goto("/connexion");
  await page.getByRole("link", { name: "Mot de passe oublié ?" }).click();
  await expect(page).toHaveURL(/\/mot-de-passe-oublie$/);
  await auditAxe(page);

  await page.getByLabel("Adresse email").fill(compte.email);
  await page.getByRole("button", { name: "Envoyer le lien" }).click();
  const accuse = page.getByRole("status");
  await expect(accuse).toContainText(
    "Si un compte existe pour cet email, un lien de réinitialisation vient d'être envoyé",
    { timeout: DELAI_MS },
  );

  // Un jeton d'une heure a bien ete emis pour ce compte.
  const jetons = await db.verificationToken.findMany({
    where: { userId: compte.id, purpose: "password_reset", usedAt: null },
  });
  expect(jetons).toHaveLength(1);
  const ttl = jetons[0]!.expiresAt.getTime() - Date.now();
  expect(ttl).toBeGreaterThan(55 * 60_000);
  expect(ttl).toBeLessThanOrEqual(60 * 60_000);

  const texteConnu = await accuse.textContent();
  await page.goto("/mot-de-passe-oublie");
  await page
    .getByLabel("Adresse email")
    .fill(`inconnu-${randomBytes(4).toString("hex")}@example.test`);
  await page.getByRole("button", { name: "Envoyer le lien" }).click();
  await expect(page.getByRole("status")).toHaveText(texteConnu ?? "", {
    timeout: DELAI_MS,
  });
});

test("un lien expire est refuse des l'ouverture", async ({ page }) => {
  const jeton = await poserJeton(new Date(Date.now() - 60_000));

  await page.goto(`/reinitialiser-mot-de-passe?token=${jeton}`);

  await expect(alerte(page)).toContainText(
    "Lien expiré : refaites une demande de réinitialisation",
  );
  await expect(
    page.getByRole("link", { name: "Refaire une demande" }),
  ).toHaveAttribute("href", "/mot-de-passe-oublie");
});

test("la reinitialisation coupe la session d'un autre appareil et ouvre le nouveau mot de passe", async ({
  page,
  browser,
}) => {
  // L'autre appareil : un contexte de navigateur distinct, connecte avec
  // l'ancien mot de passe.
  const autreContexte = await browser.newContext();
  const autrePage = await autreContexte.newPage();
  await seConnecterTechnicien(autrePage, compte.email);
  await autrePage.waitForTimeout(APRES_UNE_SECONDE_MS);

  const jeton = await poserJeton(new Date(Date.now() + 60 * 60_000));
  await page.goto(`/reinitialiser-mot-de-passe?token=${jeton}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Définir un mot de passe" }),
  ).toBeVisible();
  await auditAxe(page);

  // Ouvrir le lien ne consomme pas le jeton.
  const avant = await db.verificationToken.findUniqueOrThrow({
    where: { tokenHash: hash(jeton) },
  });
  expect(avant.usedAt).toBeNull();

  await page
    .getByLabel("Mot de passe", { exact: true })
    .fill(NOUVEAU_MOT_DE_PASSE);
  await page.getByLabel("Confirmer le mot de passe").fill(NOUVEAU_MOT_DE_PASSE);
  await page
    .getByRole("button", { name: "Enregistrer le mot de passe" })
    .click();

  await expect(page).toHaveURL(/\/connexion\?mot-de-passe=modifie$/, {
    timeout: DELAI_MS,
  });
  await expect(page.getByRole("status")).toContainText(
    "Mot de passe mis à jour : connectez-vous avec vos nouveaux identifiants",
  );

  // L'autre appareil garde son cookie, `src/proxy.ts` le laisse passer :
  // c'est la lecture du compte qui le refuse, a sa requete suivante.
  await autrePage.goto("/interventions/du-jour");
  await expect(autrePage).toHaveURL(/\/connexion$/);
  await autreContexte.close();

  const apres = await db.verificationToken.findUniqueOrThrow({
    where: { tokenHash: hash(jeton) },
  });
  expect(apres.usedAt).not.toBeNull();
  const audit = await db.auditLog.findFirst({
    where: { actorId: compte.id, entityType: "auth_providers" },
  });
  expect(audit?.details).toEqual({ reason: "password_reset" });

  // Le nouveau mot de passe ouvre une session, emise apres la revocation.
  await page.waitForTimeout(APRES_UNE_SECONDE_MS);
  await page.getByLabel("Adresse email").fill(compte.email);
  await page
    .getByLabel("Mot de passe", { exact: true })
    .fill(NOUVEAU_MOT_DE_PASSE);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page).toHaveURL(/\/interventions\/du-jour$/, {
    timeout: DELAI_MS,
  });
});

test("le lien consomme ne rouvre rien", async ({ page }) => {
  const consomme = await db.verificationToken.findFirstOrThrow({
    where: {
      userId: compte.id,
      purpose: "password_reset",
      usedAt: { not: null },
    },
  });
  // Le clair n'est pas en base : on reconstitue l'etat par un jeton connu,
  // marque consomme, plutot que de relire le precedent.
  expect(consomme.usedAt).not.toBeNull();
  const jeton = await poserJeton(new Date(Date.now() + 60 * 60_000));
  await db.verificationToken.update({
    where: { tokenHash: hash(jeton) },
    data: { usedAt: new Date() },
  });

  await page.goto(`/reinitialiser-mot-de-passe?token=${jeton}`);

  await expect(alerte(page)).toContainText(
    "Ce lien a déjà été utilisé : connectez-vous ou refaites une demande",
  );
  await expect(page.getByLabel("Mot de passe", { exact: true })).toHaveCount(0);
});
