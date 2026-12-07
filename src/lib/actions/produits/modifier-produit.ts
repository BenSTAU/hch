"use server";

import { redirect } from "next/navigation";

import { modifierProduit as ecrireModification } from "@/lib/db/queries/produits";
import { CHEMIN_ADMIN_PRODUITS } from "@/lib/routes";
import { adminActionClient } from "@/lib/safe-action";
import { modifierProduitSchema } from "@/lib/validations/produits";

import { messageRefusModificationProduit } from "./messages";
import { revalidationProduits } from "./revalidation";

/// Modification d'un produit - `US-PRODUIT-MODIFIER`, stock compté,
/// désactivation et réactivation comprises. Le jeton arrive par la charge
/// utile sans rien autoriser : il désigne une version, le refus se décide
/// dans la transaction.
export const modifierProduitAction = adminActionClient
  .inputSchema(modifierProduitSchema)
  .action(async ({ parsedInput, ctx: { admin } }) => {
    const resultat = await ecrireModification(parsedInput, admin.id);

    if (!resultat.ok) {
      return { error: messageRefusModificationProduit(resultat) };
    }

    if (resultat.changements.length === 0) {
      redirect(`${CHEMIN_ADMIN_PRODUITS}?inchange=1`);
    }

    revalidationProduits();

    redirect(`${CHEMIN_ADMIN_PRODUITS}?modifie=${String(parsedInput.id)}`);
  });
