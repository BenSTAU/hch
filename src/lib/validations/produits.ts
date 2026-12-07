import { z } from "zod";

/// Schémas du domaine `produits`.

/// Une ligne de panier. **Aucun prix** ne traverse : `unit_price_snapshot` est
/// lu en base au moment de la vente (Constitution §4.1). Un prix reçu de
/// l'écran serait un prix choisi par l'acheteur.
export const lignePanierSchema = z.object({
  productId: z.number().int().positive(),
  /// Positive et entière, sans plafond ici : le seul plafond qui vaille est le
  /// stock disponible, et il se vérifie sous verrou au moment d'écrire. Un
  /// maximum inventé dans le schéma refuserait des ventes légitimes le jour où
  /// le catalogue se réapprovisionne.
  quantity: z.number().int().positive(),
});

/// Panier du tunnel (T=0).
///
/// L'unicité est une contrainte de MODÈLE avant d'être une règle de saisie : la
/// clé primaire de `intervention_products` est le couple
/// `(intervention_id, product_id)`. Deux lignes du même produit feraient échouer
/// l'écriture en base, et l'écran doit les avoir fusionnées avant d'envoyer.
export const panierSchema = z
  .array(lignePanierSchema)
  .refine(
    (lignes) =>
      new Set(lignes.map((ligne) => ligne.productId)).size === lignes.length,
    "Un produit ne peut figurer qu'une fois dans le panier.",
  )
  .default([]);

/// Ajout T+n - `US-INTERVENTION-PRODUIT-AJOUTER`.
///
/// `quantity` est le **delta** ajouté, pas la quantité cible de la ligne.
export const ajouterProduitSchema = z.object({
  interventionId: z.number().int().positive(),
  productId: z.number().int().positive(),
  quantity: z.number().int().positive(),
});

/// Retrait T+n - `US-INTERVENTION-PRODUIT-SUPPRIMER`. La ligne part entière,
/// il n'y a donc pas de quantité à transporter.
export const retirerProduitSchema = z.object({
  interventionId: z.number().int().positive(),
  productId: z.number().int().positive(),
});

export type LignePanierInput = z.infer<typeof lignePanierSchema>;

// ─────────────────────────────────────────────────────────────────────────
// Catalogue d'administration - `US-PRODUIT-AJOUTER`, `US-PRODUIT-MODIFIER`,
// `US-PRODUIT-LISTER`. Messages repris de la SPEC.
// ─────────────────────────────────────────────────────────────────────────

/// Bornes des TYPES de colonnes (`VARCHAR(150)`, `DECIMAL(10,2)`, `INTEGER`),
/// pas des règles métier : les dépasser rendrait une erreur Postgres en 500.
const LONGUEUR_LABEL = 150;
const PRIX_MAX = 99_999_999.99;
const ENTIER_MAX = 2_147_483_647;

const MESSAGE_PRIX = "Le prix doit être un nombre positif";
const MESSAGE_STOCK = "Le stock doit être un entier ≥ 0";
const MESSAGE_CATEGORIE = "Catégorie invalide";

/// Même règle que le prix d'un forfait (`validations/forfaits.ts`), copiée et
/// non extraite pour ne pas toucher au patron : chaîne à deux décimales,
/// virgule acceptée, normalisée pour que le jeton de version ne bouge pas.
const prixSchema = z
  .string()
  .trim()
  .min(1, MESSAGE_PRIX)
  .transform((valeur) => valeur.replace(",", "."))
  .refine((valeur) => /^\d+(\.\d{1,2})?$/.test(valeur), MESSAGE_PRIX)
  .refine((valeur) => Number(valeur) > 0, MESSAGE_PRIX)
  .refine((valeur) => Number(valeur) <= PRIX_MAX, MESSAGE_PRIX)
  .transform((valeur) => Number(valeur).toFixed(2));

/// Le stock saisi est un COMPTE, pas un delta : `0` est permis, c'est la
/// rupture affichée.
const stockSchema = z
  .string()
  .trim()
  .refine((valeur) => /^\d+$/.test(valeur), MESSAGE_STOCK)
  .transform((valeur) => Number(valeur))
  .refine((valeur) => valeur <= ENTIER_MAX, MESSAGE_STOCK);

const labelSchema = z
  .string()
  .trim()
  .min(1, "Le nom est requis")
  .max(
    LONGUEUR_LABEL,
    `Le nom ne doit pas dépasser ${String(LONGUEUR_LABEL)} caractères`,
  );

/// Chaîne vide et `NULL` décrivent le même état : les distinguer ferait bouger
/// le jeton sans changement réel.
const descriptionSchema = z
  .string()
  .trim()
  .transform((valeur) => (valeur === "" ? null : valeur));

/// « Une catégorie parmi `product_categories`, ou aucune » : l'option vide du
/// sélecteur vaut `null`. L'existence de la catégorie se vérifie en base, par
/// la clé étrangère.
const categorieSchema = z
  .string()
  .trim()
  .refine(
    (valeur) => valeur === "" || /^[1-9]\d*$/.test(valeur),
    MESSAGE_CATEGORIE,
  )
  .transform((valeur) => (valeur === "" ? null : Number(valeur)))
  .refine(
    (valeur) => valeur === null || valeur <= ENTIER_MAX,
    MESSAGE_CATEGORIE,
  );

const champsProduit = {
  label: labelSchema,
  description: descriptionSchema,
  price: prixSchema,
  stock: stockSchema,
  categoryId: categorieSchema,
};

/// Sans `isActive` : `US-PRODUIT-AJOUTER` pose `is_active = true` par défaut,
/// la désactivation est une action sur une fiche existante. Même règle que
/// les forfaits.
export const creerProduitSchema = z.object(champsProduit);

/// La fiche transporte son identifiant et le jeton de la version ouverte.
export const modifierProduitSchema = z.object({
  id: z.number().int().positive(),
  version: z.string().min(1),
  ...champsProduit,
  isActive: z.boolean(),
});

export type CreerProduitInput = z.infer<typeof creerProduitSchema>;
export type ModifierProduitInput = z.infer<typeof modifierProduitSchema>;

/// Les colonnes triables de la liste. Ici et non dans la requête, qui est
/// `server-only` : le tableau en a besoin pour ses en-têtes.
export const TRIS_PRODUITS = ["label", "price", "stock"] as const;
export type TriProduits = (typeof TRIS_PRODUITS)[number];
export type SensTriProduits = "asc" | "desc";

/// Lecture du `searchParams` de la liste. Une valeur illisible retombe au
/// défaut au lieu de faire échouer la page : l'URL s'édite à la main, et un tri
/// inconnu passé à Prisma serait une injection de clé.
export function lireListeProduits(parametres: {
  tri?: string;
  sens?: string;
  page?: string;
  categorie?: string;
  q?: string;
}): {
  tri: TriProduits;
  sens: SensTriProduits;
  page: number;
  categorie: number | null;
  recherche: string;
} {
  const tri = TRIS_PRODUITS.find((candidat) => candidat === parametres.tri);
  const page = Number(parametres.page);
  const categorie = Number(parametres.categorie);

  return {
    tri: tri ?? "label",
    sens: parametres.sens === "desc" ? "desc" : "asc",
    page: Number.isInteger(page) && page > 0 ? page : 1,
    categorie:
      Number.isInteger(categorie) && categorie > 0 && categorie <= ENTIER_MAX
        ? categorie
        : null,
    recherche: (parametres.q ?? "").trim().slice(0, LONGUEUR_LABEL),
  };
}
