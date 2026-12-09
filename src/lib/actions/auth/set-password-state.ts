import {
  PASSWORD_POLICY_MESSAGES,
  type SetPasswordField,
  type SetPasswordFormState,
  type SetPasswordLinkRefusal,
} from "@/lib/validations/auth";

/// Lecture du résultat d'une action « Définir un mot de passe » en état de
/// formulaire, partagée par la réinitialisation (T-V3-05) et l'invitation
/// (T-B1-05). Hors des modules `"use server"`, qui n'exportent que des
/// fonctions asynchrones.

export type ResultatDefinirMotDePasse =
  | {
      data?:
        | { outcome: SetPasswordLinkRefusal }
        | { policy: keyof typeof PASSWORD_POLICY_MESSAGES }
        | undefined;
      serverError?: string | undefined;
      validationErrors?: unknown;
    }
  | undefined;

const CHAMPS: readonly SetPasswordField[] = [
  "password",
  "passwordConfirmation",
];

export function versEtatDefinirMotDePasse(
  result: ResultatDefinirMotDePasse,
): SetPasswordFormState {
  // Succès : l'action a déjà redirigé par throw.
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
  // du testeur de T-V3-05).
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
