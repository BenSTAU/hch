import { z } from "zod";

import { ROLE_ADMIN, ROLE_CLIENT, ROLE_TECH } from "@/lib/auth/roles";

import {
  emailCompteField,
  nomField,
  normaliserTelephoneFr,
  PASSWORD_MAX_LENGTH,
  passwordLength,
  TELEPHONE_INVALIDE,
  telephoneE164Valide,
} from "./auth";

/// Schémas du domaine `users`.

/// Le mot de passe courant, seule charge utile de la suppression de compte.
///
/// Aucune règle de complexité, même motif qu'à la connexion : la contrôler ici
/// révélerait la politique appliquée aux comptes existants. Le plafond, lui,
/// n'est pas décoratif : un mot de passe d'un mégaoctet est un hachage coûteux
/// offert sur un endpoint POST public. C'est celui de la politique (ADR-018
/// §4), compté pareil : aucun mot de passe valide ne le dépasse.
export const supprimerCompteSchema = z.object({
  motDePasse: z
    .string()
    .min(1, "Renseignez votre mot de passe pour confirmer")
    .refine(
      (valeur) => passwordLength(valeur) <= PASSWORD_MAX_LENGTH,
      "Mot de passe trop long",
    ),
});

export type SupprimerCompteInput = z.infer<typeof supprimerCompteSchema>;

// ─────────────────────────────────────────────────────────────────────────
// Écran « Utilisateurs » - `US-UTILISATEUR-LISTER`, `-AJOUTER`, `-MODIFIER`,
// `-SUPPRIMER` (T-B1-05). Messages repris de la SPEC.
// ─────────────────────────────────────────────────────────────────────────

/// Les trois rôles assignables, dans l'ordre canonique des tableaux écrits en
/// base : celui du jeton de version et de l'audit.
export const ROLES_ASSIGNABLES = [ROLE_ADMIN, ROLE_CLIENT, ROLE_TECH] as const;

/// Dédoublonnés et triés : deux ordres de cases cochées ne font pas deux
/// états (patron, règle 4). Un rôle hors des trois tombe au parsing, aucune
/// autre chaîne ne s'écrit dans `users.roles`.
///
/// Entrée en `string[]` et non en enum : c'est ce que produisent des cases
/// cochées, et le type de l'action reste celui de l'écran.
const rolesSchema = z
  .array(z.string())
  .min(1, "Au moins un rôle est requis")
  .refine(
    (roles) =>
      roles.every((role) =>
        (ROLES_ASSIGNABLES as readonly string[]).includes(role),
      ),
    "Rôle inconnu",
  )
  .transform((roles) =>
    ROLES_ASSIGNABLES.filter((role) => roles.includes(role)),
  );

/// Vide vaut NULL, pas `""` : le CHECK E.164 refuse la chaîne vide, et NULL
/// est l'état « pas de téléphone ». Même normalisation qu'à l'inscription.
const telephoneSchema = z
  .string()
  .trim()
  .transform((valeur) => normaliserTelephoneFr(valeur) ?? null)
  .refine(
    (valeur) => valeur === null || telephoneE164Valide(valeur),
    TELEPHONE_INVALIDE,
  );

/// Invitation - `US-UTILISATEUR-AJOUTER`. Ni mot de passe (l'invité le
/// choisit), ni statut (le compte naît inactif), ni téléphone (l'US ne le
/// saisit pas).
export const inviterUtilisateurSchema = z.object({
  firstname: nomField,
  lastname: nomField,
  email: emailCompteField,
  roles: rolesSchema,
});

/// Fiche - `US-UTILISATEUR-MODIFIER`. **Pas d'email** : l'administrateur ne
/// le modifie pas (§Contexte, décision du 2026-11-09). Pas de statut non plus,
/// qui a sa propre action et sa confirmation.
export const modifierUtilisateurSchema = z.object({
  id: z.uuid(),
  version: z.string().min(1),
  firstname: nomField,
  lastname: nomField,
  phone: telephoneSchema,
  roles: rolesSchema,
});

/// Désactivation et réactivation - `US-UTILISATEUR-SUPPRIMER`.
export const activiteUtilisateurSchema = z.object({
  id: z.uuid(),
  version: z.string().min(1),
  actif: z.boolean(),
});

/// Fiche client - `US-CLIENT-MODIFIER` (T-B1-06). Ni email ni rôles : « il ne
/// modifie ni l'email ni les rôles » (§Contexte). L'interdit tient ici, au
/// schéma : une clé `roles` glissée dans la charge utile tombe au parsing.
export const modifierClientSchema = z.object({
  id: z.uuid(),
  version: z.string().min(1),
  firstname: nomField,
  lastname: nomField,
  phone: telephoneSchema,
});

export type InviterUtilisateurInput = z.infer<typeof inviterUtilisateurSchema>;
export type ModifierUtilisateurInput = z.infer<
  typeof modifierUtilisateurSchema
>;
export type ModifierClientInput = z.infer<typeof modifierClientSchema>;
export type ActiviteUtilisateurInput = z.infer<
  typeof activiteUtilisateurSchema
>;

/// Les quatre filtres de `US-UTILISATEUR-LISTER` (tous, clients, techniciens,
/// administrateurs). Ici et non dans la requête, `server-only` : le filtre de
/// l'écran en a besoin.
export const FILTRES_ROLE = {
  tous: null,
  clients: ROLE_CLIENT,
  techniciens: ROLE_TECH,
  administrateurs: ROLE_ADMIN,
} as const;

export type FiltreRole = keyof typeof FILTRES_ROLE;

/// Bornée à la largeur de `users.email`, la plus longue des colonnes cherchées.
const LONGUEUR_RECHERCHE = 180;

function estFiltreRole(valeur: string | undefined): valeur is FiltreRole {
  return valeur !== undefined && Object.hasOwn(FILTRES_ROLE, valeur);
}

/// Lecture du `searchParams` de la liste. Une valeur illisible retombe au
/// défaut au lieu de faire échouer la page (patron, pièce « Filtre de liste »).
export function lireListeUtilisateurs(parametres: {
  role?: string | undefined;
  page?: string | undefined;
  q?: string | undefined;
}): { role: FiltreRole; page: number; recherche: string } {
  const page = Number(parametres.page);

  return {
    role: estFiltreRole(parametres.role) ? parametres.role : "tous",
    page: Number.isInteger(page) && page > 0 ? page : 1,
    recherche: (parametres.q ?? "").trim().slice(0, LONGUEUR_RECHERCHE),
  };
}

/// Les deux tris du filtre « Clients » (`US-CLIENT-LISTER` : « trier par nom
/// ou par date d'inscription »). Les autres filtres n'en ont pas (note du
/// 2026-12-09 de `US-UTILISATEUR-LISTER`).
export const TRIS_CLIENTS = ["nom", "inscription"] as const;
export type TriClients = (typeof TRIS_CLIENTS)[number];
export type SensTriClients = "asc" | "desc";

/// Lecture du tri. Un tri ou un sens inconnu retombe au défaut, le nom
/// croissant : un tri inconnu passé à Prisma serait une injection de clé.
export function lireTriClients(parametres: {
  tri?: string | undefined;
  sens?: string | undefined;
}): { tri: TriClients; sens: SensTriClients } {
  const tri = TRIS_CLIENTS.find((candidat) => candidat === parametres.tri);

  return {
    tri: tri ?? "nom",
    sens: parametres.sens === "desc" ? "desc" : "asc",
  };
}
