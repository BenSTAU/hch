import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { requireAdmin } from "@/lib/auth/permissions";
import {
  listCategoriesProduits,
  lireProduitAdmin,
} from "@/lib/db/queries/produits";

import { ProductForm } from "../_components/product-form";

export const metadata: Metadata = {
  title: "Modifier un produit - HomeCycl'Home",
};

/// Fiche d'un produit - `US-PRODUIT-MODIFIER`, stock compté, désactivation et
/// réactivation comprises. La fiche rendue porte le jeton de version que
/// l'enregistrement devra présenter : recharger, c'est en obtenir un neuf.
export default async function FicheProduitPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [, { id }] = await Promise.all([requireAdmin(), params]);

  const identifiant = Number(id);
  if (!Number.isInteger(identifiant) || identifiant <= 0) notFound();

  const [produit, categories] = await Promise.all([
    lireProduitAdmin(identifiant),
    listCategoriesProduits(),
  ]);
  if (!produit) notFound();

  return (
    <>
      <h1 className="font-heading text-3xl font-bold">{produit.label}</h1>
      <ProductForm produit={produit} categories={categories} />
    </>
  );
}
