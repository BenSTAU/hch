"use server";

import { redirect } from "next/navigation";

import { changerActiviteUtilisateur } from "@/lib/db/queries/users";
import { CHEMIN_ADMIN_UTILISATEURS } from "@/lib/routes";
import { adminActionClient } from "@/lib/safe-action";
import { activiteUtilisateurSchema } from "@/lib/validations/users";

import { messageRefusActivite } from "./messages";
import { revalidationUtilisateurs } from "./revalidation";

/// Désactivation et réactivation d'un compte - `US-UTILISATEUR-SUPPRIMER`
/// (T-B1-05). Une action distincte de la fiche : la SPEC veut une
/// confirmation, et l'acte n'a pas les mêmes gardes qu'une correction de nom.
export const changerActiviteUtilisateurAction = adminActionClient
  .inputSchema(activiteUtilisateurSchema)
  .action(async ({ parsedInput, ctx: { admin } }) => {
    const resultat = await changerActiviteUtilisateur(
      parsedInput,
      admin.id,
      new Date(),
    );

    if (!resultat.ok) return { error: messageRefusActivite(resultat) };

    if (!resultat.change) redirect(`${CHEMIN_ADMIN_UTILISATEURS}?inchange=1`);

    revalidationUtilisateurs();

    const marqueur = parsedInput.actif ? "reactive" : "desactive";
    redirect(`${CHEMIN_ADMIN_UTILISATEURS}?${marqueur}=${parsedInput.id}`);
  });
