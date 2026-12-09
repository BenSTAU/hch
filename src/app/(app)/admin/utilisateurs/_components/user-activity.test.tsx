// Désactivation et réactivation depuis la fiche - `US-UTILISATEUR-SUPPRIMER`
// (T-B1-05) : « When je le désactive ET JE CONFIRME ».
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";

const changerActivite = vi.fn();
vi.mock("@/lib/actions/users/changer-activite-utilisateur", () => ({
  changerActiviteUtilisateurAction: (entree: unknown) =>
    changerActivite(entree),
}));

const { UserActivity } = await import("./user-activity");

const ID = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  vi.clearAllMocks();
  changerActivite.mockResolvedValue({ data: { error: undefined } });
});

describe("UserActivity", () => {
  it("demande une confirmation avant de désactiver, et n'envoie rien sans elle", async () => {
    const user = userEvent.setup();
    render(<UserActivity id={ID} version="jeton" actif nom="Inès Garnier" />);

    await user.click(
      screen.getByRole("button", { name: "Désactiver le compte" }),
    );
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(changerActivite).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");
    expect(changerActivite).not.toHaveBeenCalled();
  });

  it("envoie la désactivation avec le jeton de la fiche une fois confirmée", async () => {
    const user = userEvent.setup();
    render(<UserActivity id={ID} version="jeton" actif nom="Inès Garnier" />);

    await user.click(
      screen.getByRole("button", { name: "Désactiver le compte" }),
    );
    await user.click(screen.getByRole("button", { name: "Désactiver" }));

    expect(changerActivite).toHaveBeenCalledWith({
      id: ID,
      version: "jeton",
      actif: false,
    });
  });

  it("annonce le refus du serveur", async () => {
    changerActivite.mockResolvedValue({
      data: {
        error:
          "Ce compte a 2 rendez-vous à venir : annulez-les ou réaffectez-les d'abord",
      },
    });
    const user = userEvent.setup();
    render(<UserActivity id={ID} version="jeton" actif nom="Inès Garnier" />);

    await user.click(
      screen.getByRole("button", { name: "Désactiver le compte" }),
    );
    await user.click(screen.getByRole("button", { name: "Désactiver" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Ce compte a 2 rendez-vous à venir",
      );
    });
  });

  it("propose la réactivation d'un compte désactivé", async () => {
    const user = userEvent.setup();
    render(
      <UserActivity id={ID} version="jeton" actif={false} nom="Inès Garnier" />,
    );

    await user.click(
      screen.getByRole("button", { name: "Réactiver le compte" }),
    );
    await user.click(screen.getByRole("button", { name: "Réactiver" }));

    expect(changerActivite).toHaveBeenCalledWith({
      id: ID,
      version: "jeton",
      actif: true,
    });
  });

  it("n'a aucune violation axe", async () => {
    const { container } = render(
      <UserActivity id={ID} version="jeton" actif nom="Inès Garnier" />,
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
