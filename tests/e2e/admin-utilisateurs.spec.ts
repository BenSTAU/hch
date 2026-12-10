import { createHash, randomBytes } from "node:crypto";

import AxeBuilder from "@axe-core/playwright";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

import { seConnecter } from "../support/connexion";
import {
  creerCompte,
  seConnecterTechnicien,
  supprimerCompteSeme,
  type TechnicienSeme,
} from "../support/compte-technicien";
import {
  declarerRefusAdmin,
  retirerComptesNonAdmin,
  semerComptesNonAdmin,
  type ComptesNonAdmin,
} from "../support/refus-admin";

/// L'écran « Utilisateurs » (T-B1-05), de bout en bout. Ce que les tests
/// co-localisés ne peuvent pas éprouver :
///
///   · **l'invitation jusqu'à la connexion** : le compte naît inactif, le lien
///     ouvre l'écran partagé, le mot de passe posé active le compte, et la
///     connexion qui suit route le rôle choisi par l'administrateur ;
///   · **une session ouverte coupée** par la désactivation, à sa requête
///     suivante, au bout de la chaîne réelle (cookie, DAL, garde de page) ;
///   · **la navigation à 375 px**, qui passe à la ligne au lieu de défiler.
///
/// Le jeton de l'email n'est lisible nulle part (seul son hash est en base) :
/// le test remplace le jeton en attente par un jeton connu, même procédé que
/// `mot-de-passe-oublie.spec.ts`.
///
/// Serial : l'invité du premier scénario est modifié par le second.
test.describe.configure({ mode: "serial" });

const ADMIN_EMAIL = "admin@homecyclhome.fr";
const MOT_DE_PASSE_INVITE = "une-phrase-de-passe-solide";

function motDePasseAdmin(): string {
  const password = process.env["SEED_ADMIN_PASSWORD"];
  if (!password) {
    throw new Error(
      "SEED_ADMIN_PASSWORD absente. La renseigner dans .env.local (poste) ou " +
        "par le secret d'Environment (CI).",
    );
  }
  return password;
}

function hash(jeton: string): string {
  return createHash("sha256").update(jeton).digest("hex");
}

/// Le repère d'alerte de la PAGE, pas l'annonceur de route que Next monte avec
/// `role="alert"` hors de `<main>` dans le build de production.
function alerte(page: Page) {
  return page.getByRole("main").getByRole("alert");
}

async function auditAxe(page: Page): Promise<void> {
  const resultats = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(resultats.violations).toEqual([]);
}

let db: PrismaClient;
const emailInvite = `invite-${randomBytes(6).toString("hex")}@example.test`;
let idInvite = "";
let technicien: TechnicienSeme;
let comptesNonAdmin: ComptesNonAdmin | undefined;

test.beforeAll(async () => {
  db = new PrismaClient();
  technicien = await creerCompte(db, "desactivation", ["ROLE_TECH"]);
  comptesNonAdmin = await semerComptesNonAdmin(db, "utilisateurs-403");
});

test.afterAll(async () => {
  const ids = [idInvite, technicien.id].filter((id) => id !== "");
  await db.auditLog.deleteMany({
    where: { OR: [{ entityId: { in: ids } }, { actorId: { in: ids } }] },
  });
  await db.verificationToken.deleteMany({ where: { userId: { in: ids } } });
  await db.authProvider.deleteMany({ where: { userId: { in: ids } } });
  await db.rateLimit.deleteMany({
    where: {
      key: { in: [`login:${emailInvite}`, `activation:${emailInvite}`] },
    },
  });
  if (idInvite !== "") await db.user.deleteMany({ where: { id: idInvite } });
  await supprimerCompteSeme(db, technicien.id);
  await retirerComptesNonAdmin(db, comptesNonAdmin);
  await db.$disconnect();
});

test("l'invitation crée un compte inactif, le lien l'active, la connexion suit", async ({
  page,
  browser,
}) => {
  await seConnecter(page, ADMIN_EMAIL, motDePasseAdmin());
  await page.goto("/admin/utilisateurs/nouveau");

  await page.getByLabel("Prénom").fill("Inès");
  await page.getByLabel("Nom", { exact: true }).fill("Testeur");
  await page.getByLabel("Email").fill(emailInvite);
  await page.getByRole("checkbox", { name: "Technicien" }).check();
  await page.getByRole("button", { name: "Envoyer l'invitation" }).click();

  await expect(page).toHaveURL(/\/admin\/utilisateurs\?invite=/);
  await expect(
    page.getByText(`Invitation envoyée à ${emailInvite}`),
  ).toBeVisible();

  const compte = await db.user.findUniqueOrThrow({
    where: { email: emailInvite },
    select: {
      id: true,
      isActive: true,
      emailVerifiedAt: true,
      roles: true,
      authProviders: true,
    },
  });
  idInvite = compte.id;
  expect(compte.isActive).toBe(false);
  expect(compte.emailVerifiedAt).toBeNull();
  expect(compte.roles).toEqual(["ROLE_TECH"]);
  expect(compte.authProviders).toEqual([]);
  expect(
    await db.auditLog.count({
      where: { entityType: "users", entityId: compte.id, action: "CREATE" },
    }),
  ).toBe(1);

  // Le jeton clair n'existe que dans l'email : on pose un jeton connu.
  const jeton = randomBytes(32).toString("base64url");
  await db.verificationToken.deleteMany({ where: { userId: compte.id } });
  await db.verificationToken.create({
    data: {
      userId: compte.id,
      tokenHash: hash(jeton),
      purpose: "email_verification",
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  });

  // L'invité ouvre son lien dans SON navigateur, sans session.
  const contexte = await browser.newContext();
  const invite = await contexte.newPage();
  await invite.goto(`/invitation?token=${jeton}`);
  await expect(
    invite.getByRole("heading", { level: 1, name: "Définir un mot de passe" }),
  ).toBeVisible();
  await auditAxe(invite);

  // La politique d'ADR-018 lit les termes sur le compte invité.
  await invite
    .getByLabel("Mot de passe", { exact: true })
    .fill("testeur-a-velo-2026");
  await invite
    .getByLabel("Confirmer le mot de passe")
    .fill("testeur-a-velo-2026");
  await invite.getByRole("button", { name: "Activer mon compte" }).click();
  await expect(invite.locator("#password-error")).toContainText(
    "ne doit contenir ni votre nom",
  );

  await invite
    .getByLabel("Mot de passe", { exact: true })
    .fill(MOT_DE_PASSE_INVITE);
  await invite
    .getByLabel("Confirmer le mot de passe")
    .fill(MOT_DE_PASSE_INVITE);
  await invite.getByRole("button", { name: "Activer mon compte" }).click();
  await expect(invite).toHaveURL(/\/connexion\?compte=active$/);

  // Le lien ne sert qu'une fois.
  await invite.goto(`/invitation?token=${jeton}`);
  await expect(alerte(invite)).toContainText("Ce lien a déjà été utilisé");

  // La connexion route le rôle choisi par l'administrateur.
  await invite.goto("/connexion");
  await invite.getByLabel("Adresse email").fill(emailInvite);
  await invite
    .getByLabel("Mot de passe", { exact: true })
    .fill(MOT_DE_PASSE_INVITE);
  await invite.getByRole("button", { name: "Se connecter" }).click();
  await expect(invite).toHaveURL(/\/interventions\/du-jour$/, {
    timeout: 30_000,
  });
  await contexte.close();
});

test("la fiche modifie les rôles, sans toucher à l'email", async ({ page }) => {
  await seConnecter(page, ADMIN_EMAIL, motDePasseAdmin());
  await page.goto(`/admin/utilisateurs/${idInvite}`);

  await expect(page.getByLabel("Email")).toHaveAttribute("readonly", "");
  await page.getByRole("checkbox", { name: "Technicien" }).uncheck();
  await page.getByRole("checkbox", { name: "Client" }).check();
  await page.getByRole("button", { name: "Enregistrer" }).click();

  await expect(page).toHaveURL(/\/admin\/utilisateurs\?modifie=/);
  await expect(page.getByText("Compte de Inès Testeur modifié")).toBeVisible();

  const compte = await db.user.findUniqueOrThrow({
    where: { id: idInvite },
    select: { roles: true, email: true },
  });
  expect(compte).toEqual({ roles: ["ROLE_CLIENT"], email: emailInvite });

  // `US-UTILISATEUR-MODIFIER` §Cas nominal : l'audit porte l'avant et l'après,
  // rôles compris (constat 7 de l'agent testeur : aucun oracle de bout en bout).
  const trace = await db.auditLog.findFirstOrThrow({
    where: { entityType: "users", entityId: idInvite, action: "UPDATE" },
    select: { details: true },
  });
  expect(trace.details).toEqual({
    roles: { before: ["ROLE_TECH"], after: ["ROLE_CLIENT"] },
  });
});

test("la désactivation coupe une session ouverte à sa requête suivante", async ({
  page,
  browser,
}) => {
  // Le technicien est connecté dans son propre navigateur.
  const contexte = await browser.newContext();
  const tech = await contexte.newPage();
  await seConnecterTechnicien(tech, technicien.email);

  await seConnecter(page, ADMIN_EMAIL, motDePasseAdmin());
  await page.goto(`/admin/utilisateurs/${technicien.id}`);
  await page.getByRole("button", { name: "Désactiver le compte" }).click();
  await page.getByRole("button", { name: "Désactiver", exact: true }).click();

  await expect(page).toHaveURL(/\/admin\/utilisateurs\?desactive=/);
  await expect(
    page.getByText("Compte de Tourneur Dessai désactivé"),
  ).toBeVisible();

  // Le cookie est toujours là : le proxy laisse passer, c'est la lecture du
  // compte qui refuse.
  await tech.goto("/interventions/du-jour");
  await expect(tech).toHaveURL(/\/connexion$/);
  await contexte.close();

  expect(
    await db.auditLog.count({
      where: { entityType: "users", entityId: technicien.id, action: "UPDATE" },
    }),
  ).toBe(1);
});

test("à 375 px, la navigation passe à la ligne et montre ses quatre entrées", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await seConnecter(page, ADMIN_EMAIL, motDePasseAdmin());
  await page.goto("/admin/utilisateurs");

  const navigation = page.getByRole("navigation", { name: "Administration" });
  const mesure = await navigation.getByRole("list").evaluate((liste) => ({
    contenu: liste.scrollWidth,
    visible: liste.clientWidth,
  }));
  expect(
    mesure.contenu,
    `la navigation rend ${mesure.contenu} px de contenu pour ${mesure.visible} px`,
  ).toBeLessThanOrEqual(mesure.visible);

  for (const libelle of [
    "Forfaits",
    "Produits",
    "Utilisateurs",
    "Paramètres",
  ]) {
    const boite = await navigation
      .getByRole("link", { name: libelle })
      .boundingBox();
    expect(boite, `l'entrée « ${libelle} » est rendue`).not.toBeNull();
    expect(boite!.x).toBeGreaterThanOrEqual(0);
    expect(boite!.x + boite!.width).toBeLessThanOrEqual(375);
  }

  await auditAxe(page);
});

/// Les trois pages de l'écran « Utilisateurs », refusées à qui n'est pas
/// administrateur (la fiche client a son fichier, `admin-clients.spec.ts`). La
/// fiche vise le technicien du fichier, un compte qui existe : avec un
/// identifiant inventé, une page sans garde répondrait 404 et l'absence de
/// garde passerait pour un autre refus.
declarerRefusAdmin(
  () => comptesNonAdmin,
  [
    { libelle: "/admin/utilisateurs", chemin: () => "/admin/utilisateurs" },
    {
      libelle: "/admin/utilisateurs/nouveau",
      chemin: () => "/admin/utilisateurs/nouveau",
    },
    {
      libelle: "/admin/utilisateurs/[id]",
      chemin: () => `/admin/utilisateurs/${technicien.id}`,
      absents: () => [technicien.email],
    },
  ],
);
