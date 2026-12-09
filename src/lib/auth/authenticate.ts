import "server-only";

import {
  findUserForLogin,
  replaceLocalPasswordHash,
} from "@/lib/db/queries/auth";

import { hashPassword, needsRehash, verifyPassword } from "./password";

export type AuthenticatedUser = {
  id: string;
  roles: string[];
};

/// Union discriminée plutôt qu'un `User | null` : la branche d'échec ne porte
/// **aucun motif**, et c'est délibéré. Un `reason` ici finirait tôt ou tard
/// dans un message d'erreur, et l'anti-énumération tomberait sans que personne
/// ne s'en aperçoive (Constitution §4.2, SPEC §6.1).
export type AuthenticationResult =
  { ok: true; user: AuthenticatedUser } | { ok: false };

const REFUSED: AuthenticationResult = { ok: false };

export async function authenticateWithPassword(
  email: string,
  password: string,
): Promise<AuthenticationResult> {
  const user = await findUserForLogin(email);
  const stored = user?.authProviders[0]?.passwordHash ?? null;

  // Les quatre causes de refus (email inconnu, pas de provider local, mot de
  // passe faux, compte désactivé) produisent le même objet ET consomment le
  // même temps : sans hash à vérifier, `verifyPassword` calcule le leurre.
  const ok = await verifyPassword(password, stored);
  if (!user || !stored || !ok) return REFUSED;

  // Après le hachage, délibérément : remonter ce garde rouvrirait le canal que
  // le leurre vient de fermer.
  if (!user.isActive) return REFUSED;

  // Migration au login (ADR-018 §3), sur connexion réussie seulement.
  if (needsRehash(stored)) await upgradeHash(user.id, stored, password);

  return { ok: true, user: { id: user.id, roles: user.roles } };
}

/// Le recalcul améliore le stockage sans conditionner l'accès : un échec se
/// journalise et la connexion suivante réessaie. Il ne touche pas à
/// `sessions_revoked_at`, ce n'est pas un changement de mot de passe.
async function upgradeHash(
  userId: string,
  oldHash: string,
  password: string,
): Promise<void> {
  try {
    await replaceLocalPasswordHash({
      userId,
      ancienHash: oldHash,
      nouveauHash: await hashPassword(password),
    });
  } catch (error) {
    console.error(`[auth] recalcul du hash de ${userId} impossible :`, error);
  }
}
