"use server";

import { redirect } from "next/navigation";

import { hashPassword } from "@/lib/auth/password";
import { checkPasswordPolicy } from "@/lib/auth/password-policy";
import {
  generateVerificationToken,
  hashVerificationToken,
  passwordResetTokenExpiry,
  verificationTokenState,
} from "@/lib/auth/verification-token";
import {
  findAccountForPasswordReset,
  findPasswordResetToken,
  replacePendingPasswordResetToken,
  resetPasswordWithToken,
} from "@/lib/db/queries/auth";
import { dispatchEmail } from "@/lib/email/dispatch";
import { sendPasswordChangedEmail } from "@/lib/email/mot-de-passe-modifie";
import { sendPasswordResetEmail } from "@/lib/email/reinitialisation";
import {
  PASSWORD_RESET_LIMIT,
  PASSWORD_RESET_WINDOW_MS,
  clearRateLimit,
  consumeRateLimit,
  loginRateLimitKey,
  passwordResetRateLimitKey,
} from "@/lib/rate-limit";
import { actionClient } from "@/lib/safe-action";
import {
  PASSWORD_POLICY_MESSAGES,
  forgotPasswordSchema,
  resetPasswordSchema,
  type SetPasswordField,
  type SetPasswordFormState,
} from "@/lib/validations/auth";

/// `US-COMPTE-MOT-DE-PASSE-OUBLIE` §Cas nominal : « redirigé vers
/// `US-COMPTE-CONNECTER` avec message ». Aucune session ouverte au passage,
/// même motif qu'à l'activation : le contenu d'une boîte email ne vaut pas
/// identifiant.
const AFTER_RESET = "/connexion?mot-de-passe=modifie";

/// La demande. **Une seule réponse, quoi qu'il advienne** : compte inconnu,
/// inactif ou sans mot de passe local, quota dépassé, panne du quota ou de
/// l'écriture du jeton (Constitution §4.2, constats B1 et B2 de la PR #63).
export const requestPasswordReset = actionClient
  .inputSchema(forgotPasswordSchema)
  .action(async ({ parsedInput: { email } }) => {
    // AVANT la lecture du compte et sur tous les chemins (PLAN S4 §11.2). Une
    // panne vaut refus : remontée, elle ne frapperait que les adresses dont
    // la clé est sous rafale.
    const verdict = await consumeRateLimit(
      passwordResetRateLimitKey(email),
      PASSWORD_RESET_LIMIT,
      PASSWORD_RESET_WINDOW_MS,
    ).catch((error: unknown) => {
      console.error(
        `[reinitialisation] quota illisible pour ${email} :`,
        error,
      );
      return { allowed: false } as const;
    });

    // Lue même au-delà du plafond, pour que ce chemin ne réponde pas plus
    // vite. Une panne ici remonte : elle frappe toutes les adresses pareil.
    const compte = await findAccountForPasswordReset(email);

    if (verdict.allowed && compte) {
      // Seul ce chemin écrit : une panne qui remonterait dirait l'existence
      // du compte. Journalisée, jamais avalée.
      try {
        const { token, tokenHash } = generateVerificationToken();
        await replacePendingPasswordResetToken({
          userId: compte.id,
          tokenHash,
          expiresAt: passwordResetTokenExpiry(),
        });

        // Hors du chemin de réponse, cf. `src/lib/email/dispatch.ts`.
        dispatchEmail(`reinitialisation ${email}`, () =>
          sendPasswordResetEmail({
            to: email,
            firstname: compte.firstname,
            token,
          }),
        );
      } catch (error) {
        console.error(
          `[reinitialisation] jeton non émis pour ${email} :`,
          error,
        );
      }
    }

    return { sent: true as const };
  });

/// La réinitialisation. Ce chemin peut dire pourquoi il refuse : le jeton est
/// un secret de 256 bits, son porteur n'apprend rien qu'il ne sache déjà.
export const resetPassword = actionClient
  .inputSchema(resetPasswordSchema)
  .action(async ({ parsedInput: { token, password } }) => {
    const stored = await findPasswordResetToken(hashVerificationToken(token));

    // Compte devenu inéligible depuis l'émission : même message qu'un jeton
    // inconnu, rien n'est écrit.
    if (!stored || stored.account === null) {
      return { outcome: "invalid" as const };
    }

    const now = new Date();
    const etat = verificationTokenState(stored, now);
    if (etat !== "valid") return { outcome: etat };

    // Un refus de politique ne consomme pas le jeton : la personne corrige et
    // revalide (SPEC §Cas d'erreur, ajouté le 2026-11-09).
    const politique = checkPasswordPolicy(password, stored.account);
    if (!politique.ok) return { policy: politique.reason };

    const passwordHash = await hashPassword(password);
    const pose = await resetPasswordWithToken({
      tokenId: stored.id,
      userId: stored.userId,
      passwordHash,
      now,
    });

    // Course perdue, ou jeton échu entre la lecture et l'écriture.
    if (!pose) return { outcome: "already_used" as const };

    const { email, firstname } = stored.account;

    // Le verrou de connexion armé avant la réinitialisation fermerait le
    // compte à qui vient de prouver qu'il tient la boîte (plan validé, point
    // 6). Son échec n'annule pas un mot de passe déjà posé.
    await clearRateLimit(loginRateLimitKey(email)).catch((error: unknown) => {
      console.error(
        `[reinitialisation] verrou de connexion non effacé pour ${email} :`,
        error,
      );
    });

    dispatchEmail(`mot de passe modifie ${email}`, () =>
      sendPasswordChangedEmail({ to: email, firstname }),
    );

    // Hors de tout try/catch : `redirect()` fonctionne par throw.
    redirect(AFTER_RESET);
  });

export type ForgotPasswordFormState = {
  sent?: boolean;
  error?: string;
};

/// Adaptateur `useActionState`, même motif que le renvoi d'activation.
export async function requestPasswordResetFormAction(
  _prevState: ForgotPasswordFormState,
  formData: FormData,
): Promise<ForgotPasswordFormState> {
  const result = await requestPasswordReset({
    email: String(formData.get("email") ?? ""),
  });

  // Deux retours distincts seulement, dont aucun ne dépend de l'existence du
  // compte : adresse mal formée, et panne serveur.
  if (result?.validationErrors) {
    return { error: "Renseignez une adresse email valide." };
  }
  if (result?.serverError) {
    return { error: result.serverError };
  }
  return { sent: true };
}

const CHAMPS: readonly SetPasswordField[] = [
  "password",
  "passwordConfirmation",
];

export async function resetPasswordFormAction(
  _prevState: SetPasswordFormState,
  formData: FormData,
): Promise<SetPasswordFormState> {
  const champ = (nom: string): string => String(formData.get(nom) ?? "");

  const result = await resetPassword({
    token: champ("token"),
    password: champ("password"),
    passwordConfirmation: champ("passwordConfirmation"),
  });

  // Succès : `resetPassword` a déjà redirigé par throw.
  const data = result?.data;
  if (data && "outcome" in data) {
    return { outcome: data.outcome };
  }
  if (data && "policy" in data) {
    return {
      error: "Vérifiez les champs du formulaire.",
      fieldErrors: { password: PASSWORD_POLICY_MESSAGES[data.policy] },
    };
  }

  if (result?.serverError) {
    return { error: result.serverError };
  }

  // Un jeton malformé passe avant les champs : aucune correction de saisie
  // ne le rendrait utilisable.
  if (premierMessage(result?.validationErrors, "token") !== undefined) {
    return { outcome: "invalid" };
  }

  const fieldErrors: Partial<Record<SetPasswordField, string>> = {};
  for (const nom of CHAMPS) {
    const message = premierMessage(result?.validationErrors, nom);
    if (message !== undefined) fieldErrors[nom] = message;
  }

  // Sans message de champ, le repli reste une erreur de formulaire : un
  // « Lien invalide » retirerait le formulaire sur un lien bon (constat B2
  // du testeur).
  return Object.keys(fieldErrors).length > 0
    ? { error: "Vérifiez les champs du formulaire.", fieldErrors }
    : { error: "Vérifiez les champs du formulaire." };
}

/// Même lecture défensive qu'à l'inscription : la forme
/// `{ champ: { _errors: string[] } }` appartient à next-safe-action.
function premierMessage(erreurs: unknown, champ: string): string | undefined {
  if (typeof erreurs !== "object" || erreurs === null) return undefined;

  const entree = (erreurs as Record<string, unknown>)[champ];
  if (typeof entree !== "object" || entree === null) return undefined;

  const liste = (entree as { _errors?: unknown })._errors;
  return Array.isArray(liste) && typeof liste[0] === "string"
    ? liste[0]
    : undefined;
}
