// Écran partagé « Définir un mot de passe », variante d'invitation
// (`US-UTILISATEUR-AJOUTER`, T-B1-05). Même coquille que la réinitialisation ;
// ce qui change, ce sont les messages du lien et le recours.
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { axe } from "jest-axe";

vi.mock("@/lib/actions/auth/invitation", () => ({
  acceptInvitationFormAction: vi.fn(),
}));

const { InvitationView } = await import("./invitation-view");

const JETON = "a".repeat(43);

describe("InvitationView : lien valide", () => {
  it("porte un H1 unique, le formulaire et un bouton d'activation", () => {
    render(<InvitationView etat="valid" token={JETON} />);

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Définir un mot de passe",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText("Mot de passe", { exact: true }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Activer mon compte" }),
    ).toBeInTheDocument();
  });

  it("dit que le compte sera activé à l'enregistrement", () => {
    render(<InvitationView etat="valid" token={JETON} />);
    expect(screen.getByText(/activé/)).toBeInTheDocument();
  });

  it("n'a aucune violation axe", async () => {
    const { container } = render(<InvitationView etat="valid" token={JETON} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("InvitationView : lien refusé à l'ouverture", () => {
  it.each([
    ["expired", "Lien expiré : demandez un nouveau lien d'activation"],
    ["invalid", "Lien invalide"],
  ] as const)(
    "« %s » : annonce l'état et propose un nouveau lien",
    async (etat, message) => {
      const { container } = render(
        <InvitationView etat={etat} token={JETON} />,
      );

      expect(screen.getByRole("alert")).toHaveTextContent(message);
      expect(
        screen.queryByLabelText("Mot de passe", { exact: true }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Recevoir un nouveau lien" }),
      ).toHaveAttribute("href", "/activation?renvoi=1");
      // Rien qui renvoie vers la réinitialisation : l'invité n'a pas de mot
      // de passe à « réinitialiser ».
      expect(
        screen.queryByRole("link", { name: "Refaire une demande" }),
      ).not.toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it("propose la connexion pour un lien déjà utilisé", () => {
    render(<InvitationView etat="already_used" token={JETON} />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Ce lien a déjà été utilisé : connectez-vous",
    );
    expect(screen.getByRole("link", { name: "Se connecter" })).toHaveAttribute(
      "href",
      "/connexion",
    );
  });
});
