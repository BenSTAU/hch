import { PrismaClient } from "@prisma/client";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import {
  MOT_DE_PASSE_CLIENT,
  creerClientActive,
  emailUnique,
} from "../support/compte-client";

/// Connexion, cloisonnement et déconnexion du client - T-V3-03,
/// `US-COMPTE-CONNECTER` et `US-COMPTE-DECONNECTER`.
///
/// Avec `inscription-activation.spec.ts`, ce fichier forme **`GP-01
/// signup-login-client`** (ADR-014 §5) : le premier porte inscription et
/// activation, celui-ci prend la suite au premier écran de connexion. Le
/// découpage vaut mieux qu'un fichier unique de trente tests, et chacun garde
/// un oracle lisible.
///
/// Ce qui se prouve ici et nulle part ailleurs :
///   · la destination post-connexion dépend du RÔLE - un client qui atterrit
///     sur `/admin/parametres` voit un 403, c'est le parcours nominal de V3 qui
///     casse ;
///   · le plafond d'échecs existe pour une adresse INCONNUE, sans quoi « trop
///     de tentatives » redevient un oracle d'énumération ;
///   · la déconnexion ferme réellement la porte, pas seulement l'affichage.

const db = new PrismaClient();

test.afterAll(async () => {
  await db.$disconnect();
});

/// Le repère d'alerte de la PAGE, et non celui du framework : Next injecte dans
/// chaque document un annonceur de route `role="alert"` vide, hors de `<main>`.
/// Sans ce cadrage, le mode strict de Playwright en résout deux.
function alerte(page: Page) {
  return page.getByRole("main").getByRole("alert");
}

/// Remplit et soumet le formulaire de connexion.
///
/// `exact: true` sur « Mot de passe » : l'écran C6 porte une bascule
/// d'affichage dont le nom accessible contient le libellé du champ, et
/// `getByLabel` compare en sous-chaîne insensible à la casse. Même piège que
/// « Nom » face à « Prénom », qui a coûté 9 tests en CI sur la PR #17.
async function soumettre(
  page: Page,
  email: string,
  motDePasse: string,
): Promise<void> {
  await page.goto("/connexion");
  await page.getByLabel("Adresse email").fill(email);
  await page.getByLabel("Mot de passe", { exact: true }).fill(motDePasse);
  await page.getByRole("button", { name: "Se connecter" }).click();
}

/// Destination post-connexion d'un client.
///
/// ⚠️ **Elle a changé avec T-V3-10**, qui livre l'espace client et porte donc la
/// DoD finale de `US-COMPTE-CONNECTER` §Cas nominal. T-V3-03 avait posé
/// l'accueil en provisoire, refusant de créer une coquille vide pour une route
/// qui n'aurait rien porté (leçon T-T2-16 d'Argo).
const ESPACE_CLIENT = /\/mes-interventions\/a-venir$/;

/// Se déconnecte depuis le menu utilisateur.
///
/// ⚠️ **Un cran de plus depuis T-V3-10.** `US-COMPTE-DECONNECTER` §Contexte
/// place l'action « dans le menu utilisateur (avatar / initiales dans le
/// header) » ; jusque-là le bouton était directement dans la barre. Ce qui est
/// vérifié par les tests qui l'appellent n'a pas bougé d'un pouce : la session
/// se ferme, le cookie disparaît, et l'accès est réellement révoqué.
async function seDeconnecter(page: Page): Promise<void> {
  await page.getByRole("button", { name: /Ouvrir le menu de/ }).click();
  await page.getByRole("menuitem", { name: "Se déconnecter" }).click();
}

test.describe("connexion du client", () => {
  test("dépose le client sur son espace, pas sur un 403", async ({ page }) => {
    // DoD T-V3-03, reportée de T-V3-02 : `AFTER_LOGIN` valait
    // `/admin/parametres` pour tout le monde. Un client fraîchement activé se
    // connectait avec succès et voyait un refus. T-V3-10 remplace la
    // destination provisoire par celle de la SPEC.
    const { email } = await creerClientActive(page, db, "connexion");

    await soumettre(page, email, MOT_DE_PASSE_CLIENT);

    await expect(page).toHaveURL(ESPACE_CLIENT);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  test("pose un cookie de session HttpOnly", async ({ page }) => {
    const { email } = await creerClientActive(page, db, "cookie");

    await soumettre(page, email, MOT_DE_PASSE_CLIENT);
    await expect(page).toHaveURL(ESPACE_CLIENT);

    const session = (await page.context().cookies()).find(
      (c) => c.name === "hch_session",
    );
    expect(session).toBeDefined();
    // ADR-005 v2 : inaccessible à `document.cookie`, jamais en clair sur le
    // réseau, et `lax` pour couper le CSRF en POST cross-site.
    expect(session?.httpOnly).toBe(true);
    expect(session?.sameSite).toBe("Lax");
  });

  test("respecte le `next` posé par le proxy", async ({ page }) => {
    // `src/proxy.ts` redirige un visiteur sans cookie vers
    // `/connexion?next=<chemin demandé>`. La destination initiale doit être
    // rendue après authentification - sinon la personne se reconnecte et
    // recommence sa navigation.
    const { email } = await creerClientActive(page, db, "next");

    await page.goto("/admin/parametres");
    await expect(page).toHaveURL(/\/connexion\?next=/);

    await page.getByLabel("Adresse email").fill(email);
    await page
      .getByLabel("Mot de passe", { exact: true })
      .fill(MOT_DE_PASSE_CLIENT);
    await page.getByRole("button", { name: "Se connecter" }).click();

    // Le client est bien mené à la destination demandée - et c'est le 403 qui
    // l'y attend, pas la page. Le `next` n'est pas une autorisation.
    await expect(page).toHaveURL(/\/admin\/parametres$/);
    await expect(page.getByText(/403|interdit|refus/i).first()).toBeVisible();
  });

  test("refuse un mot de passe faux avec le message générique", async ({
    page,
  }) => {
    const { email } = await creerClientActive(page, db, "faux");

    await soumettre(page, email, "ce-nest-pas-le-bon-mot-de-passe");

    await expect(alerte(page)).toContainText(
      /Identifiants invalides ou compte non activé/i,
    );
    await expect(page).toHaveURL(/\/connexion/);
  });

  /// DoD T-V3-03 : « Bouton “Renvoyer un email
  /// d'activation” sous le formulaire de connexion ».
  ///
  /// Ce qui était couvert : le `href` du lien
  /// (`connexion-view.test.tsx:84`). Ce qui ne l'était pas : que la destination
  /// serve à quelque chose. Une page qui ignorerait `renvoi=1` afficherait
  /// « Lien invalide » et aucun formulaire - le test du `href` resterait vert et
  /// la DoD serait fausse. Or c'est tout l'objet de cette entrée : avant elle,
  /// le formulaire de renvoi n'était atteignable qu'en cliquant un lien EXPIRÉ,
  /// donc en l'ayant encore sous la main, ce qu'on ne peut pas supposer de qui
  /// n'a jamais reçu son email.
  test("mène de la connexion au renvoi d'activation", async ({ page }) => {
    await page.goto("/connexion");

    await page
      .getByRole("link", { name: /Renvoyer un email d'activation/i })
      .click();

    await expect(page).toHaveURL(/\/activation\?renvoi=1$/);
    await expect(page.getByLabel("Adresse email")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Renvoyer un email d'activation/i }),
    ).toBeVisible();
    // Et surtout : pas de « Lien invalide », qui est ce que rend cette page
    // quand elle est atteinte sans jeton ET sans le paramètre.
    await expect(page.getByText(/Lien invalide/i)).toHaveCount(0);
  });
});

test.describe("cloisonnement des rôles", () => {
  test("un client connecté n'atteint pas l'écran d'administration", async ({
    page,
  }) => {
    // PLAN S1 §7.1, deux niveaux : `src/proxy.ts` ne fait qu'un redirect
    // OPTIMISTE sur présence du cookie - il laisse donc passer ce client. Le
    // rempart réel est `requireAdmin()` dans la page, et c'est lui qu'on
    // éprouve ici. Un test qui n'apporterait pas de cookie ne prouverait que
    // le proxy.
    const { email } = await creerClientActive(page, db, "cloisonnement");
    await soumettre(page, email, MOT_DE_PASSE_CLIENT);
    await expect(page).toHaveURL(ESPACE_CLIENT);

    const reponse = await page.goto("/admin/parametres");

    expect(reponse?.status()).toBe(403);
    // Un refus, pas une page vide et pas une redirection (DoD T-J0-05).
    await expect(page.getByText(/403|interdit|refus/i).first()).toBeVisible();
    // Et surtout : rien du contenu protégé ne fuit dans la réponse refusée.
    await expect(
      page.getByRole("button", { name: /Enregistrer/i }),
    ).toHaveCount(0);
  });
});

test.describe("déconnexion", () => {
  test("efface la session et ramène à l'accueil", async ({ page }) => {
    const { email } = await creerClientActive(page, db, "deconnexion");
    await soumettre(page, email, MOT_DE_PASSE_CLIENT);
    await expect(page).toHaveURL(ESPACE_CLIENT);

    await seDeconnecter(page);

    await expect(page).toHaveURL(/\/\?deconnecte=1$/);
    await expect(page.getByRole("status")).toContainText(/déconnecté/i);
    expect(
      (await page.context().cookies()).find((c) => c.name === "hch_session"),
    ).toBeUndefined();
  });

  test("ferme réellement l'accès, pas seulement l'affichage", async ({
    page,
  }) => {
    // `US-COMPTE-DECONNECTER` : « toute nouvelle requête vers un endpoint
    // authentifié renvoie 401 (session absente) ». Ici la route protégée
    // renvoie au formulaire de connexion - c'est le comportement du proxy, et
    // c'est ce qui compte : sans cookie, on ne franchit plus la porte.
    const { email } = await creerClientActive(page, db, "revocation");
    await soumettre(page, email, MOT_DE_PASSE_CLIENT);
    await seDeconnecter(page);
    await expect(page).toHaveURL(/deconnecte=1/);

    await page.goto("/admin/parametres");

    await expect(page).toHaveURL(/\/connexion\?next=/);
  });

  test("reste sans erreur sur une session déjà close", async ({ page }) => {
    // §Cas d'erreur : comportement idempotent. On rejoue la déconnexion depuis
    // l'en-tête d'une page encore affichée alors que le cookie a déjà disparu.
    const { email } = await creerClientActive(page, db, "idempotent");
    await soumettre(page, email, MOT_DE_PASSE_CLIENT);
    await expect(page).toHaveURL(ESPACE_CLIENT);

    await page.context().clearCookies();
    await seDeconnecter(page);

    await expect(page).toHaveURL(/\/\?deconnecte=1$/);
  });
});

test.describe("plafond d'échecs", () => {
  /// 5 échecs par email, puis 10 minutes de blocage ferme (SPEC §298-300
  /// amendée le 2026-08-09, PLAN S4 §11.1). Chaque soumission coûte un bcrypt :
  /// le scénario est volontairement le plus court qui prouve la borne. Ce que
  /// l'amendement change n'est pas visible ici, il faudrait attendre dix
  /// minutes ; c'est `src/lib/rate-limit.test.ts` qui le tient, à l'horloge
  /// injectée.
  async function echouer(page: Page, email: string, fois: number) {
    for (let i = 0; i < fois; i += 1) {
      await soumettre(page, email, `mauvais-mot-de-passe-${i}`);
      await expect(alerte(page)).not.toBeEmpty();
    }
  }

  test("bloque la 6ᵉ tentative et désactive le formulaire", async ({
    page,
  }) => {
    const { email } = await creerClientActive(page, db, "plafond");

    await echouer(page, email, 5);
    await soumettre(page, email, "mauvais-mot-de-passe-6");

    await expect(alerte(page)).toContainText(/Trop de tentatives/i);
    // « bloqué front ET serveur » : le serveur a refusé, et le bouton ne
    // permet plus de marteler.
    await expect(
      page.getByRole("button", { name: "Se connecter" }),
    ).toBeDisabled();
  });

  test("compte aussi pour une adresse qui n'a aucun compte", async ({
    page,
  }) => {
    // DoD T-V3-03, et c'est le cœur du choix d'une table sans clé étrangère
    // (PLAN S4 §11.2). Si le compteur n'existait que pour les comptes réels,
    // « trop de tentatives » dirait qu'une adresse est inscrite - la fuite
    // exactement refermée par le durcissement à temps constant de T-J0-04.
    const inconnu = emailUnique("fantome");

    await echouer(page, inconnu, 5);
    await soumettre(page, inconnu, "mauvais-mot-de-passe-6");

    await expect(alerte(page)).toContainText(/Trop de tentatives/i);
    expect(await db.user.count({ where: { email: inconnu } })).toBe(0);
  });

  test("laisse passer la connexion valide d'une autre adresse", async ({
    page,
  }) => {
    // La fenêtre est portée par la CLÉ, pas par le navigateur ni par l'IP : un
    // plafond global transformerait cinq erreurs de frappe en déni de service
    // pour tout le monde.
    const bloque = emailUnique("voisin");
    await echouer(page, bloque, 5);

    const { email } = await creerClientActive(page, db, "epargne");
    await soumettre(page, email, MOT_DE_PASSE_CLIENT);

    await expect(page).toHaveURL(ESPACE_CLIENT);
  });

  /// Les trois tests ci-dessus prouvent que le
  /// plafond REFUSE ; aucun ne prouve qu'il refuse **le bon mot de passe**.
  ///
  /// C'est pourtant la seule formulation qui distingue un vrai contrôle d'accès
  /// d'un affichage : un plafond implémenté après la vérification du mot de
  /// passe, ou seulement dans le formulaire, laisserait passer celui-ci. Le
  /// blocage « front ET serveur » (SPEC §287) se mesure ici, en soumettant des
  /// identifiants qui marcheraient une minute plus tôt.
  ///
  /// Et il rend visible le coût, qui est réel et assumé : cinq échecs sur une
  /// adresse ferment la connexion à son titulaire pour le quart d'heure. Un
  /// plafond par email l'implique ; la SPEC le demande ainsi.
  test("refuse le bon mot de passe une fois le plafond atteint", async ({
    page,
  }) => {
    const { email } = await creerClientActive(page, db, "verrou");

    await echouer(page, email, 5);
    await soumettre(page, email, MOT_DE_PASSE_CLIENT);

    await expect(alerte(page)).toContainText(/Trop de tentatives/i);
    await expect(page).toHaveURL(/\/connexion/);
    // Aucune session posée : le refus est serveur, pas décoratif.
    expect(
      (await page.context().cookies()).find((c) => c.name === "hch_session"),
    ).toBeUndefined();
  });
});

test.describe("accueil et session - surface publique", () => {
  /// L'accueil est devenu **dynamique** en T-V3-03 :
  /// il lit la session par `getOptionalUser`. C'est une page que la Constitution
  /// §5.1 veut ouverte à tous, et elle exécute désormais du code
  /// d'authentification à chaque visite anonyme. Rien ne le couvrait.

  test("reste servi à un visiteur anonyme, sans en-tête connecté", async ({
    page,
  }) => {
    /// ⚠️ **Oracle repris en T-V3-13** - règle du test rouge, cas 3
    /// (dépendance à un détail d'implémentation invalidé par un changement
    /// légitime). Ce test assertait `getByRole("banner")).toHaveCount(0)` :
    /// à l'écriture, l'accueil ne montait un `<header>` QUE pour une session
    /// ouverte, et l'absence de repère `banner` était donc un proxy fidèle de
    /// « pas d'en-tête connecté ».
    ///
    /// T-V3-13 pose une coquille publique : le `<header>` existe pour tout le
    /// monde, y compris le visiteur anonyme, et il DOIT exister - c'est lui qui
    /// porte la navigation et l'accès à la connexion. Le proxy est devenu faux
    /// sans que l'intention change.
    ///
    /// L'intention est donc réécrite en propre : la page reste servie, et rien
    /// n'y trahit une session ouverte. Vérifié plus fort qu'avant, puisque le
    /// nom de l'utilisateur est maintenant observé lui aussi.
    const reponse = await page.goto("/");

    expect(reponse?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Ouvrir le menu de/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("banner").getByRole("link", { name: "Connexion" }),
    ).toBeVisible();
  });

  test("ne casse pas sur un cookie de session forgé", async ({
    page,
    context,
    baseURL,
  }) => {
    // Le pendant, côté page PUBLIQUE, du test de cookie forgé de
    // `admin-parametres.spec.ts`. Là-bas l'attendu est une redirection ; ici il
    // n'y a rien à protéger, donc l'attendu est un 200 anonyme. Une 500 fermerait
    // la vitrine à quiconque traîne un cookie périmé - et le catalogue des
    // forfaits doit rester joignable sans authentification (Constitution §5.1).
    await context.addCookies([
      {
        name: "hch_session",
        value: "pas.un.jeton",
        url: baseURL ?? "http://localhost:3000",
      },
    ]);

    const reponse = await page.goto("/");

    expect(reponse?.status()).toBe(200);
    // Oracle repris en T-V3-13, même motif que le test d'ouverture de ce bloc :
    // l'en-tête existe désormais pour tout le monde. Ce qui doit rester absent,
    // c'est ce qu'une session ouverte y ferait apparaître.
    await verifierEtatSession(page, false);
  });

  test("retire les marques de session dès que le compte est désactivé en base", async ({
    page,
  }) => {
    // Révocation effective (`findUserById` filtre `isActive`,
    // src/lib/db/queries/auth.ts:255). Le JWT reste valide 7 jours : sans cette
    // relecture, un compte fermé par un administrateur garderait son nom - et
    // son bouton de déconnexion - dans l'en-tête d'une page publique.
    const { email, userId } = await creerClientActive(page, db, "revoque");
    await soumettre(page, email, MOT_DE_PASSE_CLIENT);
    await verifierEtatSession(page, true);

    await db.user.update({
      where: { id: userId },
      data: { isActive: false },
    });

    const reponse = await page.goto("/");

    expect(reponse?.status()).toBe(200);
    await verifierEtatSession(page, false);
  });
});

/// Ce que « l'accueil me traite comme connecté » veut dire depuis T-V3-13.
///
/// Jusque-là, l'oracle des trois tests ci-dessus était `getByRole("banner")` :
/// l'accueil ne montait un `<header>` QUE pour une session ouverte, l'absence de
/// repère `banner` était donc un proxy fidèle. La coquille publique de T-V3-13
/// pose cet en-tête pour tout le monde - et elle le doit, c'est lui qui porte la
/// navigation et l'accès à la connexion. Le proxy est devenu faux sans que
/// l'intention change (règle du test rouge, cas 3).
///
/// L'intention est donc nommée ici plutôt que réécrite trois fois : est
/// considéré comme connecté un visiteur dont l'en-tête porte le menu
/// utilisateur, et à qui il ne propose plus de se connecter.
///
/// ⚠️ **Second déplacement d'oracle, T-V3-10.** Le marqueur était le bouton
/// « Se déconnecter » ; `US-COMPTE-DECONNECTER` §Contexte le place désormais
/// dans le menu utilisateur, qui n'existe dans le DOM qu'une fois ouvert. Le
/// déclencheur du menu est le marqueur équivalent, et il porte le nom de la
/// personne — donc un signal plus fort que le précédent, pas plus faible.
///
/// Assertions `toHaveCount` et non un `count()` comparé après coup : les
/// premières réessaient jusqu'au délai imparti, la seconde photographie le DOM
/// une fois et produit un test instable au premier rendu différé.
async function verifierEtatSession(page: Page, connecte: boolean) {
  const enTete = page.getByRole("banner");

  await expect(
    enTete.getByRole("button", { name: /Ouvrir le menu de/ }),
  ).toHaveCount(connecte ? 1 : 0);
  await expect(enTete.getByRole("link", { name: "Connexion" })).toHaveCount(
    connecte ? 0 : 1,
  );
}

/// `logout-button.tsx:8-13` affirme que le
/// `<form action={…}>` « part en POST que React ait hydraté ou non », et en fait
/// le motif de ne pas écrire un `onClick`. L'affirmation n'était vérifiée nulle
/// part - or c'est exactement le défaut payé en T-J0-04 sur le formulaire de
/// connexion, et l'enjeu est plus lourd ici : une déconnexion décorative sur un
/// poste partagé laisse la session ouverte à la personne suivante, qui croit
/// que le bouton a fait son office.
///
/// Le compte est créé dans le contexte ORDINAIRE, puis la connexion et la
/// déconnexion sont rejouées dans un second contexte sans JavaScript. Un
/// `test.use({ javaScriptEnabled: false })` sur tout le scénario ferait passer
/// l'inscription par la même contrainte, et un échec là-bas se lirait ici comme
/// un défaut de la déconnexion.
test("la déconnexion ferme la session sans hydratation", async ({
  page,
  browser,
  baseURL,
}) => {
  const { email } = await creerClientActive(page, db, "sansjs");

  // `browser.newContext()` n'hérite RIEN du bloc `use` de la configuration :
  // sans ce `baseURL` explicite, les navigations relatives échouent.
  const contexte = await browser.newContext({
    javaScriptEnabled: false,
    ...(baseURL ? { baseURL } : {}),
  });
  const sansJs = await contexte.newPage();

  await sansJs.goto("/connexion");
  await sansJs.getByLabel("Adresse email").fill(email);
  await sansJs
    .getByLabel("Mot de passe", { exact: true })
    .fill(MOT_DE_PASSE_CLIENT);
  await sansJs.getByRole("button", { name: "Se connecter" }).click();
  await expect(sansJs).toHaveURL(ESPACE_CLIENT);

  // ⚠️ **Ce que ce clic éprouve a changé de nature avec T-V3-10, et c'est
  // pour cela que le test n'a pas été touché ici.** La déconnexion vit
  // désormais dans un menu déroulant Radix, qui ne s'ouvre pas sans
  // hydratation : livrée telle quelle, elle aurait été **inatteignable** sur
  // cette page-ci, et ce test serait passé au rouge en disant exactement ce
  // qu'il fallait entendre. `src/components/layouts/site-header.tsx` porte donc
  // un repli `<noscript>`, dont le contenu n'est rendu que lorsque le script
  // est absent. Ce clic est ce qui prouve que le repli existe et fonctionne.
  await sansJs.getByRole("button", { name: "Se déconnecter" }).click();

  await expect(sansJs).toHaveURL(/\/\?deconnecte=1$/);
  expect(
    (await contexte.cookies()).find((c) => c.name === "hch_session"),
  ).toBeUndefined();

  await contexte.close();
});

test.describe("accessibilité outillée", () => {
  /// `@axe-core/playwright` sur `GP-01` - DoD T-V3-03, reportée de T-V3-02.
  ///
  /// Ce que ce scan apporte par rapport à `jest-axe` : le **contraste de
  /// texte** (WCAG 1.4.3), qu'axe-core ne calcule pas en jsdom faute de moteur
  /// de rendu - la règle y sort en `incomplete` et ne compte donc pas comme
  /// violation. C'est le seul critère AA que le passage au navigateur ajoute.
  ///
  /// ⚠️ Ce qu'il n'apporte PAS, et qu'il ne faut pas lui faire dire - vérifié
  /// règle par règle : **WCAG 1.4.11** (contraste
  /// non-textuel) et **WCAG 2.4.7** (focus visible) ne correspondent à aucune
  /// règle axe-core sous ces tags. Ces tests verts ne disent donc rien de ces
  /// deux critères, sur l'écran que la SPEC §6.3.2 est seule à classer AA.
  ///
  /// ⚠️ Ce commentaire renvoyait à « la bordure d'input à 1,06:1 arbitrée en
  /// T-V3-02 » comme à une note ouverte que la déclaration RGAA assumerait. La
  /// revue T-B1-02 a rendu `border-input` à la primitive le 2026-11-10, soit
  /// 3,45:1 : la non-conformité a quitté la déclaration, et 1.4.11 est mesuré
  /// au navigateur par `tests/e2e/pages-legales.spec.ts`, qui rougit dans les
  /// deux sens. 2.4.7, lui, n'a toujours aucune barrière.
  ///
  /// `wcag21a` / `wcag21aa` inclus : le RGAA 4.1 transpose WCAG **2.1**, et les
  /// seuls tags `wcag2*` laisseraient hors du champ `autocomplete-valid`, qui
  /// porte précisément sur un formulaire d'identification.
  const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

  test("la page de connexion ne présente aucune violation", async ({
    page,
  }) => {
    await page.goto("/connexion");

    const resultats = await new AxeBuilder({ page }).withTags(TAGS).analyze();

    expect(resultats.violations).toEqual([]);
  });

  test("la page d'inscription ne présente aucune violation", async ({
    page,
  }) => {
    // Jamais auditée au navigateur jusqu'ici : T-V3-02 n'avait que `jest-axe`,
    // aveugle au contraste. C'est l'autre moitié du point d'entrée AA.
    await page.goto("/inscription");

    const resultats = await new AxeBuilder({ page }).withTags(TAGS).analyze();

    expect(resultats.violations).toEqual([]);
  });

  test("le formulaire en erreur ne présente aucune violation", async ({
    page,
  }) => {
    // L'état d'erreur porte ses propres exigences AA - région live annoncée,
    // focus déplacé, message associé - et c'est l'état que personne n'audite.
    await soumettre(page, emailUnique("axe-erreur"), "mauvais-mot-de-passe");
    await expect(alerte(page)).not.toBeEmpty();

    const resultats = await new AxeBuilder({ page }).withTags(TAGS).analyze();

    expect(resultats.violations).toEqual([]);
  });

  /// Le parcours de T-V3-03 ne s'arrête pas au
  /// formulaire : il **atterrit** quelque part, et cet écran d'arrivée est une
  /// surface neuve - l'accueil porteur d'`AppHeader`, avec son repère `banner`,
  /// son lien de marque et son bouton de déconnexion. Aucun des deux états
  /// n'était audité, alors que la sortie de session est le dernier écran du
  /// golden path.

  test("l'accueil connecté ne présente aucune violation", async ({ page }) => {
    const { email } = await creerClientActive(page, db, "axe-accueil");
    await soumettre(page, email, MOT_DE_PASSE_CLIENT);
    await expect(page.getByRole("banner")).toBeVisible();

    const resultats = await new AxeBuilder({ page }).withTags(TAGS).analyze();

    expect(resultats.violations).toEqual([]);
  });

  test("la confirmation de déconnexion ne présente aucune violation", async ({
    page,
  }) => {
    // `US-COMPTE-DECONNECTER` §Cas nominal impose un message de confirmation.
    // Il est rendu dans un `role="status"` : la région doit rester annonçable
    // et ne pas entrer en concurrence avec un autre repère live de la page.
    const { email } = await creerClientActive(page, db, "axe-sortie");
    await soumettre(page, email, MOT_DE_PASSE_CLIENT);
    await seDeconnecter(page);
    await expect(page.getByRole("status")).toContainText(/déconnecté/i);

    const resultats = await new AxeBuilder({ page }).withTags(TAGS).analyze();

    expect(resultats.violations).toEqual([]);
  });
});
