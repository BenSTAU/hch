// @vitest-environment node
//
// Ce que ces schémas protègent n'est pas la saisie - l'écran ne produit pas ces
// formes - mais l'appel direct. Une Server Action exportée est un endpoint POST
// public (ADR-006 v2).
import { describe, expect, it } from "vitest";

import {
  ajouterProduitSchema,
  creerProduitSchema,
  lignePanierSchema,
  lireListeProduits,
  modifierProduitSchema,
  panierSchema,
} from "./produits";

describe("lignePanierSchema", () => {
  it("refuse une quantité nulle, négative ou fractionnaire", () => {
    for (const quantity of [0, -1, 1.5]) {
      expect(
        lignePanierSchema.safeParse({ productId: 2, quantity }).success,
      ).toBe(false);
    }
  });

  it("ne transporte AUCUN prix", () => {
    // Constitution §4.1 : `unit_price_snapshot` est lu en base à la vente. Un
    // prix accepté ici serait un prix choisi par l'acheteur - le schéma le
    // laisse tomber au lieu de le voir passer.
    const analyse = lignePanierSchema.parse({
      productId: 2,
      quantity: 1,
      price: "0.01",
    });

    expect(analyse).toEqual({ productId: 2, quantity: 1 });
  });
});

describe("panierSchema", () => {
  it("vaut le panier vide quand rien n'est envoyé", () => {
    // La très grande majorité des réservations n'a pas de produit. Exiger le
    // champ ferait échouer la validation d'un tunnel parfaitement valide.
    expect(panierSchema.parse(undefined)).toEqual([]);
  });

  it("refuse deux lignes du même produit", () => {
    // Contrainte de MODÈLE avant d'être une règle de saisie : la clé primaire
    // de `intervention_products` est le couple `(intervention_id, product_id)`.
    // Sans ce refus, l'écriture échouerait en base, et le client lirait
    // « une erreur est survenue » pour un panier qu'il croit légitime.
    const analyse = panierSchema.safeParse([
      { productId: 2, quantity: 1 },
      { productId: 2, quantity: 3 },
    ]);

    expect(analyse.success).toBe(false);
  });

  it("accepte plusieurs produits distincts", () => {
    const analyse = panierSchema.safeParse([
      { productId: 2, quantity: 1 },
      { productId: 3, quantity: 2 },
    ]);

    expect(analyse.success).toBe(true);
  });
});

describe("ajouterProduitSchema", () => {
  it("exige les trois identifiants du geste T+n", () => {
    expect(
      ajouterProduitSchema.safeParse({ interventionId: 42, productId: 2 })
        .success,
    ).toBe(false);
    expect(
      ajouterProduitSchema.safeParse({
        interventionId: 42,
        productId: 2,
        quantity: 1,
      }).success,
    ).toBe(true);
  });
});

const SAISIE = {
  label: "Antivol en U",
  description: "",
  price: "39,9",
  stock: "15",
  categoryId: "",
};

function messages(resultat: {
  success: boolean;
  error?: { issues: { message: string }[] };
}): string[] {
  return resultat.error?.issues.map((issue) => issue.message) ?? [];
}

describe("creerProduitSchema - US-PRODUIT-AJOUTER", () => {
  it("normalise le prix à deux décimales, virgule acceptée", () => {
    // « 39,9 » et « 39.90 » décrivent le même prix : sans normalisation,
    // l'empreinte de version bougerait sans que le prix bouge.
    const resultat = creerProduitSchema.parse(SAISIE);

    expect(resultat.price).toBe("39.90");
  });

  it("refuse un prix nul, négatif ou non numérique, avec le message de la SPEC", () => {
    for (const price of ["0", "-5", "abc", "", "12.345"]) {
      expect(
        messages(creerProduitSchema.safeParse({ ...SAISIE, price })),
      ).toContain("Le prix doit être un nombre positif");
    }
  });

  it("accepte un stock nul : produit publié, rupture affichée", () => {
    expect(creerProduitSchema.parse({ ...SAISIE, stock: "0" }).stock).toBe(0);
  });

  it("refuse un stock négatif ou fractionnaire, avec le message de la SPEC", () => {
    for (const stock of ["-1", "2.5", "", "douze"]) {
      expect(
        messages(creerProduitSchema.safeParse({ ...SAISIE, stock })),
      ).toContain("Le stock doit être un entier ≥ 0");
    }
  });

  it("refuse un stock au-delà de l'INTEGER de la colonne", () => {
    expect(
      creerProduitSchema.safeParse({ ...SAISIE, stock: "2147483648" }).success,
    ).toBe(false);
  });

  it("lit une catégorie vide comme « aucune », un identifiant comme un nombre", () => {
    // La SPEC autorise « une catégorie parmi `product_categories`, ou aucune ».
    expect(creerProduitSchema.parse(SAISIE).categoryId).toBeNull();
    expect(
      creerProduitSchema.parse({ ...SAISIE, categoryId: "3" }).categoryId,
    ).toBe(3);
  });

  it("refuse une catégorie qui n'est pas un identifiant", () => {
    for (const categoryId of ["0", "-2", "pneus", "1.5"]) {
      expect(
        messages(creerProduitSchema.safeParse({ ...SAISIE, categoryId })),
      ).toContain("Catégorie invalide");
    }
  });

  it("exige un nom, et lit une description vide comme absente", () => {
    expect(
      messages(creerProduitSchema.safeParse({ ...SAISIE, label: "  " })),
    ).toContain("Le nom est requis");
    expect(creerProduitSchema.parse(SAISIE).description).toBeNull();
  });

  it("ne transporte pas la disponibilité à la création", () => {
    // `US-PRODUIT-AJOUTER` pose `is_active = true` par défaut : un produit ne
    // naît pas désactivé.
    const resultat = creerProduitSchema.parse({ ...SAISIE, isActive: false });

    expect(resultat).not.toHaveProperty("isActive");
  });
});

describe("modifierProduitSchema - US-PRODUIT-MODIFIER", () => {
  const FICHE = { ...SAISIE, id: 2, version: "jeton", isActive: true };

  it("exige le jeton de version de la fiche ouverte", () => {
    expect(
      modifierProduitSchema.safeParse({ ...FICHE, version: "" }).success,
    ).toBe(false);
    expect(modifierProduitSchema.safeParse(FICHE).success).toBe(true);
  });

  it("porte la disponibilité, que la fiche peut basculer", () => {
    expect(
      modifierProduitSchema.parse({ ...FICHE, isActive: false }).isActive,
    ).toBe(false);
  });
});

describe("lireListeProduits - tri, page et filtres de l'URL", () => {
  it("retombe sur le nom croissant, page 1, sans filtre", () => {
    expect(lireListeProduits({})).toEqual({
      tri: "label",
      sens: "asc",
      page: 1,
      categorie: null,
      recherche: "",
    });
  });

  it("accepte les trois colonnes triables", () => {
    for (const tri of ["label", "price", "stock"]) {
      expect(lireListeProduits({ tri }).tri).toBe(tri);
    }
  });

  it("ne passe jamais un tri inconnu à Prisma", () => {
    expect(lireListeProduits({ tri: "isActive" }).tri).toBe("label");
  });

  it("lit la catégorie comme un identifiant, ou rien", () => {
    expect(lireListeProduits({ categorie: "4" }).categorie).toBe(4);
    for (const categorie of ["", "0", "abc", "2.5"]) {
      expect(lireListeProduits({ categorie }).categorie).toBeNull();
    }
  });

  it("borne et nettoie la recherche", () => {
    expect(lireListeProduits({ q: "  chambre  " }).recherche).toBe("chambre");
    expect(lireListeProduits({ q: "x".repeat(400) }).recherche).toHaveLength(
      150,
    );
  });
});
