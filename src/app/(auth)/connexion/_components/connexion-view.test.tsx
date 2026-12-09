// Coquille de la page de connexion : tests écrits par l'agent testeur en
// T-J0-04 sur `page.tsx`, **retargés** en T-J0-05 sur `ConnexionView`.
//
// Règle du test rouge, 3ᵉ ligne du tableau (dépendance à un détail
// d'implémentation invalidé par un refactor légitime) : la page a dû devenir
// asynchrone pour lire `searchParams` (Next 16 la type `Promise`) et un RSC
// asynchrone ne se déroule pas sous RTL (ADR-014). Les oracles ci-dessous sont
// **inchangés**, seul leur sujet a bougé : tout ce qu'ils observaient vit
// désormais dans `ConnexionView`, synchrone. Aucune assertion n'a été
// affaiblie, aucun test n'a été supprimé.
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { axe } from "jest-axe";

vi.mock("@/lib/actions/auth/login", () => ({
  loginFormAction: vi.fn(),
}));

const { ConnexionView } = await import("./connexion-view");

describe("ConnexionView - repères et titres", () => {
  it("expose un repère de contenu principal", () => {
    render(<ConnexionView />);
    expect(screen.getByRole("main")).toBeInTheDocument();
  });

  it("porte un H1 unique et nommé", () => {
    // WCAG 1.3.1 (A), RGAA 9.1. Un H1 par page, et il décrit la page.
    render(<ConnexionView />);

    const titres = screen.getAllByRole("heading", { level: 1 });
    expect(titres).toHaveLength(1);
    expect(titres[0]).toHaveTextContent("Connexion");
  });

  it("ne saute aucun niveau de titre", () => {
    render(<ConnexionView />);

    const niveaux = screen
      .getAllByRole("heading")
      .map((titre) => Number(titre.tagName.slice(1)));

    expect(niveaux[0]).toBe(1);
    for (let i = 1; i < niveaux.length; i += 1) {
      expect(niveaux[i]! - niveaux[i - 1]!).toBeLessThanOrEqual(1);
    }
  });

  it("monte réellement le formulaire de connexion", () => {
    // La frontière `"use client"` descend au composant feuille : la coquille
    // reste serveur, le formulaire est client, et l'assemblage doit tenir.
    render(<ConnexionView />);

    expect(screen.getByLabelText("Adresse email")).toBeInTheDocument();
    expect(screen.getByLabelText("Mot de passe")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Se connecter" }),
    ).toBeInTheDocument();
  });

  it("place le formulaire AVANT le panneau latéral dans le document", () => {
    // Écran C6 porté en T-V3-03 : le panneau vert passe à gauche à partir de
    // `lg` par `order`, jamais par l'ordre du DOM. C'est le formulaire que la
    // personne est venue remplir : il doit venir en premier au clavier et au
    // lecteur d'écran, et donner sa hiérarchie de titres (H1 avant H2).
    render(<ConnexionView />);

    const titres = screen.getAllByRole("heading");
    expect(titres[0]).toHaveTextContent("Connexion");
    expect(titres[0]?.tagName).toBe("H1");
  });
});

describe("ConnexionView - sorties de l'écran", () => {
  it("propose le renvoi d'un email d'activation", () => {
    // `US-COMPTE-CONNECTER` §Cas d'erreur : « un bouton “Renvoyer un email
    // d'activation” est présent en dessous du formulaire ». T-V3-02 a livré
    // l'action et le formulaire de renvoi sur l'écran C9 ; il manquait le
    // point d'entrée, seul chemin praticable pour qui n'a plus son lien.
    render(<ConnexionView />);

    expect(
      screen.getByRole("link", { name: /Renvoyer un email d'activation/i }),
    ).toHaveAttribute("href", "/activation?renvoi=1");
  });

  it("renvoie vers l'inscription", () => {
    render(<ConnexionView />);

    expect(
      screen.getByRole("link", { name: /Créer un compte/i }),
    ).toHaveAttribute("href", "/inscription");
  });
});

describe("ConnexionView - retours d'un autre parcours", () => {
  it("annonce l'activation réussie sans voler le repère d'alerte", () => {
    // `US-COMPTE-ACTIVER` §Cas nominal redirige ici avec ce message.
    // `role="status"` et non `alert` : le repère `alert` de cet écran
    // appartient au refus de connexion, et deux le rendraient ambigu.
    render(<ConnexionView activated />);

    const statut = screen.getByRole("status");
    expect(statut).toHaveTextContent(/Compte activé/i);
    expect(screen.getByRole("alert")).toBeEmptyDOMElement();
  });

  it("n'affiche rien de tel sur une visite ordinaire", () => {
    render(<ConnexionView />);

    expect(screen.queryByText(/Compte activé/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Mot de passe mis à jour/i),
    ).not.toBeInTheDocument();
  });

  it("annonce la réinitialisation réussie, dans la même région de statut", () => {
    // `US-COMPTE-MOT-DE-PASSE-OUBLIE` §Cas nominal : « je suis redirigé vers
    // `US-COMPTE-CONNECTER` avec message “Mot de passe mis à jour,
    // connectez-vous avec vos nouveaux identifiants” ».
    render(<ConnexionView passwordReset />);

    expect(screen.getByRole("status")).toHaveTextContent(
      "Mot de passe mis à jour : connectez-vous avec vos nouveaux identifiants",
    );
    expect(screen.getByRole("alert")).toBeEmptyDOMElement();
  });

  it("ne présente aucune violation axe au retour de réinitialisation", async () => {
    const { container } = render(<ConnexionView passwordReset />);

    await expect(axe(container)).resolves.toHaveNoViolations();
  });
});

// DoD T-V3-03 : « `jest-axe` : zéro violation sur la page de connexion (AA
// v1) ». Ajout de l'agent testeur : la case n'avait AUCUN test qui la couvre.
//
// L'inscription (`inscription-view.test.tsx:73`, `signup-form.test.tsx:126`),
// l'activation (`activation-view.test.tsx:45`) et l'écran d'administration
// (`settings-form.test.tsx:351`) portent tous cet audit ; la connexion, qui est
// le seul écran que la SPEC §6.3.2 place au niveau **AA**, ne l'avait pas.
// `login-form.test.tsx:9-10` renvoie à « `jest-axe` […] couvre cet écran en
// E2E ». Ce sont deux outils distincts : `jest-axe` tourne en jsdom sous
// Vitest, `@axe-core/playwright` au navigateur, et la DoD les demande en deux
// lignes séparées.
//
// Ce que cet audit-ci NE prouve PAS, et qu'il ne faut pas lui faire dire :
// axe-core en jsdom ne calcule AUCUN contraste (pas de moteur de rendu) et ne
// mesure aucun indicateur de focus. Les deux critères AA correspondants,
// WCAG 1.4.11 et WCAG 2.4.7, restent hors de sa portée, et le restent
// volontairement.
//
// ⚠️ Ce commentaire citait « la bordure d'input à 1,06:1 arbitrée en T-V3-02 »
// comme un écart vivant. La revue T-B1-02 a rendu `border-input` à la
// primitive le 2026-11-10, soit 3,45:1 : l'écart n'existe plus, et 1.4.11 est
// désormais mesuré au navigateur par `tests/e2e/pages-legales.spec.ts`.
describe("ConnexionView - audit jest-axe", () => {
  it("ne présente aucune violation au repos", async () => {
    const { container } = render(<ConnexionView />);

    await expect(axe(container)).resolves.toHaveNoViolations();
  });

  it("ne présente aucune violation au retour d'activation", async () => {
    // L'écran porte alors DEUX régions live : le `status` du retour
    // d'activation et l'`alert` du formulaire. C'est la configuration où une
    // duplication de repère se glisse sans se voir.
    const { container } = render(<ConnexionView activated />);

    await expect(axe(container)).resolves.toHaveNoViolations();
  });

  it("ne présente aucune violation avec une destination portée", async () => {
    // Le `next` descend en `<input type="hidden">`. Un champ caché sans `name`
    // ni label est correct ; un champ caché qui deviendrait visible sans label
    // ne le serait plus.
    const { container } = render(
      <ConnexionView next="/admin/parametres?onglet=societe" />,
    );

    await expect(axe(container)).resolves.toHaveNoViolations();
  });
});

describe("ConnexionView - destination transmise", () => {
  it("transporte la destination jusqu'au formulaire", async () => {
    // Ajouté en T-J0-05. Le `next` traverse trois couches (page, coquille,
    // formulaire) et un maillon muet ne se verrait qu'à l'exécution, sous la
    // forme d'un utilisateur ramené au mauvais endroit après connexion.
    const { loginFormAction } = await import("@/lib/actions/auth/login");
    const userEvent = (await import("@testing-library/user-event")).default;
    vi.mocked(loginFormAction).mockResolvedValue({});

    render(<ConnexionView next="/admin/parametres?onglet=societe" />);
    const user = userEvent.setup();

    await user.type(
      screen.getByLabelText("Adresse email"),
      "admin@homecyclhome.fr",
    );
    await user.type(screen.getByLabelText("Mot de passe"), "un-mot-de-passe");
    await user.click(screen.getByRole("button", { name: "Se connecter" }));

    // `next` traverse désormais un champ caché du formulaire, seule voie qui
    // survive à une soumission sans JavaScript. L'oracle porte donc sur le
    // FormData reçu, pas sur un objet de props.
    const { loginFormAction: recue } = await import("@/lib/actions/auth/login");
    const formData = vi.mocked(recue).mock.calls[0]?.[1] as FormData;
    expect(formData.get("next")).toBe("/admin/parametres?onglet=societe");
  });
});
