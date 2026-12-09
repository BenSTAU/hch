import "server-only";

import { createHash, randomBytes } from "node:crypto";

/// Jetons à usage unique de `verification_tokens`. Pattern imposé par
/// [[mcd-dictionnaire]] : 32 octets aléatoires URL-safe dans l'email, SHA-256
/// en base, comparaison sur le hash. Le clair ne vit que dans l'URL, donc une
/// fuite de base ne donne aucun lien utilisable.
///
/// Pas de bcrypt, et ce n'est pas un oubli : il protège un secret à faible
/// entropie contre une attaque hors ligne. 32 octets aléatoires ne se devinent
/// pas, et le coût se paierait à chaque clic sur un lien.

/// 24 h - `US-COMPTE-ACTIVER` §Cas d'erreur.
export const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

/// 1 h - `US-COMPTE-MOT-DE-PASSE-OUBLIE`. Le contraste avec l'activation est
/// délibéré : la surface d'attaque d'un reset est plus large.
export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

/// `base64url` et non `base64` : le jeton voyage dans une query string, où un
/// `+`, un `/` ou un `=` se fait ré-encoder par le client de messagerie ou le
/// navigateur, et le hash ne correspond alors plus à rien.
export function generateVerificationToken(): {
  token: string;
  tokenHash: string;
} {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashVerificationToken(token) };
}

export function hashVerificationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function verificationTokenExpiry(now: Date = new Date()): Date {
  return new Date(now.getTime() + EMAIL_VERIFICATION_TTL_MS);
}

export function passwordResetTokenExpiry(now: Date = new Date()): Date {
  return new Date(now.getTime() + PASSWORD_RESET_TTL_MS);
}

export type VerificationTokenState = "valid" | "expired" | "already_used";

/// La consommation AVANT l'échéance : « déjà utilisé, connectez-vous » sert
/// mieux que « refaites une demande » quelqu'un qui a déjà abouti. Frontière
/// incluse, `expires_at` est une échéance et non une durée de grâce.
export function verificationTokenState(
  token: { usedAt: Date | null; expiresAt: Date },
  now: Date,
): VerificationTokenState {
  if (token.usedAt !== null) return "already_used";
  if (token.expiresAt.getTime() <= now.getTime()) return "expired";
  return "valid";
}
