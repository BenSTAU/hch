// Tableau du catalogue des produits, écran **A4**. Ce qui s'y vérifie :
//
//   · les inactifs restent VISIBLES et grisés, avec leur statut en toutes
//     lettres (RGAA 3.1) ;
//   · la rupture, `stock = 0`, porte un badge distinct, sauf sur un produit
//     désactivé, qui n'est plus vendu ;
//   · le tri garde les filtres posés.
import { axe } from "jest-axe";
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";

import { ProductsTable } from "./products-table";

const ANTIVOL = {
  id: 2,
  label: "Antivol en U",
  description: "Acier trempé",
  price: "39.90",
  stock: 15,
  isActive: true,
  categoryId: 4,
  categorie: "Antivols",
  version: "jeton-2",
};

const CHAMBRE = {
  id: 1,
  label: "Chambre à air 700×35",
  description: null,
  price: "12.90",
  stock: 0,
  isActive: true,
  categoryId: null,
  categorie: null,
  version: "jeton-1",
};

const RETIRE = {
  id: 3,
  label: "Pédales plates",
  description: null,
  price: "38.00",
  stock: 0,
  isActive: false,
  categoryId: null,
  categorie: null,
  version: "jeton-3",
};

function rendre(filtres: Record<string, string | undefined> = {}) {
  return render(
    <ProductsTable
      produits={[ANTIVOL, CHAMBRE, RETIRE]}
      tri="label"
      sens="asc"
      filtres={filtres}
    />,
  );
}

function ligne(nom: string): HTMLElement {
  const lien = screen.getByRole("link", { name: nom });
  const tr = lien.closest("tr");
  if (!tr) throw new Error(`ligne de ${nom} introuvable`);
  return tr;
}

describe("ProductsTable, contenu", () => {
  it("affiche nom, catégorie, prix en euros et stock", () => {
    rendre();

    const antivol = within(ligne("Antivol en U"));
    expect(antivol.getAllByRole("cell")[1]).toHaveTextContent("Antivols");
    expect(antivol.getByText("39,90 €")).toBeInTheDocument();
    expect(antivol.getByText("15")).toBeInTheDocument();
    expect(antivol.getByText("Actif")).toBeInTheDocument();
  });

  it("dit « Sans catégorie » plutôt qu'une cellule vide", () => {
    rendre();

    expect(
      within(ligne("Chambre à air 700×35")).getAllByRole("cell")[1],
    ).toHaveTextContent("Sans catégorie");
  });

  it("garde la catégorie sous le nom quand sa colonne se replie", () => {
    // Sous `md`, la colonne est masquée : la catégorie doit rester lisible
    // dans la cellule du nom.
    rendre();

    expect(
      within(ligne("Antivol en U")).getAllByRole("cell")[0],
    ).toHaveTextContent("Antivols");
  });

  it("signale la rupture d'un produit actif en toutes lettres", () => {
    rendre();

    expect(
      within(ligne("Chambre à air 700×35")).getByText("Rupture"),
    ).toBeInTheDocument();
  });

  it("garde les inactifs visibles, désactivés plutôt qu'en rupture", () => {
    rendre();

    const retire = within(ligne("Pédales plates"));
    expect(retire.getByText("Désactivé")).toBeInTheDocument();
    expect(retire.queryByText("Rupture")).not.toBeInTheDocument();
  });

  it("mène à la fiche de chaque produit par son nom", () => {
    rendre();

    expect(screen.getByRole("link", { name: "Antivol en U" })).toHaveAttribute(
      "href",
      "/admin/produits/2",
    );
  });
});

describe("ProductsTable, tri", () => {
  it("propose le tri sur le nom, le prix et le stock", () => {
    rendre();

    const triables = screen
      .getAllByRole("columnheader")
      .filter((entete) => entete.hasAttribute("aria-sort"))
      .map((entete) => entete.textContent);
    expect(triables).toHaveLength(3);
    expect(screen.getByRole("columnheader", { name: /Nom/ })).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
  });

  it("garde la catégorie et la recherche dans le lien de tri", () => {
    rendre({ categorie: "4", q: "antivol" });

    const href =
      within(screen.getByRole("columnheader", { name: /Prix/ }))
        .getByRole("link")
        .getAttribute("href") ?? "";
    const recherche = new URLSearchParams(href.split("?")[1]);
    expect(recherche.get("categorie")).toBe("4");
    expect(recherche.get("q")).toBe("antivol");
    expect(recherche.get("tri")).toBe("price");
  });
});

describe("ProductsTable, accessibilité", () => {
  it("porte une légende et ne présente aucune violation axe", async () => {
    const { container } = rendre();

    expect(container.querySelector("caption")).toHaveTextContent(
      /Catalogue des produits/,
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
