"use server";

import { redirect } from "next/navigation";

import { modifierClient } from "@/lib/db/queries/users";
import { CHEMIN_ADMIN_UTILISATEURS, PARAM_ROLE } from "@/lib/routes";
import { adminActionClient } from "@/lib/safe-action";
import { modifierClientSchema } from "@/lib/validations/users";

import { messageRefusModificationClient } from "./messages";
import { revalidationUtilisateurs } from "./revalidation";

/// Retour au filtre « Clients », d'où la fiche a été ouverte.
const RETOUR = `${CHEMIN_ADMIN_UTILISATEURS}?${PARAM_ROLE}=clients`;

/// Fiche client - `US-CLIENT-MODIFIER` (T-B1-06) : prénom, nom, téléphone.
/// Le schéma ne porte ni email ni rôles, la requête n'écrit que ces trois
/// colonnes.
export const modifierClientAction = adminActionClient
  .inputSchema(modifierClientSchema)
  .action(async ({ parsedInput, ctx: { admin } }) => {
    const resultat = await modifierClient(parsedInput, admin.id);

    if (!resultat.ok) {
      return { error: messageRefusModificationClient(resultat) };
    }

    if (resultat.changements.length === 0) {
      redirect(`${RETOUR}&inchange=1`);
    }

    revalidationUtilisateurs();

    redirect(`${RETOUR}&client=${parsedInput.id}`);
  });
