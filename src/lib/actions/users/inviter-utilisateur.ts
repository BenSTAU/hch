"use server";

import { redirect } from "next/navigation";

import {
  generateVerificationToken,
  verificationTokenExpiry,
} from "@/lib/auth/verification-token";
import { inviterUtilisateur } from "@/lib/db/queries/users";
import { dispatchEmail } from "@/lib/email/dispatch";
import { sendInvitationEmail } from "@/lib/email/invitation";
import { CHEMIN_ADMIN_UTILISATEURS } from "@/lib/routes";
import { adminActionClient } from "@/lib/safe-action";
import { inviterUtilisateurSchema } from "@/lib/validations/users";

import { messageRefusInvitation } from "./messages";
import { revalidationUtilisateurs } from "./revalidation";

/// Invitation d'un utilisateur - `US-UTILISATEUR-AJOUTER` (T-B1-05).
///
/// Le jeton clair ne vit que dans l'email ; son hash part en base avec le
/// compte. L'envoi n'a lieu qu'après la transaction, hors du chemin de
/// réponse : un échec SMTP est journalisé par `dispatchEmail` (ADR-017), et le
/// recours de l'invité est le renvoi depuis la page de connexion.
export const inviterUtilisateurAction = adminActionClient
  .inputSchema(inviterUtilisateurSchema)
  .action(async ({ parsedInput, ctx: { admin } }) => {
    const { token, tokenHash } = generateVerificationToken();
    const resultat = await inviterUtilisateur(parsedInput, admin.id, {
      tokenHash,
      expiresAt: verificationTokenExpiry(),
    });

    if (!resultat.ok) return { error: messageRefusInvitation(resultat) };

    dispatchEmail(`invitation ${resultat.email}`, () =>
      sendInvitationEmail({
        to: resultat.email,
        firstname: resultat.firstname,
        token,
      }),
    );

    revalidationUtilisateurs();

    // L'IDENTIFIANT voyage dans l'URL, jamais l'adresse : la liste relit
    // l'email en base, rien ne peut forger « Invitation envoyée à X ».
    redirect(`${CHEMIN_ADMIN_UTILISATEURS}?invite=${resultat.id}`);
  });
