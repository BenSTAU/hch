import type { ComponentProps, ReactNode } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

/// Triplet label plus contrôle plus message d'erreur, câblé une seule fois.
///
/// La pièce « champs » du patron d'administration, que la DoD 8 de T-B1-01
/// nomme à côté du tableau et de l'aide à l'audit. Sans elle, chaque écran
/// recopie `aria-invalid` et `aria-describedby` autour de chaque champ : la
/// première fiche du catalogue le faisait quatre fois, et onze écrans en
/// hériteraient. Chaque copie est une occasion de perdre un attribut.
///
/// Aucune connaissance du domaine, aucune route, aucun type de base : le test
/// mental de `04-folder-structure` §8.1 passe, d'où `components/ui/`.
///
/// Le câblage est appliqué **après** les props de l'appelant, donc il gagne :
/// un écran ne peut pas le défaire par inadvertance. `id`, `aria-invalid` et
/// `aria-describedby` sont retirés de la surface pour que la tentative échoue
/// à la compilation plutôt qu'en silence.
///
/// La pièce est **ouverte** depuis la revue T-B1-02 : `idsDescription` et
/// `invalide` laissent un écran ajouter ce que la pièce ne peut pas deviner.
/// Les deux ne peuvent qu'ajouter, jamais retirer, et le verrou ci-dessus
/// tient inchangé.
type ChampCommun = {
  id: string;
  libelle: string;
  /// Les messages de validation du champ, vides quand il n'y en a pas. La
  /// liste, et non une chaîne : Zod rend un tableau par champ.
  erreurs: readonly string[];
  /// Identifiants d'éléments qui décrivent AUSSI le contrôle, concaténés à
  /// l'emplacement d'erreur. `aria-describedby` accepte une liste, et un écran
  /// peut avoir une description que la pièce ne connaît pas : la date de
  /// dernière modification de l'écran des paramètres, par exemple. Les
  /// éléments désignés appartiennent à l'appelant, qui les rend lui-même.
  idsDescription?: readonly string[];
  /// Marque le contrôle invalide alors qu'aucun message ne l'accompagne.
  ///
  /// **Pourquoi cette prop existe** : un écran peut connaître une invalidité
  /// que la pièce ne peut pas déduire d'`erreurs`. L'écran des paramètres
  /// marque les lignes d'un refus de concurrence ou de valeur **sans les
  /// nommer**, délibérément et au titre de RGAA 11.10
  /// (`src/lib/actions/parametres/update-settings.ts`, commentaire du refus) :
  /// le message qui dit quoi faire est global. Sans cette prop, adopter la
  /// pièce effacerait ce marquage. **Ne pas la retirer comme redondante avec
  /// `erreurs`** : elle couvre exactement le cas où il n'y a pas de message.
  invalide?: boolean;
  /// Posée sur le conteneur, pas sur le contrôle - c'est la largeur du bloc
  /// que les mises en page en colonnes ont besoin de régler.
  className?: string;
};

type PropsControle = "id" | "aria-invalid" | "aria-describedby";

function idErreur(id: string): string {
  return `${id}-erreur`;
}

function cablage(
  id: string,
  erreurs: readonly string[],
  idsDescription: readonly string[] = [],
  invalide = false,
) {
  return {
    id,
    // `undefined` et non `false` : l'attribut doit disparaître du DOM quand le
    // champ est sain, `aria-invalid="false"` étant une affirmation de plus à
    // relire pour les lecteurs d'écran.
    //
    // Le `||` ne peut qu'AJOUTER une affirmation : `invalide={false}` sur un
    // champ porteur d'erreurs donne toujours `true`, donc la prop n'ouvre
    // aucune voie pour éteindre le marquage.
    "aria-invalid": erreurs.length > 0 || invalide || undefined,
    // L'emplacement d'erreur passe EN DERNIER : c'est le seul des descripteurs
    // qui dise quoi corriger, et il est annoncé dans l'ordre de la liste.
    "aria-describedby": [...idsDescription, idErreur(id)].join(" "),
  } as const;
}

function Enveloppe({
  id,
  libelle,
  erreurs,
  className,
  children,
}: Omit<ChampCommun, "idsDescription" | "invalide"> & {
  children: ReactNode;
}) {
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <Label htmlFor={id}>{libelle}</Label>
      {children}
      {/* L'emplacement reste DANS LE FLUX même vide : une zone de message
          révélée en même temps que son contenu n'est pas annoncée de façon
          fiable par tous les couples lecteur/navigateur. */}
      <p id={idErreur(id)} className="text-sm text-destructive">
        {erreurs.join(" ")}
      </p>
    </div>
  );
}

export function ChampTexte({
  id,
  libelle,
  erreurs,
  idsDescription,
  invalide,
  className,
  ...controle
}: ChampCommun & Omit<ComponentProps<typeof Input>, PropsControle>) {
  return (
    <Enveloppe
      id={id}
      libelle={libelle}
      erreurs={erreurs}
      className={className}
    >
      <Input
        {...controle}
        {...cablage(id, erreurs, idsDescription, invalide)}
      />
    </Enveloppe>
  );
}

export function ChampZoneTexte({
  id,
  libelle,
  erreurs,
  idsDescription,
  invalide,
  className,
  ...controle
}: ChampCommun & Omit<ComponentProps<typeof Textarea>, PropsControle>) {
  return (
    <Enveloppe
      id={id}
      libelle={libelle}
      erreurs={erreurs}
      className={className}
    >
      <Textarea
        {...controle}
        {...cablage(id, erreurs, idsDescription, invalide)}
      />
    </Enveloppe>
  );
}

/// Une option du sélecteur : `valeur` est ce que le formulaire soumet, la
/// chaîne vide pour « aucune ».
export type OptionSelection = { valeur: string; libelle: string };

/// Une relation à choisir, troisième type de la pièce (T-B1-03, la catégorie
/// d'un produit). Ajouté sans rien changer aux deux autres : même enveloppe,
/// même câblage, même verrou de type.
export function ChampSelection({
  id,
  libelle,
  erreurs,
  idsDescription,
  invalide,
  className,
  options,
  ...controle
}: ChampCommun & {
  options: readonly OptionSelection[];
} & Omit<ComponentProps<typeof NativeSelect>, PropsControle | "children">) {
  return (
    <Enveloppe
      id={id}
      libelle={libelle}
      erreurs={erreurs}
      className={className}
    >
      <NativeSelect
        {...controle}
        {...cablage(id, erreurs, idsDescription, invalide)}
      >
        {options.map((option) => (
          <option key={option.valeur} value={option.valeur}>
            {option.libelle}
          </option>
        ))}
      </NativeSelect>
    </Enveloppe>
  );
}
