// Tableau de l'écran « Utilisateurs » - `US-UTILISATEUR-LISTER` (T-B1-05).
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { axe } from "jest-axe";

import type { UtilisateurAdmin } from "@/lib/db/queries/users";

import { UsersTable } from "./users-table";

function compte(surcharge: Partial<UtilisateurAdmin> = {}): UtilisateurAdmin {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    email: "ines.garnier@example.test",
    firstname: "Inès",
    lastname: "Garnier",
    phone: null,
    roles: ["ROLE_TECH"],
    statut: "actif",
    version: "jeton",
    ...surcharge,
  };
}

describe("UsersTable", () => {
  it("mène chaque ligne à la fiche du compte", () => {
    render(<UsersTable utilisateurs={[compte()]} />);

    expect(screen.getByRole("link", { name: "Inès Garnier" })).toHaveAttribute(
      "href",
      "/admin/utilisateurs/33333333-3333-4333-8333-333333333333",
    );
  });

  it("dit les rôles en toutes lettres", () => {
    render(
      <UsersTable
        utilisateurs={[
          compte({ roles: ["ROLE_ADMIN", "ROLE_CLIENT", "ROLE_TECH"] }),
        ]}
      />,
    );

    const ligne = screen.getAllByRole("row")[1];
    if (!ligne) throw new Error("ligne absente");
    for (const libelle of ["Administrateur", "Client", "Technicien"]) {
      expect(within(ligne).getByText(libelle)).toBeInTheDocument();
    }
  });

  it("distingue les trois statuts par un texte, pas par une couleur seule", () => {
    render(
      <UsersTable
        utilisateurs={[
          compte({ id: "a", statut: "actif" }),
          compte({ id: "b", statut: "desactive" }),
          compte({ id: "c", statut: "en_attente" }),
        ]}
      />,
    );

    expect(screen.getByText("Actif")).toBeInTheDocument();
    expect(screen.getByText("Désactivé")).toBeInTheDocument();
    expect(screen.getByText("Activation en attente")).toBeInTheDocument();
  });

  it("garde l'email lisible sous le nom quand sa colonne se replie", () => {
    // Patron, pièce « Tableau » : une colonne qui ne tient pas à 375 px passe
    // sous le nom.
    render(<UsersTable utilisateurs={[compte()]} />);
    expect(screen.getAllByText("ines.garnier@example.test")).toHaveLength(2);
  });

  it("n'a aucune violation axe", async () => {
    const { container } = render(<UsersTable utilisateurs={[compte()]} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
