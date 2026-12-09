import "server-only";

import { redirect } from "next/navigation";
import { cache } from "react";

import { findUserById } from "@/lib/db/queries/auth";

import { readSessionToken, type SessionPayload } from "./session";

export type CurrentUser = {
  id: string;
  email: string;
  firstname: string;
  lastname: string;
  roles: string[];
};

/// La charge utile du jeton, après lecture du compte.
///
/// `cache()` de React : la portée est la requête en cours, et sans lui un
/// rendu qui vérifie la session dans trois composants serveur relit le cookie
/// et le signe trois fois.
///
/// ⚠️ La vérification réelle se fait dans ce module, **jamais** dans
/// `src/proxy.ts` : leçon structurelle de la CVE-2025-29927, conservée après
/// le correctif.
///
/// ⚠️ Elle LIT le compte, comme `getOptionalUser` : sans cette lecture, un
/// jeton révoqué (ADR-018 §8) ou celui d'un compte fermé passerait. Les rôles
/// rendus restent ceux du jeton, donc périmés jusqu'à 7 jours ; une garde de
/// rôle passe par `src/lib/auth/permissions.ts`, qui lit la base.
export const verifySession = cache(async (): Promise<SessionPayload> => {
  const account = await readAccount();
  if (!account) redirect("/connexion");
  return account.session;
});

/// ADR-018 §8. Comparaison À LA SECONDE : `iat` est en secondes entières, la
/// colonne en microsecondes. Comparée telle quelle, une connexion faite dans
/// la seconde qui suit une réinitialisation serait refusée aussitôt. Le prix,
/// assumé au plan de T-B1-04 : un jeton émis dans la même seconde, juste avant
/// la révocation, survit.
function isRevoked(iat: number, sessionsRevokedAt: Date | null): boolean {
  if (!sessionsRevokedAt) return false;
  return iat < Math.floor(sessionsRevokedAt.getTime() / 1000);
}

/// Lecture **non redirigeante** de l'utilisateur courant, `null` quand il n'y a
/// pas de session utilisable. Pour les surfaces publiques qui s'adaptent à une
/// session sans l'exiger : `getCurrentUser` y redirigerait un visiteur anonyme
/// vers `/connexion`, sur une page que la Constitution §5.1 ouvre à tous.
///
/// ⚠️ Ce n'est **pas** une garde : elle n'autorise rien, elle renseigne. Les
/// contrôles d'accès restent dans `permissions.ts`.
export const getOptionalUser = cache(
  async (): Promise<CurrentUser | null> => (await readAccount())?.user ?? null,
);

/// Le jeton, puis le compte qu'il désigne : la lecture commune aux trois
/// portes, une fois par requête.
const readAccount = cache(
  async (): Promise<{ session: SessionPayload; user: CurrentUser } | null> => {
    const session = await readSessionToken();
    if (!session) return null;

    // La session peut survivre à l'utilisateur qu'elle désigne : compte
    // désactivé, pseudonymisé, ou supprimé depuis l'émission du jeton. Un JWT
    // valide ne prouve pas que le compte l'est encore.
    const user = await findUserById(session.sub);
    if (!user) return null;
    if (isRevoked(session.iat, user.sessionsRevokedAt)) return null;

    // Projection explicite, et non un simple passe-plat de la requête. Le
    // `select` de `findUserById` fait déjà le tri, mais s'y fier seul rendrait
    // toute future extension de ce select silencieusement fuyante. Le DTO est
    // décidé ici, à la frontière, pas dans la couche d'accès.
    return {
      session,
      user: {
        id: user.id,
        email: user.email,
        firstname: user.firstname,
        lastname: user.lastname,
        roles: user.roles,
      },
    };
  },
);

/// Renvoie un DTO, jamais l'entité Prisma : le téléphone, `deletedAt` et les
/// horodatages n'ont aucune raison de traverser la frontière serveur/client
/// (CLAUDE.md §Authentication).
export const getCurrentUser = cache(async (): Promise<CurrentUser> => {
  const user = await getOptionalUser();
  if (!user) redirect("/connexion");
  return user;
});
