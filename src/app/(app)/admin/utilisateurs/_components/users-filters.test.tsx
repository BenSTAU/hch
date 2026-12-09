// Filtre de l'écran « Utilisateurs » : le tri du filtre « Clients » voyage avec
// le formulaire `GET` (patron, pièce « Filtre de liste »), la page non.
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";

import { UsersFilters } from "./users-filters";

function champsCaches(container: HTMLElement): Record<string, string> {
  return Object.fromEntries(
    [
      ...container.querySelectorAll<HTMLInputElement>('input[type="hidden"]'),
    ].map((champ) => [champ.name, champ.value]),
  );
}

describe("UsersFilters", () => {
  it("porte le tri et le sens en champs cachés quand ils sont donnés", () => {
    const { container } = render(
      <UsersFilters
        role="clients"
        recherche=""
        tri={{ tri: "inscription", sens: "desc" }}
      />,
    );
    expect(champsCaches(container)).toEqual({
      tri: "inscription",
      sens: "desc",
    });
  });

  it("n'en porte aucun sans tri, et jamais la page", () => {
    const { container } = render(<UsersFilters role="tous" recherche="" />);
    expect(champsCaches(container)).toEqual({});
    expect(container.querySelector('[name="page"]')).toBeNull();
  });
});
