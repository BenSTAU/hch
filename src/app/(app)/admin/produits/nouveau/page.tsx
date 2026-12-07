import type { Metadata } from "next";

import { requireAdmin } from "@/lib/auth/permissions";
import { listCategoriesProduits } from "@/lib/db/queries/produits";

import { ProductForm } from "../_components/product-form";

export const metadata: Metadata = {
  title: "Nouveau produit - HomeCycl'Home",
};

/// Ajout d'un produit - `US-PRODUIT-AJOUTER`, écran **A4**.
export default async function NouveauProduitPage() {
  await requireAdmin();
  const categories = await listCategoriesProduits();

  return (
    <>
      <h1 className="font-heading text-3xl font-bold">Nouveau produit</h1>
      <ProductForm categories={categories} />
    </>
  );
}
