// Fiche client - `US-CLIENT-MODIFIER` (T-B1-06) : prénom, nom, téléphone ;
// l'email se lit, il ne se modifie pas, et les rôles n'y sont pas.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";

import type { UtilisateurAdmin } from "@/lib/db/queries/users";

const modifierClient = vi.fn();
vi.mock("@/lib/actions/users/modifier-client", () => ({
  modifierClientAction: (entree: unknown) => modifierClient(entree),
}));

const { ClientForm } = await import("./client-form");

const ID = "33333333-3333-4333-8333-333333333333";

const CLIENT: UtilisateurAdmin = {
  id: ID,
  email: "ines.garnier@example.test",
  firstname: "Inès",
  lastname: "Garnier",
  phone: "+33612345678",
  roles: ["ROLE_CLIENT"],
  statut: "actif",
  version: "jeton",
};

beforeEach(() => {
  vi.clearAllMocks();
  modifierClient.mockResolvedValue({ data: { error: undefined } });
});

describe("ClientForm", () => {
  it("montre l'email en lecture seule, avec la mention que seul le client le change", () => {
    render(<ClientForm client={CLIENT} />);

    const email = screen.getByLabelText("Email");
    expect(email).toHaveValue("ines.garnier@example.test");
    expect(email).toHaveAttribute("readonly");
    // Regex et non chaîne exacte : `ChampTexte` concatène l'emplacement
    // d'erreur, vide ici, à la description (`form-field.tsx`, `cablage`).
    expect(email).toHaveAccessibleDescription(
      /^Seul le client peut changer son email\.\s*$/,
    );
  });

  it("ne propose aucune case de rôle", () => {
    // `US-CLIENT-MODIFIER` §Contexte : les rôles se gèrent dans la fiche du
    // compte (`US-UTILISATEUR-MODIFIER`).
    render(<ClientForm client={CLIENT} />);
    expect(
      screen.queryByRole("group", { name: "Rôles" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("envoie prénom, nom, téléphone et le jeton de la fiche, rien d'autre", async () => {
    const user = userEvent.setup();
    render(<ClientForm client={CLIENT} />);

    const telephone = screen.getByLabelText("Téléphone (facultatif)");
    await user.clear(telephone);
    await user.type(telephone, "06 99 88 77 66");
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));

    await waitFor(() => {
      expect(modifierClient).toHaveBeenCalledWith({
        id: ID,
        version: "jeton",
        firstname: "Inès",
        lastname: "Garnier",
        phone: "06 99 88 77 66",
      });
    });
  });

  it("annonce le refus de l'action dans une alerte qui prend le focus", async () => {
    modifierClient.mockResolvedValue({
      data: {
        error: "Ce compte a été modifié entre-temps, rechargez la fiche",
      },
    });
    const user = userEvent.setup();
    render(<ClientForm client={CLIENT} />);

    await user.click(screen.getByRole("button", { name: "Enregistrer" }));

    const alerte = await screen.findByRole("alert");
    await waitFor(() => {
      expect(alerte).toHaveTextContent(
        "Ce compte a été modifié entre-temps, rechargez la fiche",
      );
    });
    expect(alerte).toHaveFocus();
  });

  it("n'a aucune violation axe", async () => {
    const { container } = render(<ClientForm client={CLIENT} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
