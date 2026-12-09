// Cases des rôles, partagées par l'invitation et la fiche (T-B1-05).
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { axe } from "jest-axe";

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

  it("n'a aucune violation axe", async () => {
    const { container } = render(
      <RolesFieldset valeurs={[]} erreurs={["Au moins un rôle est requis"]} />,
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
