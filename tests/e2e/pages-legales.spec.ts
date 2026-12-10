import AxeBuilder from "@axe-core/playwright";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";

/// Les trois pages d'`US-RGPD` - T-V3-12, écran **C13**.
///
/// Elles sont des Server Components **asynchrones** : elles lisent l'identité de
/// la société en base, et RTL ne les déroule pas (ADR-014 : async Server
/// Components → E2E uniquement). Ce fichier est donc leur SEULE couverture de
/// rendu, et le seul endroit où axe-core les voit dans un vrai navigateur - où
/// il calcule les contrastes, ce que `jest-axe` en jsdom ne fait jamais.
///
/// Trois propriétés qu'aucun test unitaire ne peut porter :
///
///   · les trois routes répondent **sans session**, `US-RGPD` §Critères. Elles
///     ont répondu 404 depuis T-V3-13, qui posait les liens du pied de page ;
///   · le contenu vient d'`app_settings`, pas de constantes : les mentions
///     légales doivent être exactes, et c'est l'administrateur qui les tient ;
///   · le pied de page mène réellement aux trois, sur toutes les pages.

let db: PrismaClient;

const PAGES = [
  { chemin: "/mentions-legales", titre: "Mentions légales" },
  {
    chemin: "/politique-confidentialite",
    titre: "Politique de confidentialité",
  },
  { chemin: "/accessibilite", titre: "Déclaration d'accessibilité" },
] as const;

test.beforeAll(async () => {
  db = new PrismaClient();
});

test.afterAll(async () => {
  await db.$disconnect();
});

test.describe("Pages légales - accessibles à tous", () => {
  for (const page_ of PAGES) {
    test(`${page_.chemin} répond sans session`, async ({ page }) => {
      const reponse = await page.goto(page_.chemin);

      expect(reponse?.status()).toBe(200);
      // L'URL n'a pas bougé : aucune redirection vers `/connexion`. C'est ce que
      // `src/proxy.ts` garantit en ne matchant pas ces chemins, et c'est
      // vérifié plutôt que supposé.
      await expect(page).toHaveURL(new RegExp(`${page_.chemin}$`));
      await expect(
        page.getByRole("heading", { level: 1, name: page_.titre }),
      ).toBeVisible();
      // L'en-tête propose de se connecter : la session est bien absente.
      await expect(
        page.getByRole("banner").getByRole("link", { name: /Connexion/i }),
      ).toBeVisible();
    });
  }

  test("le pied de page mène aux trois pages", async ({ page }) => {
    await page.goto("/");

    const pied = page.getByRole("contentinfo");
    for (const page_ of PAGES) {
      await expect(
        pied.getByRole("link", { name: LIBELLE_PIED[page_.chemin] }),
      ).toHaveAttribute("href", page_.chemin);
    }
  });

  test("la barre des pages légales marque la page courante", async ({
    page,
  }) => {
    await page.goto("/accessibilite");

    const barre = page.getByRole("navigation", { name: "Pages légales" });
    await expect(
      barre.getByRole("link", { name: "Accessibilité" }),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      barre.getByRole("link", { name: "Mentions légales" }),
    ).not.toHaveAttribute("aria-current", "page");
  });

  test("aucune page de conditions générales de vente n'est proposée", async ({
    page,
  }) => {
    // La maquette C13 nomme son troisième onglet « Conditions Générales de
    // Vente ». Le triplet de PLAN S4 §4.2 fait foi : la troisième page est la
    // déclaration RGAA, et la case « J'accepte les CGV » de C5 et C6 n'a pas
    // été portée non plus.
    await page.goto("/mentions-legales");

    await expect(page.getByText(/conditions générales/i)).toHaveCount(0);
  });
});

test.describe("Mentions légales - l'hébergeur (LCEN)", () => {
  test("nomme l'hébergeur avec sa raison sociale, son RCS et son siège", async ({
    page,
  }) => {
    // Valeurs relevées sur la source officielle d'OVH, matérialisée dans
    // `docs/external/ovh-mentions-legales.md` (T-B1-08). Le téléphone manque
    // à cette source, il n'est donc pas asserté.
    await page.goto("/mentions-legales");

    const hebergement = page.getByRole("region", {
      name: "Article 2 : hébergement",
    });
    await expect(
      hebergement.getByText(/^OVH SAS, au capital de 50 000 000 €$/),
    ).toBeVisible();
    await expect(
      hebergement.getByText(/RCS Lille Métropole 424 761 419/),
    ).toBeVisible();
    await expect(
      hebergement.getByText(/2 rue Kellermann, 59100 Roubaix, France/),
    ).toBeVisible();
  });
});

test.describe("Mentions légales - le contenu vient de la base", () => {
  test("affiche la raison sociale et le SIRET tenus par l'administrateur", async ({
    page,
  }) => {
    const reglages = await db.appSetting.findMany({
      where: { key: { in: ["company.name", "company.siret"] } },
      select: { key: true, value: true },
    });
    const parCle = new Map(reglages.map((r) => [r.key, r.value]));

    await page.goto("/mentions-legales");

    // Oracle lu EN BASE, pas recopié : une valeur en dur ici rendrait le test
    // vert le jour où la page cesserait de lire `app_settings`.
    //
    // ⚠️ Porté sur l'**article 1** et non sur la page entière depuis le
    // 2026-08-12 : le rappel d'éditeur ajouté au pied de la coquille (écart E1
    //) affiche les mêmes valeurs, et le mode strict
    // de Playwright en résolvait deux. La propriété visée reste la même, et
    // elle est même mieux localisée qu'avant.
    const editeur = page.getByRole("region", {
      name: "Article 1 : éditeur du site",
    });
    await expect(
      editeur.getByText(parCle.get("company.name") ?? ""),
    ).toBeVisible();
    await expect(
      editeur.getByText(parCle.get("company.siret") ?? ""),
    ).toBeVisible();
  });

  test("explique l'absence de bannière cookies", async ({ page }) => {
    await page.goto("/mentions-legales");

    await expect(page.getByText("Zéro bannière cookies")).toBeVisible();
    // Aucune bannière de consentement ne doit apparaître, sur aucune page :
    // c'est la décision de PLAN S4 §4.1, et l'écran est sa seule preuve.
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});

test.describe("Politique de confidentialité - ce qu'elle déclare", () => {
  test("nomme les quatre destinataires réels", async ({ page }) => {
    await page.goto("/politique-confidentialite");

    const destinataires = page.getByRole("region", { name: "Destinataires" });
    await expect(destinataires).toContainText("OVH");
    // La BAN, que PLAN S4 §4.2 ne listait pas : `verifierAdresse` lui transmet
    // l'adresse saisie.
    await expect(destinataires).toContainText("Base Adresse Nationale");
    // Google au titre du TRANSPORT EMAIL (ADR-017).
    await expect(destinataires).toContainText("Google LLC");
    await expect(destinataires).toContainText("Data Privacy Framework");

    // ⚠️ **Oracle inversé par T-V2-01** (règle du test rouge, cas 3 : il disait
    // vrai jusqu'à ce que le produit change). Il exigeait l'ABSENCE de « Maps »,
    // ce qui était juste sous ADR-015 v2 : la cartographie avait quitté le
    // parcours client le 2026-08-08. Le cadrage du plancher V2 (D5) a rétabli
    // une carte Maps JS sur l'écran T1, la tournée du technicien, cas dont
    // l'ADR ne disait rien. Le transfert doit donc être déclaré, et c'est
    // exactement ce que la DoD case 14 exige : « si la carte part, la mention
    // part avec elle », donc si la carte revient, la mention revient.
    await expect(destinataires).toContainText("Google Maps");
    // Le fond de carte, PAS le géocodage : celui-ci passe par la BAN, service
    // public français, sans clé et sans transfert hors UE.
    await expect(destinataires).not.toContainText("géocodage");
  });

  test("déclare l'adresse IP du géocodage, sa finalité et sa durée", async ({
    page,
  }) => {
    // T-B1-08 : `verifierAdresse` est plafonnée par IP, et la clé du quota
    // garde cette IP jusqu'à la purge des 24 h. Une donnée stockée et non
    // déclarée est une omission de l'article 13 du RGPD.
    await page.goto("/politique-confidentialite");

    await expect(
      page.getByRole("region", { name: "Données collectées" }),
    ).toContainText("l'adresse IP de votre connexion");
    await expect(
      page.getByRole("region", { name: "Finalités et base légale" }),
    ).toContainText("Prévenir les abus du service de vérification d'adresse");
    const conservation = page.getByRole("region", {
      name: "Durées de conservation",
    });
    await expect(conservation).toContainText("adresse IP");
    await expect(conservation).toContainText("24 heures");
    // La purge n'est pas planifiée : promettre un « au plus tard » serait
    // sur-déclarer ce que le code garantit.
    await expect(conservation).not.toContainText(/au plus tard/i);
  });

  test("mène à la suppression de compte depuis la section Vos droits", async ({
    page,
  }) => {
    await page.goto("/politique-confidentialite");

    // Second point d'entrée nommé par `US-COMPTE-SUPPRIMER` §Cas nominal, et
    // celui qui rend le droit à l'oubli atteignable même si l'écran C12
    // n'est jamais livré.
    await expect(
      page.getByRole("link", { name: "Supprimer mon compte" }),
    ).toHaveAttribute("href", "/mon-compte/supprimer");
  });

  test("dit comment exercer les droits que le produit n'outille pas", async ({
    page,
  }) => {
    await page.goto("/politique-confidentialite");

    const droits = page.getByRole("region", { name: "Vos droits" });
    // Un droit déclaré sans chemin pour l'exercer est pire que le silence : la
    // portabilité est annoncée, elle n'a pas d'écran, l'adresse de contact est
    // donc obligatoire.
    await expect(droits).toContainText("portabilité");
    await expect(droits.getByRole("link", { name: /@/ })).toBeVisible();
  });

  test("ne promet pas la disparition des données", async ({ page }) => {
    await page.goto("/politique-confidentialite");

    // PLAN S4 §4.4 : « pas de "votre compte disparaît pour de bon" qui
    // exposerait à un rappel CNIL ». L'opération est une pseudonymisation, et
    // c'est ce mot-là qui doit apparaître.
    await expect(page.getByText(/pseudonymis/i).first()).toBeVisible();

    // ⚠️ **La moitié manquante de cet oracle** en
    // PR #39 : il vérifiait la PRÉSENCE de « pseudonymis », jamais l'ABSENCE
    // d'une promesse de disparition, alors que son nom promet l'inverse. Les
    // trois formules ci-dessous sont exactement celles que S4 §4.4 interdit.
    const droits = page.getByRole("region", { name: "Vos droits" });
    await expect(droits).not.toContainText(/disparaî/i);
    await expect(droits).not.toContainText(/définitivement effacé/i);
    await expect(droits).not.toContainText(/pour de bon/i);
  });

  test("déclare que les données conservées restent ré-identifiables", async ({
    page,
  }) => {
    await page.goto("/politique-confidentialite");

    // PLAN S2 §T6 : le maintien des clés étrangères vers `interventions` et
    // `payments` rend la personne identifiable par recoupement, et c'est ce qui
    // fait de l'opération une PSEUDONYMISATION et non une anonymisation. S4
    // §4.4 ne le disait pas, les deux sections du PLAN se contredisaient depuis
    // le 2026-07-29, et le produit se taisait.
    //
    // L'assertion porte sur la phrase elle-même : elle échoue si on la retire,
    // ce que ne faisait aucun oracle de la PR #39.
    const droits = page.getByRole("region", { name: "Vos droits" });
    await expect(droits).toContainText(/identifier par recoupement/i);
    // La ré-identification doit être annoncée POSSIBLE, pas hypothétique : une
    // formule qui l'adoucirait viderait la déclaration de son objet.
    await expect(droits).not.toContainText(
      /théoriquement|improbable|peu probable/i,
    );
  });

  test("déclare que la commune des adresses est conservée", async ({
    page,
  }) => {
    await page.goto("/politique-confidentialite");

    // `addresses.city_id` pointe vers une table partagée que la pseudonymisation
    // ne touche pas, volontairement. L'énumération de ce qui est effacé se lit
    // comme exhaustive tant que l'exception n'y figure pas.
    await expect(
      page.getByRole("region", { name: "Vos droits" }),
    ).toContainText(/commune/i);
  });
});

test.describe("Déclaration d'accessibilité", () => {
  test("déclare la conformité partielle et nomme la non-conformité connue", async ({
    page,
  }) => {
    await page.goto("/accessibilite");

    await expect(page.getByText(/partiellement conforme/i)).toBeVisible();
    // ⚠️ Attendait les chiffres de la bordure des champs (1,11:1 et 1,05:1) et
    // le critère 1.4.11. La revue T-B1-02 a rendu `border-input` à la
    // primitive, donc cette non-conformité a été RETIRÉE de la déclaration et
    // ces trois oracles figeaient un état disparu. Ce qui garde désormais le
    // couple mesure / déclaration est le describe « ne peuvent pas diverger »
    // ci-dessous, qui le fait dans les deux sens.
    //
    // Reste ici la non-conformité qui subsiste, et qui n'a rien à voir avec le
    // contraste : les deux commandes qui dépendent de JavaScript.
    const nonConformites = page.getByRole("region", {
      name: "Contenus non accessibles",
    });
    await expect(nonConformites).toContainText("Sans JavaScript");
    await expect(nonConformites).toContainText("2.4.7");
  });

  test("porte les voies de recours", async ({ page }) => {
    await page.goto("/accessibilite");

    await expect(page.getByText(/Défenseur des droits/i).first()).toBeVisible();
  });
});

/// Une déclaration de conformité partielle est le seul endroit du produit où un
/// chiffre engage l'éditeur devant un tiers, et c'est le seul qu'aucune barrière
/// ne recalcule : ni `jest-axe` (aucun contraste en jsdom) ni
/// `@axe-core/playwright` (aucune règle axe ne couvre WCAG 1.4.11).
///
/// ⚠️ **Refondu à la revue T-B1-02, parce que le couple de tests d'avant pouvait
/// rester VERT À TORT.** Il mesurait la non-conformité et comparait le chiffre
/// publié aux **tokens**. Or la correction n'a pas déplacé un token : elle a
/// changé la classe appliquée, `border-transparent` devenant `border-input`. Les
/// deux aplats de fond lus par l'ancien helper étant inchangés, l'oracle de
/// cohérence serait resté satisfait alors que la déclaration venait de devenir
/// fausse par excès. Un oracle qui ne regarde pas la grandeur qui bouge ne garde
/// rien.
///
/// Ce qui est gardé ici n'est donc plus un chiffre, c'est **l'accord entre la
/// mesure et la déclaration**, dans les deux sens. Il survit à un futur
/// renversement de l'arbitrage : si la bordure repart, le second test exige que
/// la non-conformité revienne à l'écrit.
test.describe("Déclaration d'accessibilité - mesure et déclaration ne peuvent pas diverger", () => {
  /// Ce qui délimite le champ à l'écran, et la première surface opaque derrière
  /// lui. Quand les quatre côtés sont peints, la limite est la bordure ; quand
  /// elle est `transparent`, il ne reste que l'aplat de fond du champ. Le
  /// helper rend les deux, donc il reste juste dans les deux régimes.
  async function limiteDuChamp(page: import("@playwright/test").Page) {
    return page.evaluate(() => {
      const opaque = (couleur: string) =>
        couleur !== "transparent" && !couleur.startsWith("rgba(0, 0, 0, 0)");

      const champ = document.querySelector('[data-slot="input"]');
      if (!champ) throw new Error("aucun champ de saisie sur cette page");

      let surface: Element | null = champ.parentElement;
      while (surface && !opaque(getComputedStyle(surface).backgroundColor)) {
        surface = surface.parentElement;
      }
      // ⚠️ Ce helper repliait ici sur `rgb(255, 255, 255)` quand la remontée
      // n'aboutissait pas. Relevé par l'agent testeur (T4) : le blanc est la
      // surface la PLUS FAVORABLE au token `--input` (3,62:1, contre 3,45:1
      // sur `--background` et 3,29:1 sur `--secondary`), donc l'oracle
      // supposait la réponse qui l'arrange faute de mesure. Il échoue
      // désormais. Code mort tant que `body` porte `bg-background`, et c'est
      // justement pourquoi personne ne l'aurait vu s'armer.
      if (!surface) {
        throw new Error(
          "aucune surface opaque derrière le champ : le contraste de sa " +
            "bordure ne peut pas être mesuré",
        );
      }

      const style = getComputedStyle(champ);
      const cotes = ["top", "right", "bottom", "left"].map((cote) => {
        const couleur = style.getPropertyValue(`border-${cote}-color`);
        const largeur = Number.parseFloat(
          style.getPropertyValue(`border-${cote}-width`),
        );
        return {
          cote,
          couleur,
          largeur,
          peint: largeur > 0 && opaque(couleur),
        };
      });

      const bordurePeinte = cotes.every((c) => c.peint);
      const premier = cotes.find((c) => c.peint);

      return {
        cotes,
        bordurePeinte,
        // ADR-012 §D4 parle des QUATRE côtés : une bordure partielle ne borne
        // pas le champ, donc elle ne compte pas comme sa limite.
        limite:
          bordurePeinte && premier ? premier.couleur : style.backgroundColor,
        surface: getComputedStyle(surface).backgroundColor,
      };
    });
  }

  test("les quatre côtés de la bordure tiennent le 3:1 de RGAA 1.4.11", async ({
    page,
  }) => {
    await page.goto("/connexion");

    const { cotes, surface } = await limiteDuChamp(page);

    // L'écran de connexion est le seul que la SPEC §6.3.2 classe AA, et
    // 1.4.11 est un critère AA : c'est la surface où ce test compte le plus.
    expect(
      cotes.filter((c) => !c.peint).map((c) => c.cote),
      "côtés sans bordure peinte au repos",
    ).toEqual([]);

    for (const cote of cotes) {
      const mesure = ratioContraste(cote.couleur, surface);
      expect(
        mesure,
        `côté ${cote.cote} : ${mesure.toFixed(2)}:1 entre ${cote.couleur} et ${surface}`,
      ).toBeGreaterThanOrEqual(3);
    }
  });

  test("la déclaration ne nomme le contraste des champs que si la mesure le trouve", async ({
    page,
  }) => {
    await page.goto("/connexion");

    const { limite, surface, bordurePeinte } = await limiteDuChamp(page);
    const mesure = ratioContraste(limite, surface);
    const conforme = mesure >= 3;

    await page.goto("/accessibilite");
    // ⚠️ Cet oracle cherchait un LIBELLÉ dans la prose de la déclaration,
    // `/champs? (de saisie|de formulaire)/i`. L'agent testeur l'a contourné
    // par injection, dans les deux sens : « zones de saisie » et « champs du
    // formulaire de connexion » le laissaient vert sur une sur-déclaration, et
    // une non-conformité réelle redéclarée avec d'autres mots l'aurait fait
    // rougir à tort. Les non-conformités de la page sont désormais une donnée
    // indexée par critère, et c'est le critère qu'on interroge : un numéro ne
    // se reformule pas.
    const nomme = (await page.locator('[data-critere*="1.4.11"]').count()) > 0;

    // Le seul oracle qui ne peut pas être vert à tort : il compare l'état
    // MESURÉ du produit à ce que la page DÉCLARE, et il rougit dans les deux
    // sens. Non-conformité réelle et non déclarée, ou déclarée et disparue,
    // sont deux fautes symétriques pour un document opposable.
    expect(
      nomme,
      `limite ${bordurePeinte ? "bordée" : "sans bordure"} mesurée à ` +
        `${mesure.toFixed(2)}:1 contre ${surface} : la déclaration ` +
        `${conforme ? "ne doit plus" : "doit"} nommer le contraste des champs`,
    ).toBe(!conforme);
  });

  /// ⚠️ **Ajouté par l'agent testeur à la vérification du lot T-B1-02.** Les
  /// deux tests ci-dessus ne mesurent qu'un seul champ, le premier de
  /// `/connexion`. Trois régimes leur échappent, et ce test en ferme deux :
  ///
  ///   · `Input` est une primitive partagée, et un écran peut écraser sa
  ///     bordure par son `className` - `cn()` fait gagner le dernier. Un
  ///     `border-0` existe déjà ailleurs dans le dépôt ;
  ///   · une page du périmètre déclaré pose ses champs sur une autre surface
  ///     que la carte blanche de `/connexion`, et le ratio y est plus faible.
  ///
  /// Le troisième reste ouvert : les écrans sous session ne sont pas mesurés
  /// ici. `/inscription` est le second écran que la SPEC §6.3.2 classe AA, et
  /// le seul autre du périmètre à porter des champs sans session.
  ///
  /// Deux écarts volontaires avec le helper `limiteDuChamp` : ce test mesure
  /// TOUS les champs de la page, et il échoue au lieu de supposer du blanc
  /// quand aucune surface opaque ne se trouve derrière - supposer du blanc
  /// retient la valeur la plus favorable au token `--input`.
  for (const chemin of ["/connexion", "/inscription"] as const) {
    test(`tous les champs de ${chemin} tiennent le 3:1 de RGAA 1.4.11`, async ({
      page,
    }) => {
      await page.goto(chemin);

      const champs = await page.evaluate(() => {
        const opaque = (couleur: string) =>
          couleur !== "transparent" && !couleur.startsWith("rgba(0, 0, 0, 0)");

        return Array.from(document.querySelectorAll('[data-slot="input"]')).map(
          (champ, rang) => {
            let aieul: Element | null = champ.parentElement;
            while (aieul && !opaque(getComputedStyle(aieul).backgroundColor)) {
              aieul = aieul.parentElement;
            }

            const style = getComputedStyle(champ);
            return {
              // De quoi situer le champ fautif dans le rapport d'échec : un rang
              // seul n'aide pas à le retrouver dans le formulaire.
              repere:
                champ.getAttribute("name") ??
                champ.getAttribute("id") ??
                `#${rang}`,
              surface: aieul ? getComputedStyle(aieul).backgroundColor : null,
              cotes: ["top", "right", "bottom", "left"].map((cote) => {
                const couleur = style.getPropertyValue(`border-${cote}-color`);
                const largeur = Number.parseFloat(
                  style.getPropertyValue(`border-${cote}-width`),
                );
                // `peint` et non `largeur > 0` : `border-transparent` garde sa
                // largeur, et `luminance()` lit `rgba(0, 0, 0, 0)` comme du NOIR
                // OPAQUE, donc 21:1. Sans ce filtre le test est vert sur le
                // régime même qu'il doit attraper - vérifié par exécution.
                return {
                  cote,
                  couleur,
                  largeur,
                  peint: largeur > 0 && opaque(couleur),
                };
              }),
            };
          },
        );
      });

      expect(
        champs.length,
        `aucun champ de saisie sur ${chemin}`,
      ).toBeGreaterThan(0);

      for (const champ of champs) {
        expect(
          champ.surface,
          `aucune surface opaque derrière le champ ${champ.repere} : le ` +
            "contraste de sa bordure n'est pas mesurable",
        ).not.toBeNull();

        for (const cote of champ.cotes) {
          expect(
            cote.peint,
            `champ ${champ.repere}, côté ${cote.cote} sans bordure peinte au ` +
              `repos : ${cote.largeur}px de ${cote.couleur}`,
          ).toBe(true);

          const mesure = ratioContraste(cote.couleur, champ.surface as string);
          expect(
            mesure,
            `champ ${champ.repere}, côté ${cote.cote} : ${mesure.toFixed(2)}:1 ` +
              `entre ${cote.couleur} et ${champ.surface}`,
          ).toBeGreaterThanOrEqual(3);
        }
      }
    });
  }
});

/// Ratio de contraste WCAG 2.1, formule des Techniques G17/G18. Écrit ici plutôt
/// qu'emprunté : axe-core l'implémente mais ne l'expose pas, et aucune de ses
/// règles ne porte sur 1.4.11.
function ratioContraste(premiere: string, seconde: string): number {
  const [claire, sombre] = [luminance(premiere), luminance(seconde)].sort(
    (a, b) => b - a,
  ) as [number, number];
  return (claire + 0.05) / (sombre + 0.05);
}

function luminance(couleur: string): number {
  const valeurs = couleur.match(/[\d.]+/g)?.map(Number);
  if (!valeurs || valeurs.length < 3) {
    throw new Error(`couleur illisible : ${couleur}`);
  }

  // ⚠️ **Le canal alpha était ignoré**, relevé par l'agent testeur (T5) : seuls
  // les trois premiers nombres étaient lus, donc `rgba(0, 0, 0, 0)` se lisait
  // comme du NOIR OPAQUE et rendait 21:1. L'agent l'a payé sur son propre
  // test, vert sous `border-transparent`, le régime même qu'il devait
  // attraper. Composer une couche semi-transparente sur son fond demanderait
  // de connaître ce fond : cette formule n'a pas cette information, donc elle
  // refuse plutôt que de calculer sur les mauvais canaux. Non atteignable
  // aujourd'hui en thème clair, et c'est exactement le genre de filet qui ne
  // sert qu'une fois, le jour où `bg-input/30` ou `bg-transparent` arrive sur
  // la surface mesurée.
  const alpha = valeurs[3];
  if (alpha !== undefined && alpha < 1) {
    throw new Error(
      `couleur non opaque : ${couleur}. Le ratio WCAG se calcule entre deux ` +
        "aplats opaques, pas sur une couche à composer.",
    );
  }

  const canaux = valeurs.slice(0, 3);

  const [rouge, vert, bleu] = canaux.map((canal) => {
    const normalise = canal / 255;
    return normalise <= 0.03928
      ? normalise / 12.92
      : ((normalise + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];

  return 0.2126 * rouge + 0.7152 * vert + 0.0722 * bleu;
}

test.describe("Pages légales - accessibilité au navigateur", () => {
  for (const page_ of PAGES) {
    test(`${page_.chemin} ne présente aucune violation en 1440 px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(page_.chemin);

      const resultats = await new AxeBuilder({ page }).analyze();

      expect(resultats.violations.filter((v) => v.impact !== "minor")).toEqual(
        [],
      );
    });

    test(`${page_.chemin} ne présente aucune violation en 375 px`, async ({
      page,
    }) => {
      // Le parcours client est mobile-first (règle 2 du portage), et le
      // sommaire disparaît sous `md` : la structure de titres change, elle doit
      // être auditée dans les deux largeurs.
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto(page_.chemin);

      const resultats = await new AxeBuilder({ page }).analyze();

      expect(resultats.violations.filter((v) => v.impact !== "minor")).toEqual(
        [],
      );
    });
  }
});

/// Le pied de page nomme la politique « Politique de confidentialité », comme
/// la barre ; le titre de la page d'accessibilité, lui, est plus long que son
/// lien.
const LIBELLE_PIED: Record<string, string> = {
  "/mentions-legales": "Mentions légales",
  "/politique-confidentialite": "Politique de confidentialité",
  "/accessibilite": "Accessibilité",
};
