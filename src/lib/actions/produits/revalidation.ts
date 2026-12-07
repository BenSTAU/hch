import { revalidatePath } from "next/cache";

/// ⚠️ Hors des fichiers `"use server"`, qui n'exportent que des fonctions
/// asynchrones.

/// Invalidation **large**, comme le catalogue des forfaits : les produits sont
/// lus par le tunnel (`/reserver`) et par l'espace client (ajout T+n). Une
/// liste de chemins serait oubliée par la prochaine surface, et un produit
/// désactivé resterait proposé.
export function revalidationProduits(): void {
  revalidatePath("/", "layout");
}
