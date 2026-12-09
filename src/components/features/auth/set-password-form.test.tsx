// Formulaire partagé « Définir un mot de passe » : la réinitialisation
// (T-V3-05) et l'invitation d'un utilisateur (T-B1-05) y aboutissent. Aucune
// maquette ne le dessine (écart assumé, `US-COMPTE-MOT-DE-PASSE-OUBLIE`).
//
// `US-COMPTE-MOT-DE-PASSE-OUBLIE` §Accessibilité AA v1 : erreur annoncée en
// `role="alert"`, focus sur le premier champ en erreur (3.3.3),
// `autocomplete="new-password"` (1.3.5), règles associées au champ par
// `aria-describedby` (3.3.2).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";

import {
  INVITATION_LINK_MESSAGES,
  PASSWORD_RESET_LINK_MESSAGES,
  type SetPasswordFormState,
} from "@/lib/validations/auth";

const { SetPasswordForm } = await import("./set-password-form");

const JETON = "a".repeat(43);
const action =
  vi.fn<
    (
      etat: SetPasswordFormState,
      formData: FormData,
    ) => Promise<SetPasswordFormState>
  >();

/// La variante de réinitialisation : depuis T-B1-05, les messages du lien et
/// le recours sont des props, plus des constantes du formulaire.
function rendre() {
  return render(
    <SetPasswordForm
      action={action}
      token={JETON}
      submitLabel="Enregistrer"
      linkMessages={PASSWORD_RESET_LINK_MESSAGES}
      recours={{ href: "/mot-de-passe-oublie", libelle: "Refaire une demande" }}
    />,
  );
}

async function soumettre(
  user: ReturnType<typeof userEvent.setup>,
  motDePasse = "une-phrase-de-passe-solide",
  confirmation = motDePasse,
) {
  await user.type(
    screen.getByLabelText("Mot de passe", { exact: true }),
    motDePasse,
  );
  await user.type(
    screen.getByLabelText("Confirmer le mot de passe"),
    confirmation,
  );
  await user.click(screen.getByRole("button", { name: "Enregistrer" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  action.mockResolvedValue({});
});

describe("SetPasswordForm : structure accessible", () => {
  it("étiquette les deux champs et les marque `new-password`", () => {
    rendre();

    for (const champ of [
      screen.getByLabelText("Mot de passe", { exact: true }),
      screen.getByLabelText("Confirmer le mot de passe"),
    ]) {
      expect(champ).toHaveAttribute("autocomplete", "new-password");
      expect(champ).toBeRequired();
    }
  });

  it("associe les règles du mot de passe au champ, avant toute soumission", () => {
    rendre();

    const champ = screen.getByLabelText("Mot de passe", { exact: true });
    const ids = (champ.getAttribute("aria-describedby") ?? "").split(" ");
    const regles = ids
      .map((id) => document.getElementById(id))
      .find((noeud) => noeud?.textContent?.includes("De 12 à 128 caractères"));
    expect(regles).toBeTruthy();
  });

  it("offre la bascule d'affichage du mot de passe", () => {
    rendre();

    expect(
      screen.getByRole("button", { name: "Afficher le mot de passe" }),
    ).toHaveAttribute("type", "button");
  });

  it("n'a aucune violation axe", async () => {
    const { container } = rendre();

    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("SetPasswordForm : soumission", () => {
  it("transmet le jeton par un champ caché, avec les deux saisies", async () => {
    const user = userEvent.setup();
    rendre();

    await soumettre(user);

    await waitFor(() => {
      expect(action).toHaveBeenCalled();
    });
    const formData = action.mock.calls[0]![1];
    expect(formData.get("token")).toBe(JETON);
    expect(formData.get("password")).toBe("une-phrase-de-passe-solide");
    expect(formData.get("passwordConfirmation")).toBe(
      "une-phrase-de-passe-solide",
    );
  });

  it("annonce l'erreur, la lie au champ et y déplace le focus", async () => {
    action.mockResolvedValue({
      error: "Vérifiez les champs du formulaire.",
      fieldErrors: { password: "Mot de passe : 12 caractères minimum" },
    });
    const user = userEvent.setup();
    rendre();

    await soumettre(user, "court");

    const champ = screen.getByLabelText("Mot de passe", { exact: true });
    await waitFor(() => {
      expect(champ).toHaveFocus();
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Vérifiez les champs du formulaire.",
    );
    expect(champ).toHaveAttribute("aria-invalid", "true");
    const erreur = (champ.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id))
      .find((noeud) =>
        noeud?.textContent?.includes("Mot de passe : 12 caractères minimum"),
      );
    expect(erreur).toBeTruthy();
  });

  it("déplace le focus sur la confirmation quand elle seule est en erreur", async () => {
    action.mockResolvedValue({
      error: "Vérifiez les champs du formulaire.",
      fieldErrors: {
        passwordConfirmation: "Les mots de passe ne correspondent pas",
      },
    });
    const user = userEvent.setup();
    rendre();

    await soumettre(user, "une-phrase-de-passe-solide", "autre-chose-encore");

    await waitFor(() => {
      expect(screen.getByLabelText("Confirmer le mot de passe")).toHaveFocus();
    });
  });

  it("préfère le premier champ en erreur, dans l'ordre du formulaire", async () => {
    action.mockResolvedValue({
      error: "Vérifiez les champs du formulaire.",
      fieldErrors: {
        passwordConfirmation: "Les mots de passe ne correspondent pas",
        password: "Mot de passe : 12 caractères minimum",
      },
    });
    const user = userEvent.setup();
    rendre();

    await soumettre(user, "court", "autre");

    await waitFor(() => {
      expect(
        screen.getByLabelText("Mot de passe", { exact: true }),
      ).toHaveFocus();
    });
  });

  it("garde le jeton pour la seconde tentative après un refus de politique", async () => {
    // `US-COMPTE-MOT-DE-PASSE-OUBLIE` §Cas d'erreur : « le jeton n'est pas
    // consommé, je peux corriger et revalider ». Un jeton perdu par le
    // formulaire entre les deux soumissions rendrait cette promesse fausse,
    // en « Lien invalide » sur un lien parfaitement bon.
    action.mockResolvedValueOnce({
      error: "Vérifiez les champs du formulaire.",
      fieldErrors: {
        password:
          "Ce mot de passe fait partie des plus courants : choisissez-en un autre",
      },
    });
    const user = userEvent.setup();
    rendre();

    await soumettre(user, "123456789012");
    await waitFor(() => {
      expect(action).toHaveBeenCalledTimes(1);
    });

    // Les deux champs gardent la saisie refusée, ce qui permet de la
    // corriger : on les vide avant de retaper.
    await user.clear(screen.getByLabelText("Mot de passe", { exact: true }));
    await user.clear(screen.getByLabelText("Confirmer le mot de passe"));
    await soumettre(user, "une-autre-phrase-de-passe");

    await waitFor(() => {
      expect(action).toHaveBeenCalledTimes(2);
    });
    const seconde = action.mock.calls[1]![1];
    expect(seconde.get("token")).toBe(JETON);
    expect(seconde.get("password")).toBe("une-autre-phrase-de-passe");
    expect(seconde.get("passwordConfirmation")).toBe(
      "une-autre-phrase-de-passe",
    );
  });

  it("dit l'état du lien quand l'action le refuse, et propose une nouvelle demande", async () => {
    // Le lien peut échoir entre l'ouverture de la page et la validation.
    action.mockResolvedValue({ outcome: "expired" });
    const user = userEvent.setup();
    rendre();

    await soumettre(user);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Lien expiré : refaites une demande de réinitialisation",
      );
    });
    expect(
      screen.getByRole("link", { name: "Refaire une demande" }),
    ).toHaveAttribute("href", "/mot-de-passe-oublie");
  });

  it("dit les messages et le recours qu'on lui passe : la variante d'invitation", async () => {
    // Report de T-V3-05 (constat B3) : la branche de refus codait en dur les
    // messages et le lien de la réinitialisation. Un invité dont le lien a
    // expiré n'a rien à « redemander » sur `/mot-de-passe-oublie`.
    action.mockResolvedValue({ outcome: "expired" });
    const user = userEvent.setup();
    render(
      <SetPasswordForm
        action={action}
        token={JETON}
        submitLabel="Activer mon compte"
        linkMessages={INVITATION_LINK_MESSAGES}
        recours={{
          href: "/activation?renvoi=1",
          libelle: "Recevoir un nouveau lien",
        }}
      />,
    );

    await user.type(
      screen.getByLabelText("Mot de passe", { exact: true }),
      "une-phrase-de-passe-solide",
    );
    await user.type(
      screen.getByLabelText("Confirmer le mot de passe"),
      "une-phrase-de-passe-solide",
    );
    await user.click(
      screen.getByRole("button", { name: "Activer mon compte" }),
    );

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        INVITATION_LINK_MESSAGES.expired,
      );
    });
    expect(
      screen.getByRole("link", { name: "Recevoir un nouveau lien" }),
    ).toHaveAttribute("href", "/activation?renvoi=1");
    expect(
      screen.queryByRole("link", { name: "Refaire une demande" }),
    ).not.toBeInTheDocument();
  });
});
