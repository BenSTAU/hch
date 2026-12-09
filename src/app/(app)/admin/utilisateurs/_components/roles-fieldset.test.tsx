// Cases des rôles, partagées par l'invitation et la fiche (T-B1-05).
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { axe } from "jest-axe";

import { ROLES_ASSIGNABLES } from "@/lib/validations/users";

import { RolesFieldset } from "./roles-fieldset";

describe("RolesFieldset", () => {
  it("groupe les trois rôles sous une légende", () => {
    render(<RolesFieldset valeurs={["ROLE_TECH"]} erreurs={[]} />);

    expect(screen.getByRole("group", { name: "Rôles" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Technicien" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Client" })).not.toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "Administrateur" }),
    ).not.toBeChecked();
  });

  it("lie l'erreur au groupe", () => {
    render(
      <RolesFieldset valeurs={[]} erreurs={["Au moins un rôle est requis"]} />,
    );

    const groupe = screen.getByRole("group", { name: "Rôles" });
    expect(groupe).toHaveAccessibleDescription("Au moins un rôle est requis");
  });

  // Ajout de l'agent testeur (ADR-020 §3, axe « rôles ») : les cases et le
  // schéma doivent parler du même vocabulaire. Les trois libellés sont
  // éprouvés ci-dessus, pas les VALEURS postées ni leur nom de champ.
  it("poste exactement les rôles que le schéma accepte, sous un seul nom", () => {
    render(<RolesFieldset valeurs={[]} erreurs={[]} />);

    const cases = screen.getAllByRole("checkbox");

    // 🐛 Ce que ce test attrape : un quatrième rôle rendu assignable sans sa
    // case (inatteignable depuis l'écran), une case retirée du schéma (« Rôle
    // inconnu » à chaque enregistrement), ou un `value` qui dérive du
    // constant - trois pannes muettes, la troisième à chaque soumission.
    expect(
      cases.map((entree) => (entree as HTMLInputElement).value).sort(),
    ).toEqual([...ROLES_ASSIGNABLES].sort());

    // Un seul nom pour les trois : `user-form` et `invite-user-form` les
    // relisent par `getAll("roles")`, et un nom distinct par case en perdrait
    // deux sur trois sans aucune erreur.
    for (const entree of cases) {
      expect(entree).toHaveAttribute("name", "roles");
    }
  });

  it("n'a aucune violation axe", async () => {
    const { container } = render(
      <RolesFieldset valeurs={[]} erreurs={["Au moins un rôle est requis"]} />,
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
