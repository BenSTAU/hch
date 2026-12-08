import "server-only";

import commonPasswords from "./common-passwords.json";

/// Politique d'un mot de passe NEUF (ADR-018 §4) : liste noire et termes du
/// contexte, vérifiés à la création, au changement et à la réinitialisation,
/// jamais à la connexion. La longueur se contrôle dans `signupSchema`
/// (`src/lib/validations/auth.ts`), qui peut voyager côté client ; la liste,
/// elle, reste sur le serveur.

/// Liste embarquée, en minuscules et sous forme NFC. Provenance, licence et
/// filtrage : `docs/external/common-passwords.md`.
const COMMON_PASSWORDS: ReadonlySet<string> = new Set(commonPasswords);

/// Le nom du service et celui du client fictif, sous la forme que compare
/// `fold` (sans accents, séparateurs ni casse).
const SERVICE_TERMS = ["homecyclhome", "lecyclelyonnais"];

/// Un terme plus court bloquerait trop : un prénom « Al » refuserait
/// « albatros » (seuil tranché au plan de T-B1-04).
const MIN_CONTEXT_TERM_LENGTH = 4;

export type PasswordPolicyContext = {
  email: string;
  firstname?: string | undefined;
  lastname?: string | undefined;
};

export type PasswordPolicyResult =
  { ok: true } | { ok: false; reason: "common" | "context" };

/// Ramène un texte à ses seules lettres et chiffres, sans accents ni casse :
/// « H.é.l.è.n.e » et « helene » désignent le même terme (NIST : les termes du
/// contexte « and derivatives thereof »).
function fold(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

export function checkPasswordPolicy(
  password: string,
  context: PasswordPolicyContext,
): PasswordPolicyResult {
  if (COMMON_PASSWORDS.has(password.normalize("NFC").toLowerCase())) {
    return { ok: false, reason: "common" };
  }

  const folded = fold(password);
  const terms = [
    ...SERVICE_TERMS,
    context.email.split("@")[0] ?? "",
    context.firstname ?? "",
    context.lastname ?? "",
  ]
    .map(fold)
    .filter((term) => term.length >= MIN_CONTEXT_TERM_LENGTH);

  if (terms.some((term) => folded.includes(term))) {
    return { ok: false, reason: "context" };
  }
  return { ok: true };
}
