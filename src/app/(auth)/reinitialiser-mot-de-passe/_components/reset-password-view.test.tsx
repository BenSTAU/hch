// Écran partagé « Définir un mot de passe », dans sa variante de
// réinitialisation. Sans maquette : dérivé de la connexion (`ConnexionView`),
// même coquille, même carte, même panneau.
//
// La page lit l'état du jeton SANS le consommer et le passe ici : la SPEC
// décrit les trois refus « When j'ouvre le lien ». Seule la validation du
// formulaire consomme.
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { axe } from "jest-axe";

vi.mock("@/lib/actions/auth/password-reset", () => ({
  resetPasswordFormAction: vi.fn(),
}));

const { ResetPasswordView } = await import("./reset-password-view");

const JETON = "a".repeat(43);

describe("ResetPasswordView : lien valide", () => {
  it("porte un H1 unique « Définir un mot de passe » et le formulaire", () => {
    render(<ResetPasswordView etat="valid" token={JETON} />);

    const titres = screen.getAllByRole("heading", { level: 1 });
    expect(titres).toHaveLength(1);
    expect(titres[0]).toHaveTextContent("Définir un mot de passe");
    expect(
      screen.getByLabelText("Mot de passe", { exact: true }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Enregistrer le mot de passe" }),
    ).toBeInTheDocument();
  });

  it("expose un repère principal et ne saute aucun niveau de titre", () => {
    render(<ResetPasswordView etat="valid" token={JETON} />);

    expect(screen.getByRole("main")).toBeInTheDocument();
    const niveaux = screen
      .getAllByRole("heading")
      .map((titre) => Number(titre.tagName.slice(1)));
    expect(niveaux[0]).toBe(1);
    for (let i = 1; i < niveaux.length; i += 1) {
      expect(niveaux[i]! - niveaux[i - 1]!).toBeLessThanOrEqual(1);
    }
  });

  it("n'a aucune violation axe", async () => {
    const { container } = render(
      <ResetPasswordView etat="valid" token={JETON} />,
    );

    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("ResetPasswordView : lien refusé à l'ouverture", () => {
  it.each([
    ["expired", "Lien expiré : refaites une demande de réinitialisation"],
    [
      "already_used",
      "Ce lien a déjà été utilisé : connectez-vous ou refaites une demande",
    ],
    ["invalid", "Lien invalide"],
  ] as const)(
    "« %s » : annonce l'état, sans formulaire, avec une nouvelle demande",
    async (etat, message) => {
      const { container } = render(
        <ResetPasswordView etat={etat} token={JETON} />,
      );

      expect(screen.getByRole("alert")).toHaveTextContent(message);
      expect(
        screen.queryByLabelText("Mot de passe", { exact: true }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Refaire une demande" }),
      ).toHaveAttribute("href", "/mot-de-passe-oublie");
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it("propose la connexion pour un lien déjà utilisé", () => {
    render(<ResetPasswordView etat="already_used" token={JETON} />);

    expect(screen.getByRole("link", { name: "Se connecter" })).toHaveAttribute(
      "href",
      "/connexion",
    );
  });

  it("vaut « invalid » sans jeton", () => {
    // Un lien tronqué par un client de messagerie arrive sans jeton.
    render(<ResetPasswordView etat="invalid" />);

    expect(screen.getByRole("alert")).toHaveTextContent("Lien invalide");
  });
});
