"use server";

import { redirect } from "next/navigation";

import { modifierUtilisateur } from "@/lib/db/queries/users";
import { CHEMIN_ADMIN_UTILISATEURS } from "@/lib/routes";
import { adminActionClient } from "@/lib/safe-action";
import { modifierUtilisateurSchema } from "@/lib/validations/users";

import { messageRefusModificationUtilisateur } from "./messages";
import { revalidationUtilisateurs } from "./revalidation";

/// Modification d'un compte - `US-UTILISATEUR-MODIFIER` (T-B1-05). Le jeton
/// arrive par la charge utile sans rien autoriser : il désigne une version,
/// le refus se décide dans la transaction.
export const modifierUtilisateurAction = adminActionClient
  .inputSchema(modifierUtilisateurSchema)
  .action(async ({ parsedInput, ctx: { admin } }) => {
    const resultat = await modifierUtilisateur(parsedInput, admin.id);

    if (!resultat.ok) {
      return { error: messageRefusModificationUtilisateur(resultat) };
    }

    if (resultat.changements.length === 0) {
      redirect(`${CHEMIN_ADMIN_UTILISATEURS}?inchange=1`);
    }

    revalidationUtilisateurs();

    redirect(`${CHEMIN_ADMIN_UTILISATEURS}?modifie=${parsedInput.id}`);
  });
