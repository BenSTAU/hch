import { Label } from "@/components/ui/label";

import { ROLES_AFFICHES } from "./libelles-roles";

const ID_ERREUR = "roles-erreur";

/// Les trois rôles en cases à cocher, sous une légende, pour l'invitation et
/// la fiche. Des cases et non un sélecteur : un compte cumule des rôles
/// (`users.roles` est un tableau). Envoyées sous le même nom `roles`.
export function RolesFieldset({
  valeurs,
  erreurs,
}: {
  valeurs: readonly string[];
  erreurs: readonly string[];
}) {
  return (
    <fieldset
      className="flex flex-col gap-3"
      aria-describedby={ID_ERREUR}
      aria-invalid={erreurs.length > 0 || undefined}
    >
      <legend className="mb-1 text-sm font-medium">Rôles</legend>
      {ROLES_AFFICHES.map(({ role, libelle }) => (
        <div key={role} className="flex items-center gap-3">
          <input
            id={`role-${role}`}
            name="roles"
            type="checkbox"
            value={role}
            defaultChecked={valeurs.includes(role)}
            className="size-4 accent-primary"
          />
          <Label htmlFor={`role-${role}`}>{libelle}</Label>
        </div>
      ))}
      {/* Dans le flux même vide, comme l'emplacement d'erreur de `form-field`. */}
      <p id={ID_ERREUR} className="text-sm text-destructive">
        {erreurs.join(" ")}
      </p>
    </fieldset>
  );
}
