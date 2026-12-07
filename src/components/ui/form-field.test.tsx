// Pièce « champs » du patron d'administration, créée sur le constat F1 de la
// session vérificatrice : la DoD 8 de T-B1-01 en nomme trois (tableau, champs,
// aide à l'audit) et il n'y en avait que deux. Le triplet label plus contrôle
// plus message d'erreur était recopié quatre fois dans un seul formulaire.
//
// Ce que ces tests figent est exactement ce que la duplication menaçait :
// le câblage `aria-invalid` / `aria-describedby`. Onze écrans vont en hériter,
// et une copie qui perd un attribut ne casse rien de visible - elle rend juste
// le champ muet au lecteur d'écran.
import { axe } from "jest-axe";
import type { ComponentProps } from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

import { ChampSelection, ChampTexte, ChampZoneTexte } from "./form-field";

describe("ChampTexte, étiquetage", () => {
  it("lie le label au contrôle par son `id`", () => {
    render(<ChampTexte id="label" libelle="Nom du forfait" erreurs={[]} />);

    expect(screen.getByLabelText("Nom du forfait")).toBeInTheDocument();
  });

  it("répand les props de saisie sur le contrôle", () => {
    render(
      <ChampTexte
        id="price"
        libelle="Prix TTC"
        erreurs={[]}
        name="price"
        inputMode="decimal"
        defaultValue="85.00"
        required
      />,
    );

    const champ = screen.getByLabelText("Prix TTC");
    expect(champ).toHaveAttribute("name", "price");
    expect(champ).toHaveAttribute("inputmode", "decimal");
    expect(champ).toBeRequired();
    expect(champ).toHaveValue("85.00");
  });

  it("pose `className` sur le conteneur, pas sur le contrôle", () => {
    // La largeur du bloc est ce que les mises en page en colonnes règlent.
    // Posée sur l'`<input>`, elle ne ferait rien d'utile et écraserait
    // silencieusement les classes de la primitive.
    render(
      <ChampTexte
        id="duration"
        libelle="Durée"
        erreurs={[]}
        className="flex-1"
      />,
    );

    expect(screen.getByLabelText("Durée")).not.toHaveClass("flex-1");
  });
});

describe("ChampTexte, câblage de l'erreur", () => {
  it("décrit le contrôle par son emplacement d'erreur, même vide", () => {
    // L'emplacement reste dans le flux : une zone de message révélée en même
    // temps que son contenu n'est pas annoncée de façon fiable.
    const { container } = render(
      <ChampTexte id="label" libelle="Nom du forfait" erreurs={[]} />,
    );

    expect(screen.getByLabelText("Nom du forfait")).toHaveAttribute(
      "aria-describedby",
      "label-erreur",
    );
    expect(container.querySelector("#label-erreur")).toBeInTheDocument();
  });

  it("n'affirme rien tant que le champ est sain", () => {
    // `aria-invalid="false"` est une affirmation de plus à relire : l'attribut
    // doit disparaître du DOM, pas valoir « non ».
    render(<ChampTexte id="label" libelle="Nom du forfait" erreurs={[]} />);

    expect(screen.getByLabelText("Nom du forfait")).not.toHaveAttribute(
      "aria-invalid",
    );
  });

  it("marque le champ et rend le message quand une erreur arrive", () => {
    render(
      <ChampTexte
        id="label"
        libelle="Nom du forfait"
        erreurs={["Le nom est requis"]}
      />,
    );

    expect(screen.getByLabelText("Nom du forfait")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByText("Le nom est requis")).toBeInTheDocument();
  });

  it("rend toutes les erreurs du champ, pas seulement la première", () => {
    // Zod rend un tableau par champ. N'en afficher qu'une ferait corriger une
    // saisie fautive en deux allers-retours au lieu d'un.
    render(
      <ChampTexte
        id="price"
        libelle="Prix TTC"
        erreurs={["Le prix doit être un nombre positif", "Deux décimales"]}
      />,
    );

    expect(
      screen.getByText("Le prix doit être un nombre positif Deux décimales"),
    ).toBeInTheDocument();
  });
});

describe("ChampZoneTexte", () => {
  it("rend une zone de texte câblée comme un champ simple", () => {
    render(
      <ChampZoneTexte
        id="description"
        libelle="Description"
        erreurs={["Trop long"]}
        rows={4}
      />,
    );

    const champ = screen.getByLabelText("Description");
    expect(champ.tagName).toBe("TEXTAREA");
    expect(champ).toHaveAttribute("rows", "4");
    expect(champ).toHaveAttribute("aria-describedby", "description-erreur");
    expect(champ).toHaveAttribute("aria-invalid", "true");
  });
});

describe("form-field, audit outillé", () => {
  it("ne présente aucune violation axe, champ sain", async () => {
    const { container } = render(
      <ChampTexte id="label" libelle="Nom du forfait" erreurs={[]} />,
    );

    expect(await axe(container)).toHaveNoViolations();
  });

  it("ne présente aucune violation axe, champ en erreur", async () => {
    const { container } = render(
      <ChampZoneTexte
        id="description"
        libelle="Description"
        erreurs={["Trop long"]}
      />,
    );

    expect(await axe(container)).toHaveNoViolations();
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Tests ajoutés par l'agent testeur (verify-only) sur la PR de fond de
// T-B1-01, constat F1.
// ─────────────────────────────────────────────────────────────────────────

/// Ce qu'un appelant tenterait de passer s'il contournait le type. `id`,
/// `aria-invalid` et `aria-describedby` sont retirés de la surface de props :
/// la tentative échoue à la compilation, d'où le cast - et c'est bien le
/// RUNTIME qu'on exerce ici.
const propsRetirees = {
  "aria-invalid": false,
  "aria-describedby": "une-autre-zone",
} as unknown as Partial<ComponentProps<typeof ChampTexte>>;

describe("form-field, le câblage gagne contre l'appelant", () => {
  // ⚠️ **La propriété centrale de la pièce, et elle n'était pas testée.**
  //
  // Le module revendique que le câblage est appliqué APRÈS les props de
  // l'appelant « donc il gagne ». Le type retire les trois props de la
  // surface, ce qui arrête un appelant de bonne foi ; il n'arrête ni un
  // `satisfies` mal placé, ni un spread de props typées large, ni un futur
  // refactor qui inverserait les deux spreads dans `ChampTexte`. Onze écrans
  // d'administration vont hériter de cette pièce, et un attribut perdu ne
  // casse rien de visible : il rend le champ muet au lecteur d'écran.

  it("n'accepte pas qu'on éteigne `aria-invalid` sur un champ en erreur", () => {
    render(
      <ChampTexte
        id="label"
        libelle="Nom du forfait"
        erreurs={["Le nom est requis"]}
        {...propsRetirees}
      />,
    );

    expect(screen.getByLabelText("Nom du forfait")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("n'accepte pas qu'on détourne `aria-describedby` ailleurs", () => {
    // Le détournement est le pire des deux : l'attribut reste présent, donc
    // rien ne paraît manquer, et il désigne une zone qui ne porte pas le
    // message de validation.
    render(
      <ChampTexte
        id="label"
        libelle="Nom du forfait"
        erreurs={["Le nom est requis"]}
        {...propsRetirees}
      />,
    );

    expect(screen.getByLabelText("Nom du forfait")).toHaveAttribute(
      "aria-describedby",
      "label-erreur",
    );
  });

  it("n'accepte pas qu'on allume `aria-invalid` sur un champ sain", () => {
    // L'autre sens : le câblage impose l'ABSENCE de l'attribut quand il n'y a
    // pas d'erreur, et un appelant ne doit pas pouvoir affirmer le contraire.
    render(
      <ChampTexte
        id="label"
        libelle="Nom du forfait"
        erreurs={[]}
        {...({ "aria-invalid": true } as unknown as Partial<
          ComponentProps<typeof ChampTexte>
        >)}
      />,
    );

    expect(screen.getByLabelText("Nom du forfait")).not.toHaveAttribute(
      "aria-invalid",
    );
  });

  it("tient la même règle sur la zone de texte", () => {
    render(
      <ChampZoneTexte
        id="description"
        libelle="Description"
        erreurs={["Trop long"]}
        {...(propsRetirees as unknown as Partial<
          ComponentProps<typeof ChampZoneTexte>
        >)}
      />,
    );

    const champ = screen.getByLabelText("Description");
    expect(champ).toHaveAttribute("aria-invalid", "true");
    expect(champ).toHaveAttribute("aria-describedby", "description-erreur");
  });

  it("laisse passer les props de saisie qui ne sont pas du câblage", () => {
    // Contre-épreuve : si le câblage écrasait tout le `...controle` au lieu des
    // trois attributs qu'il revendique, les quatre tests ci-dessus passeraient
    // pour une mauvaise raison.
    render(
      <ChampTexte
        id="label"
        libelle="Nom du forfait"
        erreurs={["Le nom est requis"]}
        name="label"
        placeholder="Révision complète"
        {...propsRetirees}
      />,
    );

    const champ = screen.getByLabelText("Nom du forfait");
    expect(champ).toHaveAttribute("name", "label");
    expect(champ).toHaveAttribute("placeholder", "Révision complète");
  });
});

describe("form-field, le message d'erreur est atteignable", () => {
  it("relie le contrôle à l'élément qui porte vraiment le message", () => {
    // `aria-describedby` peut pointer sur un `id` absent sans que rien ne le
    // signale : le lecteur d'écran n'annonce alors rien. Le test livré vérifie
    // la présence de l'élément sur un champ SAIN ; celui-ci exige en plus que
    // l'élément désigné contienne le texte du message quand il y en a un.
    render(
      <ChampTexte
        id="price"
        libelle="Prix TTC"
        erreurs={["Renseignez un montant"]}
      />,
    );

    const champ = screen.getByLabelText("Prix TTC");
    const idDecrit = champ.getAttribute("aria-describedby") ?? "";
    const decrit = document.getElementById(idDecrit);

    expect(decrit).not.toBeNull();
    expect(decrit).toHaveTextContent("Renseignez un montant");
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Ouverture de la pièce, revue T-B1-02 du 2026-11-10 : `idsDescription` et
// `invalide`. L'arbitrage dit « elle accepte des descriptions
// supplémentaires et les concatène à son identifiant d'erreur, le verrou
// d'accessibilité restant en place » - les deux moitiés sont testées, dont
// la seconde, qui est celle qu'un refactor fera sauter.
// ─────────────────────────────────────────────────────────────────────────

describe("form-field, descriptions supplémentaires", () => {
  it("concatène les identifiants fournis à son emplacement d'erreur", () => {
    render(
      <ChampTexte
        id="company.phone"
        libelle="Téléphone affiché aux clients"
        erreurs={[]}
        idsDescription={["company.phone-meta"]}
      />,
    );

    expect(
      screen.getByLabelText("Téléphone affiché aux clients"),
    ).toHaveAttribute(
      "aria-describedby",
      "company.phone-meta company.phone-erreur",
    );
  });

  it("place l'emplacement d'erreur en dernier", () => {
    // L'ordre de la liste est l'ordre d'annonce. Le message de validation est
    // le seul descripteur qui dise quoi corriger : il passe en dernier pour
    // être la dernière chose entendue.
    render(
      <ChampTexte
        id="label"
        libelle="Nom du forfait"
        erreurs={["Le nom est requis"]}
        idsDescription={["aide-1", "aide-2"]}
      />,
    );

    expect(
      screen
        .getByLabelText("Nom du forfait")
        .getAttribute("aria-describedby")
        ?.split(" "),
    ).toEqual(["aide-1", "aide-2", "label-erreur"]);
  });

  it("ne change rien quand l'appelant n'en fournit aucun", () => {
    render(<ChampTexte id="label" libelle="Nom du forfait" erreurs={[]} />);

    expect(screen.getByLabelText("Nom du forfait")).toHaveAttribute(
      "aria-describedby",
      "label-erreur",
    );
  });

  it("garde son emplacement d'erreur même si l'appelant tente de le remplacer", () => {
    // Le verrou, sous sa forme la plus probable après l'ouverture : un écran
    // qui croit que `idsDescription` REMPLACE le câblage au lieu de s'y
    // ajouter. L'identifiant d'erreur ne doit jamais pouvoir sortir de la
    // liste.
    render(
      <ChampTexte
        id="label"
        libelle="Nom du forfait"
        erreurs={["Le nom est requis"]}
        idsDescription={["une-autre-zone"]}
        {...propsRetirees}
      />,
    );

    const decrit =
      screen
        .getByLabelText("Nom du forfait")
        .getAttribute("aria-describedby") ?? "";
    expect(decrit.split(" ")).toContain("label-erreur");
  });

  it("tient la même règle sur la zone de texte", () => {
    render(
      <ChampZoneTexte
        id="description"
        libelle="Description"
        erreurs={[]}
        idsDescription={["description-aide"]}
      />,
    );

    expect(screen.getByLabelText("Description")).toHaveAttribute(
      "aria-describedby",
      "description-aide description-erreur",
    );
  });
});

describe("form-field, invalidité sans message", () => {
  it("marque le contrôle quand l'écran le déclare invalide sans erreur", () => {
    // Le cas de l'écran des paramètres : le refus de concurrence désigne des
    // lignes SANS les nommer (RGAA 11.10, cf. `update-settings.ts`), donc la
    // pièce ne peut pas déduire l'invalidité d'`erreurs`.
    render(
      <ChampTexte
        id="company.phone"
        libelle="Téléphone affiché aux clients"
        erreurs={[]}
        invalide
      />,
    );

    expect(
      screen.getByLabelText("Téléphone affiché aux clients"),
    ).toHaveAttribute("aria-invalid", "true");
  });

  it("n'affirme rien quand ni erreur ni invalidité", () => {
    render(
      <ChampTexte
        id="label"
        libelle="Nom du forfait"
        erreurs={[]}
        invalide={false}
      />,
    );

    expect(screen.getByLabelText("Nom du forfait")).not.toHaveAttribute(
      "aria-invalid",
    );
  });

  it("ne permet pas d'ÉTEINDRE le marquage d'un champ en erreur", () => {
    // La prop ne peut qu'ajouter. Si elle devenait la source unique de
    // `aria-invalid`, un `invalide={false}` effacerait le marquage d'un champ
    // porteur de messages - exactement ce que le verrou interdit.
    render(
      <ChampTexte
        id="label"
        libelle="Nom du forfait"
        erreurs={["Le nom est requis"]}
        invalide={false}
      />,
    );

    expect(screen.getByLabelText("Nom du forfait")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("rend l'emplacement d'erreur vide, et le contrôle le désigne quand même", () => {
    // Conséquence assumée de l'adoption par un écran sans message par champ :
    // la zone existe, elle est vide, et `aria-describedby` la désigne. Elle
    // doit rester DANS LE FLUX pour qu'un message futur soit annoncé.
    //
    // `getElementById` et non un sélecteur CSS : les clés d'`app_settings`
    // portent un point, qu'un sélecteur lirait comme une classe.
    render(
      <ChampTexte
        id="company.phone"
        libelle="Téléphone affiché aux clients"
        erreurs={[]}
        invalide
        idsDescription={["company.phone-meta"]}
      />,
    );

    const zone = document.getElementById("company.phone-erreur");
    expect(zone).toBeInTheDocument();
    expect(zone).toBeEmptyDOMElement();
  });
});

describe("form-field, audit outillé de la pièce ouverte", () => {
  it("ne présente aucune violation axe, invalide sans message", async () => {
    const { container } = render(
      <>
        <ChampTexte
          id="company.phone"
          libelle="Téléphone affiché aux clients"
          erreurs={[]}
          invalide
          idsDescription={["company.phone-meta"]}
        />
        <span id="company.phone-meta">Modifié le 10/11/2026 09:00 UTC</span>
      </>,
    );

    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("ChampSelection, la relation à choisir", () => {
  // Premier sélecteur du patron (T-B1-03, la catégorie d'un produit). Un
  // `<select>` natif : le même câblage que les deux autres types, sans
  // JavaScript, et le sélecteur du système sur mobile.
  const OPTIONS = [
    { valeur: "", libelle: "Aucune catégorie" },
    { valeur: "4", libelle: "Antivols" },
    { valeur: "5", libelle: "Pneus" },
  ];

  it("étiquette un `<select>` natif et rend ses options dans l'ordre", () => {
    render(
      <ChampSelection
        id="categoryId"
        libelle="Catégorie"
        erreurs={[]}
        options={OPTIONS}
        name="categoryId"
        defaultValue="4"
      />,
    );

    const champ = screen.getByLabelText("Catégorie");
    expect(champ.tagName).toBe("SELECT");
    expect(champ).toHaveValue("4");
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual(["Aucune catégorie", "Antivols", "Pneus"]);
  });

  it("porte le même câblage d'erreur que les autres types", () => {
    render(
      <ChampSelection
        id="categoryId"
        libelle="Catégorie"
        erreurs={["Catégorie invalide"]}
        idsDescription={["aide-categorie"]}
        options={OPTIONS}
      />,
    );

    const champ = screen.getByLabelText("Catégorie");
    expect(champ).toHaveAttribute("aria-invalid", "true");
    expect(champ).toHaveAttribute(
      "aria-describedby",
      "aide-categorie categoryId-erreur",
    );
    expect(champ).toHaveAccessibleDescription("Catégorie invalide");
  });

  it("ne laisse pas l'appelant défaire le câblage", () => {
    const props = {
      id: "categoryId",
      libelle: "Catégorie",
      erreurs: ["Catégorie invalide"],
      options: OPTIONS,
      "aria-invalid": false,
    } as unknown as ComponentProps<typeof ChampSelection>;

    render(<ChampSelection {...props} />);

    expect(screen.getByLabelText("Catégorie")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("ne présente aucune violation axe", async () => {
    const { container } = render(
      <ChampSelection
        id="categoryId"
        libelle="Catégorie"
        erreurs={[]}
        options={OPTIONS}
      />,
    );

    expect(await axe(container)).toHaveNoViolations();
  });
});
