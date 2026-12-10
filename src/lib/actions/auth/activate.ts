"use server";

import { redirect } from "next/navigation";

import { safeNextPath } from "@/lib/auth/next-path";
import {
  generateVerificationToken,
  hashVerificationToken,
  verificationTokenExpiry,
} from "@/lib/auth/verification-token";
import { isPrismaError, PRISMA_RECORD_NOT_FOUND } from "@/lib/db/prisma-error";
import {
  activateAccountWithToken,
  findAccountForSignup,
  findEmailVerificationToken,
  replacePendingEmailVerificationToken,
} from "@/lib/db/queries/auth";
import { sendActivationEmail } from "@/lib/email/activation";
import { dispatchEmail } from "@/lib/email/dispatch";
import { sendInvitationEmail } from "@/lib/email/invitation";
import {
  ACTIVATION_RESEND_LIMIT,
  ACTIVATION_RESEND_WINDOW_MS,
  activationRateLimitKey,
  consumeRateLimit,
} from "@/lib/rate-limit";
import { actionClient } from "@/lib/safe-action";
import {
  activationSchema,
  resendActivationSchema,
} from "@/lib/validations/auth";

/// `US-COMPTE-ACTIVER` §Cas nominal : « je suis redirigé vers la page de
/// connexion avec message “Compte activé, vous pouvez vous connecter” ».
///
/// Aucune session ouverte au passage, délibérément : activer n'est pas se
/// connecter, et un lien d'email qui ouvrirait une session ferait du contenu
/// d'une boîte email un identifiant suffisant.
const AFTER_ACTIVATION = "/connexion?compte=active";

/// Destination de retour transportée depuis l'inscription, quand elle venait
/// du tunnel. Passée à la page de connexion : activer ne connecte pas, le
/// retour ne peut donc pas être immédiat. `safeNextPath` arbitre, le lien vit
/// dans une boîte aux lettres et un `next` absolu en ferait un tremplin de
/// hameçonnage.
function apresActivation(next: string | undefined): string {
  const retour = safeNextPath(next);
  return retour === null
    ? AFTER_ACTIVATION
    : `${AFTER_ACTIVATION}&next=${encodeURIComponent(retour)}`;
}

/// Union discriminée des trois refus nommés par la SPEC. `invalid` reste
/// générique - pas d'énumération des jetons valides.
export type ActivationOutcome = "expired" | "already_used" | "invalid";

export const activateAccount = actionClient
  .inputSchema(activationSchema)
  .action(async ({ parsedInput: { token, next } }) => {
    const stored = await findEmailVerificationToken(
      hashVerificationToken(token),
    );

    if (!stored) {
      return { outcome: "invalid" as const };
    }

    // La consommation AVANT l'expiration, et l'ordre porte le message le plus
    // utile : « connectez-vous » plutôt que « demandez un nouveau lien » à
    // quelqu'un dont le compte est déjà activé.
    if (stored.usedAt !== null) {
      return { outcome: "already_used" as const };
    }

    const now = new Date();
    // Frontière incluse : `expires_at` est une échéance, pas une durée de grâce.
    if (stored.expiresAt.getTime() <= now.getTime()) {
      return { outcome: "expired" as const };
    }

    try {
      await activateAccountWithToken({
        tokenId: stored.id,
        userId: stored.userId,
        now,
      });
    } catch (error) {
      // P2025 : course perdue entre deux clics simultanés, ou compte devenu
      // inéligible. Même message que pour un jeton consommé, la SPEC ne
      // distinguant pas un jeton consommé il y a une heure de celui consommé
      // il y a 40 ms. Sans cette branche, le lien mort invite à recliquer.
      if (!isPrismaError(error, PRISMA_RECORD_NOT_FOUND)) throw error;
      return { outcome: "already_used" as const };
    }

    // Hors du try : `redirect()` fonctionne par throw.
    redirect(apresActivation(next));
  });

export const resendActivation = actionClient
  .inputSchema(resendActivationSchema)
  .action(async ({ parsedInput: { email } }) => {
    // Décompté AVANT toute lecture de compte (PLAN S4 §11.2) : après, on
    // pourrait marteler l'action avec des adresses inconnues sans jamais
    // consommer de jeton.
    //
    // Une panne du quota (transaction expirée sous une rafale sur cette clé)
    // vaut refus, comme dans `signup` et `password-reset` : remontée, elle
    // rendrait une réponse que les autres issues n'ont pas.
    const verdict = await consumeRateLimit(
      activationRateLimitKey(email),
      ACTIVATION_RESEND_LIMIT,
      ACTIVATION_RESEND_WINDOW_MS,
    ).catch((error: unknown) => {
      console.error(
        `[renvoi activation] quota illisible pour ${email} :`,
        error,
      );
      return { allowed: false } as const;
    });

    const compte = await findAccountForSignup(email);

    // Un jeton d'activation déjà consommé couvre deux états que `is_active` ne
    // distingue pas - compte activé, et compte désactivé par un administrateur.
    // Aucun envoi dans les deux cas.
    const eligible =
      verdict.allowed &&
      compte !== null &&
      !compte.hasCompletedEmailVerification;

    if (eligible) {
      const { token, tokenHash } = generateVerificationToken();
      await replacePendingEmailVerificationToken({
        userId: compte.id,
        tokenHash,
        expiresAt: verificationTokenExpiry(),
      });

      // Hors du chemin de réponse : l'aller-retour SMTP ne doit pas se lire au
      // chronomètre. Cf. `src/lib/email/dispatch.ts`.
      //
      // Un compte invité reçoit l'invitation, pas l'activation : c'est son
      // recours quand le lien de 24 h a expiré (plan validé de T-B1-05).
      if (compte.hasLocalPassword) {
        dispatchEmail(`renvoi activation ${email}`, () =>
          sendActivationEmail({
            to: email,
            firstname: compte.firstname,
            token,
          }),
        );
      } else {
        dispatchEmail(`renvoi invitation ${email}`, () =>
          sendInvitationEmail({
            to: email,
            firstname: compte.firstname,
            token,
          }),
        );
      }
    }

    // Réponse identique dans TOUS les cas. Un « trop de tentatives » distinct
    // ne s'afficherait que pour les adresses ayant un compte en attente, et
    // redeviendrait un oracle d'énumération (PLAN S4 §11.2).
    return { sent: true as const };
  });

export type ActivationFormState = {
  outcome?: ActivationOutcome;
  error?: string;
};

export async function activateFormAction(
  _prevState: ActivationFormState,
  formData: FormData,
): Promise<ActivationFormState> {
  const next = formData.get("next");

  const result = await activateAccount({
    token: String(formData.get("token") ?? ""),
    // Omis plutôt que transmis vide : une clé présente à `""` n'a pas le même
    // sens qu'une clé absente.
    ...(typeof next === "string" && next !== "" ? { next } : {}),
  });

  // Succès : `activateAccount` a déjà redirigé par throw. Un jeton malformé
  // n'atteint pas l'action, le schéma le refuse et « lien invalide » convient.
  if (result?.data?.outcome) {
    return { outcome: result.data.outcome };
  }

  if (result?.serverError) {
    return { error: result.serverError };
  }

  return { outcome: "invalid" };
}

export type ResendFormState = {
  sent?: boolean;
  error?: string;
};

export async function resendActivationFormAction(
  _prevState: ResendFormState,
  formData: FormData,
): Promise<ResendFormState> {
  const result = await resendActivation({
    email: String(formData.get("email") ?? ""),
  });

  // L'action répond `{ sent: true }` quoi qu'il advienne du transport. Ne
  // restent que deux motifs de retour distinct, dont aucun ne dépend de
  // l'existence du compte : adresse mal formée, et panne serveur.
  if (result?.validationErrors) {
    return { error: "Renseignez une adresse email valide." };
  }

  if (result?.serverError) {
    return { error: result.serverError };
  }

  return { sent: true };
}
