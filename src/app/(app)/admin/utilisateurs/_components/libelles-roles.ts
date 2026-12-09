import { ROLE_ADMIN, ROLE_CLIENT, ROLE_TECH } from "@/lib/auth/roles";
import type { StatutCompte } from "@/lib/db/queries/users";

/// Libellés de l'écran « Utilisateurs ». Ordre d'affichage : du rôle le plus
/// courant au plus sensible.
export const ROLES_AFFICHES = [
  { role: ROLE_CLIENT, libelle: "Client" },
  { role: ROLE_TECH, libelle: "Technicien" },
  { role: ROLE_ADMIN, libelle: "Administrateur" },
] as const;

export function libelleRole(role: string): string {
  return ROLES_AFFICHES.find((entree) => entree.role === role)?.libelle ?? role;
}

/// `US-UTILISATEUR-LISTER` : « actif, désactivé, activation en attente ».
export const LIBELLES_STATUT: Record<StatutCompte, string> = {
  actif: "Actif",
  desactive: "Désactivé",
  en_attente: "Activation en attente",
};

/// Variante du badge de statut, partagée par les deux tableaux de l'écran.
export const VARIANTE_STATUT = {
  actif: "secondary",
  desactive: "outline",
  en_attente: "outline",
} as const satisfies Record<StatutCompte, string>;
