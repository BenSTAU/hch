import { z } from "zod";

/// Message **volontairement identique** pour les quatre causes de refus -
/// email inconnu, mot de passe faux, compte désactivé, compte jamais activé.
/// Toute variation rouvrirait l'énumération des comptes (Constitution §4.2,
/// SPEC §6.1, US-COMPTE-CONNECTER §Cas d'erreur).
export const LOGIN_REFUSED_MESSAGE =
  "Identifiants invalides ou compte non activé : vérifiez votre email d'activation si vous venez de créer un compte";

/// `US-COMPTE-CONNECTER` §Cas d'erreur. La durée annoncée est la **constante**
/// du verrou, pas le délai restant : elle est identique pour tout le monde et
/// ne date aucune tentative. Une échéance à la seconde, elle, dirait quand le
/// 5e échec a eu lieu, donc l'activité d'un tiers sur cette adresse.
///
/// Le chiffre n'est annonçable que parce que le blocage est **ferme** : sous
/// une fenêtre glissante, aucune durée ne serait vraie, le verrou pouvant être
/// tenu indéfiniment. Écart assumé avec la SPEC, qui garde « quelques minutes ».
///
/// Ce message est distinct du refus générique, et ce n'est pas une fuite : le
/// compteur vit dans `rate_limits`, table sans clé étrangère qui compte pour
/// toute chaîne tentée. Il apparaît donc à l'identique sur une adresse qui n'a
/// aucun compte (PLAN S4 §11.2).
export const LOGIN_RATE_LIMITED_MESSAGE =
  "Trop de tentatives - réessayez dans 10 minutes";

export const loginSchema = z.object({
  // `users.email` est une VARCHAR sous index unique ordinaire, donc comparée
  // octet par octet par Postgres, et le seed écrit en minuscules : sans
  // `.toLowerCase()`, « Admin@HomeCyclHome.fr » ne trouve aucun compte.
  // Couvre la lecture seule - cf. TASKS T-J0-04 §Notes write-back PR #5 (5).
  email: z
    .string()
    .min(1, "Renseignez votre adresse email")
    .email("Format d'adresse email invalide")
    .toLowerCase(),
  // Aucune règle de complexité à la connexion : la contrôler ici révélerait la
  // politique appliquée aux comptes existants, et refuserait un ancien mot de
  // passe encore valide.
  password: z.string().min(1, "Renseignez votre mot de passe"),
  // Destination posée par `src/proxy.ts`, **non validée ici** à dessein : le
  // schéma dit que c'est du texte, `safeNextPath` dit si c'est une
  // destination. La rejeter ferait échouer une connexion par ailleurs valide,
  // donc bloquerait la connexion d'autrui par un simple lien.
  next: z.string().optional(),
});

export type LoginInput = z.infer<typeof loginSchema>;

// ─────────────────────────────────────────────────────────────────────────
// Inscription et activation - `US-COMPTE-CREER`, `US-COMPTE-ACTIVER`
// ─────────────────────────────────────────────────────────────────────────

/// Message **volontairement unique** pour les trois issues de l'inscription -
/// email libre, compte existant non activé, compte existant déjà activé
/// (US-COMPTE-CREER §Cas d'erreur, Constitution §4.2).
export const SIGNUP_ACKNOWLEDGED_MESSAGE =
  "Si un compte existe pour cet email, un email d'activation vient d'être envoyé";

// Il n'existe **aucun** message d'échec d'envoi côté utilisateur, et c'est une
// décision : la Constitution §4.2 l'emporte sur l'échec bruyant côté
// utilisateur d'ADR-017. Un tel message ne pourrait naître que sur un chemin ayant TENTÉ un
// envoi, donc jamais sur « compte déjà activé » - il classerait les adresses.
// Le bruit d'ADR-017 vit désormais dans les logs (`src/lib/email/dispatch.ts`),
// et le recours côté client est le renvoi d'activation.

/// ADR-018 §4 : de 12 à 128 caractères. Le minimum suit la CNIL (cas n°2,
/// connexion limitée en tentatives), le maximum évite qu'une entrée géante
/// coûte cher à hacher.
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

/// Longueur en **points de code** sur la forme NFC, celle qui sera hachée :
/// NIST compte chaque point de code pour un caractère, quand `.length` compte
/// « 🚲 » deux fois.
export function passwordLength(value: string): number {
  return [...value.normalize("NFC")].length;
}

/// Règles annoncées AVANT la soumission et associées au champ : WCAG 3.3.2 (AA),
/// exigé par `US-COMPTE-CREER` et `US-COMPTE-MOT-DE-PASSE-OUBLIE`
/// §Accessibilité. Libellé écrit au plan de T-B1-04 (ADR-018 §4).
export const PASSWORD_RULES_HINT =
  "De 12 à 128 caractères. Évitez les mots de passe courants et votre nom.";

/// Le mot de passe d'un compte, à la création comme à la réinitialisation.
const newPasswordField = z
  .string()
  .refine(
    (valeur) => passwordLength(valeur) >= PASSWORD_MIN_LENGTH,
    `Mot de passe : ${PASSWORD_MIN_LENGTH} caractères minimum`,
  )
  .refine(
    (valeur) => passwordLength(valeur) <= PASSWORD_MAX_LENGTH,
    `Mot de passe : ${PASSWORD_MAX_LENGTH} caractères maximum`,
  );

/// Comparées sur leur forme NFC : deux claviers peuvent composer le même
/// accent autrement, sans différence pour l'utilisateur. `path` explicite :
/// sans lui l'erreur flotte au niveau du formulaire, et aucun champ ne peut la
/// porter par `aria-describedby` (WCAG 3.3.1 AA).
function confirmationIdentique(data: {
  password: string;
  passwordConfirmation: string;
}): boolean {
  return (
    data.password.normalize("NFC") ===
    data.passwordConfirmation.normalize("NFC")
  );
}

const CONFIRMATION_DIFFERENTE = {
  message: "Les mots de passe ne correspondent pas",
  path: ["passwordConfirmation"],
};

/// Le jeton est du `base64url` de 32 octets, soit 43 caractères. Le borner ici
/// évite une requête en base par lien malformé, et coupe court à une charge de
/// plusieurs mégaoctets dans la query string.
const tokenField = z
  .string()
  .min(1, "Lien invalide")
  .max(64, "Lien invalide")
  .regex(/^[A-Za-z0-9_-]+$/, "Lien invalide");

/// Messages de la liste noire, rendus par les actions d'inscription et de
/// réinitialisation : la liste elle-même vit côté serveur
/// (`src/lib/auth/password-policy.ts`). Un refus dit pourquoi (ADR-018 §4).
export const PASSWORD_POLICY_MESSAGES = {
  common:
    "Ce mot de passe fait partie des plus courants : choisissez-en un autre",
  context:
    "Le mot de passe ne doit contenir ni votre nom, ni votre prénom, ni votre adresse email, ni le nom du service",
} as const;

export const REQUIS = "Ce champ est requis";

/// Prénom et nom, bornés à `VARCHAR(100)`. Partagés par l'inscription et les
/// fiches d'administration : `US-CLIENT-MODIFIER` exige « les mêmes messages
/// qu'à l'inscription ».
export const nomField = z.string().trim().min(1, REQUIS).max(100, REQUIS);

/// Email de compte, normalisé en minuscules comme l'index unique l'exige.
export const emailCompteField = z
  .string()
  .min(1, REQUIS)
  .email("Email invalide")
  .max(180, "Email invalide")
  .toLowerCase();

export const TELEPHONE_INVALIDE =
  "Téléphone invalide (exemple : 06 12 34 56 78)";

/// `+33612345678`, seule forme que le CHECK SQL de `users.phone` accepte.
export function telephoneE164Valide(valeur: string): boolean {
  return /^\+[1-9][0-9]{7,14}$/.test(valeur);
}

/// Largeurs alignées sur les colonnes de `prisma/schema.prisma`. Sans bornes
/// ici, le refus viendrait de Postgres, donc après le hachage et pendant
/// l'insertion : un 500 au lieu d'un message de formulaire.
/// Passe un numéro français en E.164, seule forme que le CHECK de
/// `users.phone` accepte. `06 12 34 56 78` et `+33 6 12 34 56 78` désignent le
/// même abonné ; les refuser sur la forme serait un obstacle sans objet.
///
/// Rend `undefined` sur une chaîne vide - le champ est facultatif, et écrire
/// `""` en base ferait échouer le CHECK au lieu de laisser NULL.
export function normaliserTelephoneFr(valeur: string): string | undefined {
  const compact = valeur.replace(/[\s.\-()]/g, "");
  if (compact === "") return undefined;
  if (compact.startsWith("+")) return compact;
  if (compact.startsWith("00")) return `+${compact.slice(2)}`;
  // `0X…` national : l'indicatif France remplace le zéro de tête.
  if (/^0[1-9][0-9]{8}$/.test(compact)) return `+33${compact.slice(1)}`;
  return compact;
}

export const signupSchema = z
  .object({
    firstname: nomField,
    lastname: nomField,
    email: emailCompteField,
    password: newPasswordField,
    passwordConfirmation: z.string().min(1, REQUIS),
    /// Optionnel, et il le reste : `/inscription` ne le demande pas, seul le
    /// bloc « Vos coordonnées » du récapitulatif (C5) le collecte. Le rendre
    /// obligatoire fermerait un parcours déjà livré.
    ///
    /// Normalisé en E.164 avant validation : `users.phone` porte un CHECK SQL
    /// strict posé en migration 001, et la maquette C5 propose `06 12 34 56 78`
    /// - un numéro national, que ce CHECK refuserait tel quel.
    phone: z
      .string()
      .trim()
      .transform(normaliserTelephoneFr)
      .refine(
        (valeur) => valeur === undefined || telephoneE164Valide(valeur),
        TELEPHONE_INVALIDE,
      )
      .optional(),
    /// Destination de retour après activation, posée par le tunnel de
    /// réservation (C5). **Non validée ici**, même motif qu'à la connexion :
    /// le schéma dit que c'est du texte, `safeNextPath` dit si c'est une
    /// destination. La rejeter ferait échouer une inscription par ailleurs
    /// valide.
    next: z.string().optional(),
  })
  .refine(confirmationIdentique, CONFIRMATION_DIFFERENTE);

export type SignupInput = z.infer<typeof signupSchema>;

export const activationSchema = z.object({
  token: tokenField,
  /// Destination de retour, voyagée depuis l'inscription au travers du lien
  /// d'email. Même traitement que partout ailleurs : `safeNextPath` arbitre,
  /// pas le schéma, sinon un `next` malformé casserait une activation valide.
  next: z.string().optional(),
});

export const resendActivationSchema = z.object({
  email: z
    .string()
    .min(1, "Renseignez votre adresse email")
    .email("Email invalide")
    .toLowerCase(),
});

// ─────────────────────────────────────────────────────────────────────────
// Mot de passe oublié - `US-COMPTE-MOT-DE-PASSE-OUBLIE`
// ─────────────────────────────────────────────────────────────────────────

/// Réponse **volontairement unique** à la demande : email inconnu, compte
/// inactif, demande au-delà du plafond (Constitution §4.2).
export const PASSWORD_RESET_ACKNOWLEDGED_MESSAGE =
  "Si un compte existe pour cet email, un lien de réinitialisation vient d'être envoyé";

/// Les trois refus du lien, repris de la SPEC sans son tiret cadratin.
export const PASSWORD_RESET_LINK_MESSAGES = {
  expired: "Lien expiré : refaites une demande de réinitialisation",
  already_used:
    "Ce lien a déjà été utilisé : connectez-vous ou refaites une demande",
  invalid: "Lien invalide",
} as const;

export type PasswordResetLinkRefusal =
  keyof typeof PASSWORD_RESET_LINK_MESSAGES;

/// Les trois refus d'un lien « Définir un mot de passe », quel que soit le
/// parcours qui l'a émis.
export type SetPasswordLinkRefusal = PasswordResetLinkRefusal;

/// Variante d'invitation (`US-UTILISATEUR-AJOUTER`, T-B1-05). L'invité n'a
/// rien à « redemander » sur la réinitialisation : son recours est le renvoi
/// d'activation, qui lui renvoie l'invitation.
export const INVITATION_LINK_MESSAGES = {
  expired: "Lien expiré : demandez un nouveau lien d'activation",
  already_used: "Ce lien a déjà été utilisé : connectez-vous",
  invalid: "Lien invalide",
} as const satisfies Record<SetPasswordLinkRefusal, string>;

export const PASSWORD_RESET_DONE_MESSAGE =
  "Mot de passe mis à jour : connectez-vous avec vos nouveaux identifiants";

export const forgotPasswordSchema = resendActivationSchema;

/// Le formulaire « Définir un mot de passe », pour ses deux parcours :
/// réinitialisation (T-V3-05) et invitation (T-B1-05).
export const resetPasswordSchema = z
  .object({
    token: tokenField,
    password: newPasswordField,
    passwordConfirmation: z.string().min(1, REQUIS),
  })
  .refine(confirmationIdentique, CONFIRMATION_DIFFERENTE);

export type SetPasswordField = "password" | "passwordConfirmation";

/// État du formulaire partagé « Définir un mot de passe », que la
/// réinitialisation et l'invitation (T-B1-05) alimentent toutes deux.
export type SetPasswordFormState = {
  outcome?: SetPasswordLinkRefusal;
  error?: string;
  fieldErrors?: Partial<Record<SetPasswordField, string>>;
};
