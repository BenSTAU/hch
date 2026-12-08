import { z } from "zod";

import { PASSWORD_MAX_LENGTH, passwordLength } from "./auth";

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
