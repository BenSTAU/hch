"use server";

import { redirect } from "next/navigation";

import { hashPassword } from "@/lib/auth/password";
import { checkPasswordPolicy } from "@/lib/auth/password-policy";
import {
  hashVerificationToken,
  verificationTokenState,
} from "@/lib/auth/verification-token";
import {
  acceptInvitationWithToken,
  findInvitationToken,
} from "@/lib/db/queries/auth";
import { actionClient } from "@/lib/safe-action";
import {
  resetPasswordSchema,
  type SetPasswordFormState,
} from "@/lib/validations/auth";

import { versEtatDefinirMotDePasse } from "./set-password-state";

/// `US-UTILISATEUR-AJOUTER` §Cas nominal : le compte devient actif quand le mot
/// de passe est défini. Même destination que l'activation, dont le message
/// « Compte activé, vous pouvez vous connecter » vaut ici. Aucune session
/// ouverte au passage : le contenu d'une boîte email ne vaut pas identifiant.
const AFTER_INVITATION = "/connexion?compte=active";

/// Acceptation d'une invitation (T-B1-05). Anonyme par nature : l'invité n'a
/// pas encore de mot de passe, le jeton est sa seule preuve. Ce chemin peut
/// dire pourquoi il refuse, le jeton étant un secret de 256 bits.
export const acceptInvitation = actionClient
  .inputSchema(resetPasswordSchema)
  .action(async ({ parsedInput: { token, password } }) => {
    const stored = await findInvitationToken(hashVerificationToken(token));
    if (!stored) return { outcome: "invalid" as const };

    const now = new Date();
    const etat = verificationTokenState(stored, now);

    // « Déjà utilisé » AVANT l'éligibilité : un invité qui a déjà choisi son
    // mot de passe n'est plus « invité », et « connectez-vous » le sert mieux
    // que « lien invalide ».
    if (etat === "already_used") return { outcome: etat };
    if (stored.account === null) return { outcome: "invalid" as const };
    if (etat !== "valid") return { outcome: etat };

    // ADR-018 §4 : termes du contexte lus sur le compte INVITÉ, ceux que
    // l'administrateur a saisis. Un refus ne consomme pas le jeton.
    const politique = checkPasswordPolicy(password, stored.account);
    if (!politique.ok) return { policy: politique.reason };

    const passwordHash = await hashPassword(password);
    const pose = await acceptInvitationWithToken({
      tokenId: stored.id,
      userId: stored.userId,
      passwordHash,
      now,
    });

    // Course perdue, jeton échu, ou compte qui n'est plus un invité depuis la
    // lecture.
    if (!pose) return { outcome: "already_used" as const };

    // Hors de tout try/catch : `redirect()` fonctionne par throw.
    redirect(AFTER_INVITATION);
  });

/// Adaptateur `useActionState`, partagé avec la réinitialisation.
export async function acceptInvitationFormAction(
  _prevState: SetPasswordFormState,
  formData: FormData,
): Promise<SetPasswordFormState> {
  const champ = (nom: string): string => String(formData.get(nom) ?? "");

  return versEtatDefinirMotDePasse(
    await acceptInvitation({
      token: champ("token"),
      password: champ("password"),
      passwordConfirmation: champ("passwordConfirmation"),
    }),
  );
}
