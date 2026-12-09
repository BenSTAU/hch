/// Chemins d'application partagés entre le serveur et le navigateur.
///
/// **Module pur, sans `server-only`, et c'est sa raison d'être** : ces chemins
/// sont exactement ce que le serveur et le navigateur partagent.
///
/// ⚠️ Ne rien mettre ici qui ne soit **qu'**une chaîne : tout ce que ce module
/// exporte part dans le paquet envoyé au navigateur.
///
/// ⚠️ **Un chemin porte l'identifiant de son US, pas le libellé de son écran.**
/// « Cette semaine » mène à `/interventions/a-venir` parce que l'US s'appelle
/// `US-INTERVENTIONS-LISTER-TECH-A-VENIR` : un libellé change, une US non.

/// Espace client - `US-INTERVENTIONS-LISTER-CLIENT-A-VENIR`, écran C8, et
/// destination post-connexion du client ([[module-1-utilisateurs]] §287).
export const CHEMIN_ESPACE_CLIENT = "/mes-interventions/a-venir";

/// Historique - `US-INTERVENTIONS-LISTER-CLIENT-PASSEES`, écran C10.
export const CHEMIN_ESPACE_CLIENT_PASSEES = "/mes-interventions/passees";

/// Tournée du jour - `US-INTERVENTIONS-LISTER-TECH-DU-JOUR`, écran T1, et
/// destination post-connexion du `ROLE_TECH` ([[module-1-utilisateurs]] §250).
///
/// ⚠️ Ne pas déplacer sous `/tech/` : `src/proxy.ts` matche ce préfixe, et le
/// produit n'a qu'une racine par espace.
export const CHEMIN_TOURNEE_DU_JOUR = "/interventions/du-jour";

/// Les deux autres vues de l'espace technicien -
/// `US-INTERVENTIONS-LISTER-TECH-A-VENIR` et `-PASSEES`.
export const CHEMIN_TOURNEE_A_VENIR = "/interventions/a-venir";
export const CHEMIN_TOURNEE_PASSEES = "/interventions/passees";

/// Détail d'une intervention - `US-INTERVENTION-AFFICHER`, écran T2.
///
/// ⚠️ **Sous le même préfixe que les trois vues, pas sous `/tech/`.** La SPEC
/// écrit `/tech/interventions/<id>`, ce qui ferait deux racines pour un même
/// espace. Écart à verser au write-back.
///
/// Une fonction et non une constante, parce que le chemin porte un identifiant.
/// Elle reste **pure** au sens de ce module : une chaîne entre, une chaîne sort.
export function cheminIntervention(id: number): string {
  return `/interventions/${String(id)}`;
}

/// Back-office - destination post-connexion de l'administrateur.
///
/// ⚠️ `/admin` ne porte **aucun écran** : elle redirige vers le catalogue des
/// forfaits. Le tableau de bord d'administration (maquette A1) est du bloc 2,
/// et une racine qui rendrait une page vide en attendant se ferait prendre
/// pour l'écran manquant.
export const CHEMIN_ADMIN = "/admin";
export const CHEMIN_ADMIN_FORFAITS = "/admin/forfaits";
export const CHEMIN_ADMIN_FORFAIT_NOUVEAU = "/admin/forfaits/nouveau";
export const CHEMIN_ADMIN_PARAMETRES = "/admin/parametres";

/// Fiche d'un forfait. Une fonction et non une constante, même motif que
/// `cheminIntervention` : le chemin porte un identifiant.
export function cheminAdminForfait(id: number): string {
  return `/admin/forfaits/${String(id)}`;
}

/// Catalogue des produits additionnels - écran A4, `US-PRODUIT-LISTER`.
export const CHEMIN_ADMIN_PRODUITS = "/admin/produits";
export const CHEMIN_ADMIN_PRODUIT_NOUVEAU = "/admin/produits/nouveau";

export function cheminAdminProduit(id: number): string {
  return `/admin/produits/${String(id)}`;
}

/// Écran « Utilisateurs » - maquette A2, `US-UTILISATEUR-LISTER` (T-B1-05).
export const CHEMIN_ADMIN_UTILISATEURS = "/admin/utilisateurs";
export const CHEMIN_ADMIN_UTILISATEUR_NOUVEAU = "/admin/utilisateurs/nouveau";

/// L'identifiant est un UUID v4 : rien d'énumérable dans l'URL (Constitution
/// §4.2).
export function cheminAdminUtilisateur(id: string): string {
  return `/admin/utilisateurs/${id}`;
}

/// Fiche client - `US-CLIENT-MODIFIER` (T-B1-06), ouverte depuis le filtre
/// « Clients » : la même ligne `users`, vue sans les rôles.
export function cheminAdminClient(id: string): string {
  return `/admin/utilisateurs/${id}/client`;
}

/// Filtre de rôle de la liste des utilisateurs.
export const PARAM_ROLE = "role";

/// Acceptation d'une invitation, écran partagé « Définir un mot de passe ».
/// Publique : hors des six préfixes du `config.matcher` de `src/proxy.ts`.
export const CHEMIN_INVITATION = "/invitation";

/// Racine de l'espace « compte ». **Une seule racine par espace** : c'est ce
/// préfixe que reprendra la fiche client, jamais `/profil`.
export const CHEMIN_COMPTE = "/mon-compte";

/// Mes vélos - `US-CYCLES-LISTER`, écran C11.
///
/// ⚠️ **Sous `/mon-compte`, mais cloisonné à l'espace client**, contrairement à
/// `/mon-compte/supprimer` juste dessous. Le critère n'est pas le préfixe :
/// une surface qui relève du **fait d'avoir un compte** reste ouverte à tous
/// les rôles, une surface qui relève du **fait d'être client** ne l'est pas.
/// Le droit à l'oubli est le premier, une liste de vélos le second. Constitution
/// §3.1 amendée en ce sens le 2026-08-14.
export const CHEMIN_CYCLES = "/mon-compte/cycles";

/// Droit à l'oubli - `US-COMPTE-SUPPRIMER`.
///
/// ⚠️ Route **autonome**, et c'est une propriété : `US-RGPD` y mène depuis la
/// politique de confidentialité. Ne pas la rendre dépendante d'un écran.
export const CHEMIN_SUPPRESSION_COMPTE = "/mon-compte/supprimer";

/// Retour après pseudonymisation - `US-COMPTE-SUPPRIMER` §Cas nominal. Le
/// message voyage dans l'URL parce qu'il n'y a plus de session à ce moment-là.
export const CHEMIN_COMPTE_SUPPRIME = "/?compte=supprime";

/// Noms des paramètres d'URL que les listes partagent - pagination et tri.
///
/// Ils vivent ici pour la même raison que les chemins : des chaînes nues que le
/// serveur lit et que le navigateur écrit. Et ils vivent ici **et pas dans
/// `components/ui/`** : `pagination.tsx` et `sortable-header.tsx` les codaient en
/// dur, ce qui faisait échouer le test mental de `04-folder-structure` §8.1,
/// « si je copie ce composant dans un autre projet, il marche tel quel ».
/// Ces composants les reçoivent désormais en props, **sans défaut** : un défaut
/// ramènerait la convention de cette application dans une primitive.
///
/// ⚠️ Portée exacte : la **construction** des liens. La lecture, elle, les
/// nomme en propriétés d'objet (`searchParams` de Next, `lireTriForfaits`), où
/// une constante ne peut pas se substituer à un nom de propriété.
export const PARAM_PAGE = "page";
export const PARAM_TRI = "tri";
export const PARAM_SENS = "sens";

/// Filtres de la liste des produits, conservés par le tri et la pagination.
export const PARAM_CATEGORIE = "categorie";
export const PARAM_RECHERCHE = "q";
