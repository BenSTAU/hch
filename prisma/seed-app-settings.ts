// Passe `app_settings` du seed, extraite de `prisma/seed.ts` pour être
// éprouvée contre une vraie base (`seed-app-settings.db.test.ts`) sans jouer
// le seed entier. `seed.ts` l'appelle ; esbuild l'embarque avec lui.
import type { PrismaClient } from "@prisma/client";

export type ParametreSeed = {
  readonly key: string;
  readonly value: string;
  readonly valueType: string;
  readonly description: string;
};

/// Établit les clés société sans rétablir : une valeur posée par un
/// administrateur n'est jamais écrasée.
export async function seedAppSettings(
  db: PrismaClient,
  parametres: readonly ParametreSeed[],
): Promise<void> {
  for (const setting of parametres) {
    await db.appSetting.upsert({
      where: { key: setting.key },
      // Une clé déjà modifiée par un administrateur n'est pas ramenée à sa
      // valeur de seed.
      update: {},
      // updatedBy reste NULL : personne n'a encore touché à cette clé, et
      // c'est cette nullabilité qui rend l'entité autoportante au seed.
      create: setting,
    });

    // Le LIBELLÉ et le TYPE, eux, sont rafraîchis : ce sont des métadonnées de
    // présentation dont le dépôt est la source, pas des valeurs saisies. Sans
    // ça, corriger un libellé maladroit n'atteindrait jamais une base déjà
    // seedée.
    //
    // En SQL brut et non par Prisma, parce que `updatedAt` porte `@updatedAt` :
    // un `update` Prisma le repousserait à maintenant, et l'écran afficherait
    // « Modifié le <aujourd'hui> » sur une valeur que personne n'a touchée. La
    // date doit dater la VALEUR, sinon elle ne sert à rien.
    await db.$executeRaw`
      UPDATE app_settings
      SET description = ${setting.description}, value_type = ${setting.valueType}
      WHERE key = ${setting.key}
    `;

    // Une clé jamais renseignée reçoit la valeur du seed, même si sa ligne
    // existe déjà. Ce n'est pas un retour en arrière : `updated_by IS NULL`
    // signifie qu'aucun administrateur ne l'a jamais touchée, et une valeur
    // vide n'est pas un choix qu'on écraserait, c'est le trou que le seed est
    // là pour combler. Sans cette passe, `company.address` et `company.siret`
    // resteraient vides sur toute base seedée avant qu'ils ne portent une
    // valeur, et l'écran d'administration afficherait deux champs vides à la
    // démonstration.
    //
    // Ici en Prisma et non en SQL brut, à l'inverse du bloc précédent : la
    // valeur change vraiment, donc `updatedAt` DOIT bouger.
    //
    // Sauf si la valeur de seed est elle-même vide (le dimanche, « fermé ») :
    // `NULL` et `""` sont un seul état, comme dans le diff de l'écran
    // (`updateAppSettings`). Il n'y a rien à combler, et réécrire la ligne
    // la redaterait à chaque déploiement (défaut R-02 de la recette du bloc 1).
    if (setting.value === "") continue;

    await db.appSetting.updateMany({
      where: {
        key: setting.key,
        updatedBy: null,
        OR: [{ value: null }, { value: "" }],
      },
      data: { value: setting.value },
    });
  }
}
