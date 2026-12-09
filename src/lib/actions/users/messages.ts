import type {
  ResultatActivite,
  ResultatInvitation,
  ResultatModificationClient,
  ResultatModificationUtilisateur,
} from "@/lib/db/queries/users";

/// Libellés des refus de l'écran « Utilisateurs » (T-B1-05), repris de la
/// SPEC (`US-UTILISATEUR-AJOUTER`, `-MODIFIER`, `-SUPPRIMER` §Cas d'erreur).
/// L'exhaustivité tient aux unions : un motif ajouté sans libellé ne compile
/// pas.

const PERIME = "Ce compte a été modifié entre-temps, rechargez la fiche";
const DERNIER_ADMIN = "Il doit rester au moins un administrateur actif";
/// Écrit ici, comme pour les forfaits et les produits : la SPEC ne prévoit pas
/// la fiche disparue entre son ouverture et son enregistrement.
const INTROUVABLE = "Compte introuvable";

export function messageRefusInvitation(
  echec: Extract<ResultatInvitation, { ok: false }>,
): string {
  switch (echec.reason) {
    case "email_pris":
      return "Un utilisateur existe déjà avec cet email";
  }
}

export function messageRefusModificationUtilisateur(
  echec: Extract<ResultatModificationUtilisateur, { ok: false }>,
): string {
  switch (echec.reason) {
    case "introuvable":
      return INTROUVABLE;
    case "perime":
      return PERIME;
    case "soi_admin":
      return "Vous ne pouvez pas vous retirer le rôle administrateur";
    case "dernier_admin":
      return DERNIER_ADMIN;
    case "rendez_vous":
      return `Ce technicien a ${String(echec.nombre)} rendez-vous à venir : réaffectez-les d'abord`;
  }
}

/// Fiche client - `US-CLIENT-MODIFIER` §Cas d'erreur (T-B1-06).
export function messageRefusModificationClient(
  echec: Extract<ResultatModificationClient, { ok: false }>,
): string {
  switch (echec.reason) {
    case "introuvable":
      return INTROUVABLE;
    case "perime":
      return PERIME;
  }
}

export function messageRefusActivite(
  echec: Extract<ResultatActivite, { ok: false }>,
): string {
  switch (echec.reason) {
    case "introuvable":
      return INTROUVABLE;
    case "perime":
      return PERIME;
    case "soi_meme":
      return "Vous ne pouvez pas désactiver votre propre compte";
    case "dernier_admin":
      return DERNIER_ADMIN;
    case "rendez_vous":
      return `Ce compte a ${String(echec.nombre)} rendez-vous à venir : annulez-les ou réaffectez-les d'abord`;
    case "en_attente":
      // Aucune SPEC : la fiche n'offre pas ce geste, seul un appel direct de
      // l'action y mène.
      return "Ce compte n'a pas encore été activé par son titulaire";
  }
}
