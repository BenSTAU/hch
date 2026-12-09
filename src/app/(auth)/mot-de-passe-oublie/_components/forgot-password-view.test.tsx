// Écran « Mot de passe oublié ? », maquette C6 vue 3, `US-COMPTE-MOT-DE-PASSE-OUBLIE`.
//
// Même coquille que la connexion (`ConnexionView`) : carte du formulaire, puis
// panneau vert. La SPEC place ce parcours au niveau AA, comme la connexion
// (§6.3.2).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";

const requestPasswordResetFormAction = vi.fn();
vi.mock("@/lib/actions/auth/password-reset", () => ({
  requestPasswordResetFormAction: (prevState: unknown, formData: FormData) =>
    requestPasswordResetFormAction(prevState, formData),
}));

const { ForgotPasswordView } = await import("./forgot-password-view");
const { PASSWORD_RESET_ACKNOWLEDGED_MESSAGE } =
  await import("@/lib/validations/auth");

beforeEach(() => {
  vi.clearAllMocks();
  requestPasswordResetFormAction.mockResolvedValue({ sent: true });
});

async function demander(user: ReturnType<typeof userEvent.setup>) {
  await user.type(
    screen.getByLabelText("Adresse email"),
    "camille@example.test",
  );
  await user.click(screen.getByRole("button", { name: "Envoyer le lien" }));
}

describe("ForgotPasswordView : structure", () => {
  it("expose un repère principal et un H1 unique", () => {
    render(<ForgotPasswordView />);

    expect(screen.getByRole("main")).toBeInTheDocument();
    const titres = screen.getAllByRole("heading", { level: 1 });
    expect(titres).toHaveLength(1);
    expect(titres[0]).toHaveTextContent("Mot de passe oublié ?");
  });

  it("ne saute aucun niveau de titre", () => {
    render(<ForgotPasswordView />);

    const niveaux = screen
      .getAllByRole("heading")
      .map((titre) => Number(titre.tagName.slice(1)));
    expect(niveaux[0]).toBe(1);
    for (let i = 1; i < niveaux.length; i += 1) {
      expect(niveaux[i]! - niveaux[i - 1]!).toBeLessThanOrEqual(1);
    }
  });

  it("annonce, avant la saisie, ce qui va se passer", () => {
    // Maquette C6 vue 3 : l'encart d'information précède le champ.
    render(<ForgotPasswordView />);

    expect(
      screen.getByText(/Si un compte existe pour l'adresse saisie/),
    ).toBeInTheDocument();
  });

  it("ramène à la connexion", () => {
    render(<ForgotPasswordView />);

    expect(
      screen.getByRole("link", { name: "Retour à la connexion" }),
    ).toHaveAttribute("href", "/connexion");
  });

  it("n'a aucune violation axe", async () => {
    const { container } = render(<ForgotPasswordView />);

    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("ForgotPasswordView : formulaire", () => {
  it("porte un champ email étiqueté, obligatoire, `autocomplete=email`", () => {
    render(<ForgotPasswordView />);

    const champ = screen.getByLabelText("Adresse email");
    expect(champ).toHaveAttribute("type", "email");
    expect(champ).toHaveAttribute("autocomplete", "email");
    expect(champ).toBeRequired();
  });

  it("affiche l'accusé générique dans une région de statut après l'envoi", async () => {
    const user = userEvent.setup();
    render(<ForgotPasswordView />);

    await demander(user);

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        PASSWORD_RESET_ACKNOWLEDGED_MESSAGE,
      );
    });
  });

  it("transmet l'adresse saisie à l'action", async () => {
    const user = userEvent.setup();
    render(<ForgotPasswordView />);

    await demander(user);

    await waitFor(() => {
      expect(requestPasswordResetFormAction).toHaveBeenCalled();
    });
    const formData = requestPasswordResetFormAction.mock
      .calls[0]![1] as FormData;
    expect(formData.get("email")).toBe("camille@example.test");
  });

  it("annonce une erreur de saisie, la lie au champ et y ramène le focus", async () => {
    // WCAG 3.3.1 (A) et 3.3.3 (AA).
    requestPasswordResetFormAction.mockResolvedValue({
      error: "Renseignez une adresse email valide.",
    });
    const user = userEvent.setup();
    render(<ForgotPasswordView />);

    await demander(user);

    const champ = screen.getByLabelText("Adresse email");
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Renseignez une adresse email valide.",
      );
    });
    expect(champ).toHaveAttribute("aria-invalid", "true");
    expect(champ.getAttribute("aria-describedby")).toBeTruthy();
    expect(champ).toHaveFocus();
  });
});
