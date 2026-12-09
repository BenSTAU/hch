import { Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import {
  CHEMIN_ADMIN_UTILISATEURS,
  PARAM_RECHERCHE,
  PARAM_ROLE,
  PARAM_SENS,
  PARAM_TRI,
} from "@/lib/routes";
import type {
  FiltreRole,
  SensTriClients,
  TriClients,
} from "@/lib/validations/users";

const OPTIONS: { valeur: FiltreRole; libelle: string }[] = [
  { valeur: "tous", libelle: "Tous les rôles" },
  { valeur: "clients", libelle: "Clients" },
  { valeur: "techniciens", libelle: "Techniciens" },
  { valeur: "administrateurs", libelle: "Administrateurs" },
];

/// Filtre par rôle et recherche par nom ou email - `US-UTILISATEUR-LISTER`.
/// Le filtre de liste du patron : un formulaire `GET`, l'état dans l'URL,
/// partageable et sans JavaScript. Un nouveau filtre ramène en page 1.
///
/// Le tri du filtre « Clients » voyage en champs cachés : une nouvelle
/// recherche le garde (patron, pièce « Filtre de liste »).
export function UsersFilters({
  role,
  recherche,
  tri,
}: {
  role: FiltreRole;
  recherche: string;
  tri?: { tri: TriClients; sens: SensTriClients };
}) {
  return (
    <form
      role="search"
      aria-label="Filtrer les utilisateurs"
      method="get"
      action={CHEMIN_ADMIN_UTILISATEURS}
      className="flex flex-wrap items-end gap-4"
    >
      {tri ? (
        <>
          <input type="hidden" name={PARAM_TRI} value={tri.tri} />
          <input type="hidden" name={PARAM_SENS} value={tri.sens} />
        </>
      ) : null}

      <div className="flex w-full flex-col gap-2 sm:w-56">
        <Label htmlFor="filtre-role">Rôle</Label>
        <NativeSelect id="filtre-role" name={PARAM_ROLE} defaultValue={role}>
          {OPTIONS.map((option) => (
            <option key={option.valeur} value={option.valeur}>
              {option.libelle}
            </option>
          ))}
        </NativeSelect>
      </div>

      <div className="flex w-full flex-col gap-2 sm:w-72">
        <Label htmlFor="filtre-recherche">Rechercher par nom ou email</Label>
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
