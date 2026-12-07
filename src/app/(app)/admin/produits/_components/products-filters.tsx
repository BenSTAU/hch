import { Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import type { CategorieProduit } from "@/lib/db/queries/produits";
import {
  CHEMIN_ADMIN_PRODUITS,
  PARAM_CATEGORIE,
  PARAM_RECHERCHE,
  PARAM_SENS,
  PARAM_TRI,
} from "@/lib/routes";
import type { SensTriProduits, TriProduits } from "@/lib/validations/produits";

/// Filtre par catégorie et recherche par nom - `US-PRODUIT-LISTER`. Le premier
/// filtre de liste du patron : un formulaire `GET`, donc l'état dans l'URL
/// comme le tri, partageable, et sans JavaScript. Le tri en cours voyage en
/// champs cachés ; la page, non, un nouveau filtre ramène en page 1.
export function ProductsFilters({
  categories,
  categorie,
  recherche,
  tri,
  sens,
}: {
  categories: readonly CategorieProduit[];
  categorie: number | null;
  recherche: string;
  tri: TriProduits;
  sens: SensTriProduits;
}) {
  return (
    <form
      role="search"
      aria-label="Filtrer les produits"
      method="get"
      action={CHEMIN_ADMIN_PRODUITS}
      className="flex flex-wrap items-end gap-4"
    >
      <input type="hidden" name={PARAM_TRI} value={tri} />
      <input type="hidden" name={PARAM_SENS} value={sens} />

      <div className="flex w-full flex-col gap-2 sm:w-56">
        <Label htmlFor="filtre-categorie">Catégorie</Label>
        <NativeSelect
          id="filtre-categorie"
          name={PARAM_CATEGORIE}
          defaultValue={categorie === null ? "" : String(categorie)}
        >
          <option value="">Toutes les catégories</option>
          {categories.map((option) => (
            <option key={option.id} value={String(option.id)}>
              {option.label}
            </option>
          ))}
        </NativeSelect>
      </div>

      <div className="flex w-full flex-col gap-2 sm:w-72">
        <Label htmlFor="filtre-recherche">Rechercher un produit</Label>
        <Input
          id="filtre-recherche"
          name={PARAM_RECHERCHE}
          type="search"
          defaultValue={recherche}
        />
      </div>

      <Button type="submit" variant="outline">
        <Search aria-hidden="true" className="size-4" />
        Filtrer
      </Button>
    </form>
  );
}
