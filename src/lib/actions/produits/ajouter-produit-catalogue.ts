"use server";

import { redirect } from "next/navigation";

import { creerProduit } from "@/lib/db/queries/produits";
import { CHEMIN_ADMIN_PRODUITS } from "@/lib/routes";
import { adminActionClient } from "@/lib/safe-action";
import { creerProduitSchema } from "@/lib/validations/produits";

import { messageRefusCreationProduit } from "./messages";
import { revalidationProduits } from "./revalidation";

/// Ajout d'un produit au catalogue - `US-PRODUIT-AJOUTER`.
///
/// `ajouter-produit.ts` est l'ajout T+n du client à son intervention : même
/// domaine, autre acte, d'où le nom.
export const ajouterProduitCatalogue = adminActionClient
  .inputSchema(creerProduitSchema)
  .action(async ({ parsedInput, ctx: { admin } }) => {
    const resultat = await creerProduit(parsedInput, admin.id);

    if (!resultat.ok) {
      return { error: messageRefusCreationProduit(resultat) };
    }

    revalidationProduits();

    // L'IDENTIFIANT voyage dans l'URL, jamais le libellé : la liste relit le
    // nom en base, rien ne peut forger « Produit X ajouté ».
    redirect(`${CHEMIN_ADMIN_PRODUITS}?ajoute=${String(resultat.id)}`);
  });
