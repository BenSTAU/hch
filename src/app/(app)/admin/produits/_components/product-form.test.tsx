// Formulaire de produit, ajout et fiche. Ce qui s'y vérifie et nulle part
// ailleurs : le sélecteur de catégorie (premier choix de relation du patron),
// le stock saisi comme un compte et non comme un delta, et le jeton de version
// qui fait refuser la fiche quand une vente est passée entre-temps.
import { axe } from "jest-axe";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const ajouterProduitCatalogue = vi.fn();
vi.mock("@/lib/actions/produits/ajouter-produit-catalogue", () => ({
  ajouterProduitCatalogue: (input: unknown) => ajouterProduitCatalogue(input),
}));

const modifierProduitAction = vi.fn();
vi.mock("@/lib/actions/produits/modifier-produit", () => ({
  modifierProduitAction: (input: unknown) => modifierProduitAction(input),
}));

const { ProductForm } = await import("./product-form");

const CATEGORIES = [
  { id: 4, label: "Antivols" },
  { id: 5, label: "Pneus" },
];

const PRODUIT = {
  id: 2,
  label: "Antivol en U",
  description: null,
  price: "39.90",
  stock: 5,
  isActive: true,
  categoryId: 4,
  categorie: "Antivols",
  version: "jeton-de-la-fiche",
};

beforeEach(() => {
  vi.clearAllMocks();
  ajouterProduitCatalogue.mockResolvedValue({ data: undefined });
  modifierProduitAction.mockResolvedValue({ data: undefined });
});

describe("ProductForm, ajout", () => {
  it("part d'un formulaire vide, sans catégorie, sans disponibilité ni jeton", () => {
    const { container } = render(<ProductForm categories={CATEGORIES} />);

    expect(screen.getByLabelText("Nom du produit")).toHaveValue("");
    expect(screen.getByLabelText("Catégorie")).toHaveValue("");
    expect(screen.getByLabelText("Stock initial")).toHaveValue("");
    expect(
      screen.queryByLabelText("Proposé à la vente"),
    ).not.toBeInTheDocument();
    expect(container.querySelector('input[name="version"]')).toBeNull();
  });

  it("propose « Aucune catégorie » puis les catégories du seed", () => {
    render(<ProductForm categories={CATEGORIES} />);

    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual(["Aucune catégorie", "Antivols", "Pneus"]);
  });

  it("soumet les champs saisis à l'action d'ajout", async () => {
    const utilisateur = userEvent.setup();
    render(<ProductForm categories={CATEGORIES} />);

    await utilisateur.type(screen.getByLabelText("Nom du produit"), "Pneu 700");
    await utilisateur.type(screen.getByLabelText("Prix TTC (€)"), "29,9");
    await utilisateur.type(screen.getByLabelText("Stock initial"), "12");
    await utilisateur.selectOptions(
      screen.getByLabelText("Catégorie"),
      "Pneus",
    );
    await utilisateur.click(
      screen.getByRole("button", { name: "Ajouter au catalogue" }),
    );

    await waitFor(() => {
      expect(ajouterProduitCatalogue).toHaveBeenCalledWith({
        label: "Pneu 700",
        description: "",
        price: "29,9",
        stock: "12",
        categoryId: "5",
      });
    });
    expect(modifierProduitAction).not.toHaveBeenCalled();
  });
});

describe("ProductForm, fiche", () => {
  it("affiche les valeurs de la fiche, catégorie comprise", () => {
    render(<ProductForm produit={PRODUIT} categories={CATEGORIES} />);

    expect(screen.getByLabelText("Nom du produit")).toHaveValue("Antivol en U");
    expect(screen.getByLabelText("Stock")).toHaveValue("5");
    expect(screen.getByLabelText("Catégorie")).toHaveValue("4");
    expect(screen.getByLabelText("Proposé à la vente")).toBeChecked();
  });

  it("dit que le stock saisi est un compte, et ce qu'une vente fait à la fiche", () => {
    render(<ProductForm produit={PRODUIT} categories={CATEGORIES} />);

    expect(screen.getByLabelText("Stock")).toHaveAccessibleDescription(
      /stock que vous avez compté/,
    );
  });

  it("rappelle que les ventes passées gardent leur prix", () => {
    render(<ProductForm produit={PRODUIT} categories={CATEGORIES} />);

    expect(
      screen.getByText("Les ventes passées gardent leur prix."),
    ).toBeInTheDocument();
  });

  it("transporte le jeton de la fiche ouverte, le stock compté et la catégorie retirée", async () => {
    const utilisateur = userEvent.setup();
    render(<ProductForm produit={PRODUIT} categories={CATEGORIES} />);

    await utilisateur.clear(screen.getByLabelText("Stock"));
    await utilisateur.type(screen.getByLabelText("Stock"), "8");
    await utilisateur.selectOptions(
      screen.getByLabelText("Catégorie"),
      "Aucune catégorie",
    );
    await utilisateur.click(screen.getByLabelText("Proposé à la vente"));
    await utilisateur.click(
      screen.getByRole("button", { name: "Enregistrer" }),
    );

    await waitFor(() => {
      expect(modifierProduitAction).toHaveBeenCalledWith({
        id: 2,
        version: "jeton-de-la-fiche",
        label: "Antivol en U",
        description: "",
        price: "39.90",
        stock: "8",
        categoryId: "",
        isActive: false,
      });
    });
  });

  it("annonce le refus de concurrence dans une région d'alerte et y met le focus", async () => {
    modifierProduitAction.mockResolvedValue({
      data: { error: "Ce produit a changé entre-temps, rechargez la fiche" },
    });
    const utilisateur = userEvent.setup();
    render(<ProductForm produit={PRODUIT} categories={CATEGORIES} />);

    await utilisateur.click(
      screen.getByRole("button", { name: "Enregistrer" }),
    );

    const alerte = await screen.findByRole("alert");
    expect(alerte).toHaveTextContent(
      "Ce produit a changé entre-temps, rechargez la fiche",
    );
    await waitFor(() => {
      expect(alerte).toHaveFocus();
    });
  });

  it("marque le champ refusé par Zod et le décrit par son message", async () => {
    modifierProduitAction.mockResolvedValue({
      validationErrors: {
        stock: { _errors: ["Le stock doit être un entier ≥ 0"] },
      },
    });
    const utilisateur = userEvent.setup();
    render(<ProductForm produit={PRODUIT} categories={CATEGORIES} />);

    await utilisateur.click(
      screen.getByRole("button", { name: "Enregistrer" }),
    );

    await waitFor(() => {
      expect(screen.getByLabelText("Stock")).toHaveAttribute(
        "aria-invalid",
        "true",
      );
    });
    expect(screen.getByLabelText("Stock")).toHaveAccessibleDescription(
      expect.stringContaining("Le stock doit être un entier ≥ 0") as string,
    );
  });
});

describe("ProductForm, accessibilité", () => {
  it("ne présente aucune violation axe, à l'ajout comme sur la fiche", async () => {
    const ajout = render(<ProductForm categories={CATEGORIES} />);
    expect(await axe(ajout.container)).toHaveNoViolations();
    ajout.unmount();

    const fiche = render(
      <ProductForm produit={PRODUIT} categories={CATEGORIES} />,
    );
    expect(await axe(fiche.container)).toHaveNoViolations();
  });
});
