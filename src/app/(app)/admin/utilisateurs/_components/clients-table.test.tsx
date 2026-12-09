// Tableau du filtre « Clients » - `US-CLIENT-LISTER` (T-B1-06).
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { axe } from "jest-axe";

import type { ClientAdmin } from "@/lib/db/queries/users";

import { ClientsTable } from "./clients-table";

const ID = "33333333-3333-4333-8333-333333333333";

function client(surcharge: Partial<ClientAdmin> = {}): ClientAdmin {
  return {
    id: ID,
    email: "ines.garnier@example.test",
    firstname: "Inès",
    lastname: "Garnier",
    phone: "+33612345678",
    inscritLe: new Date("2025-03-12T09:30:00.000Z"),
    nombreInterventions: 2,
    statut: "actif",
    ...surcharge,
  };
}

function rendre(
  clients: ClientAdmin[] = [client()],
  tri: "nom" | "inscription" = "nom",
  sens: "asc" | "desc" = "asc",
) {
  return render(
    <ClientsTable
      clients={clients}
      tri={tri}
      sens={sens}
      filtres={{ role: "clients", q: "garnier" }}
    />,
  );
}

function premiereLigne(): HTMLElement {
  const ligne = screen.getAllByRole("row")[1];
  if (!ligne) throw new Error("ligne absente");
  return ligne;
}

describe("ClientsTable", () => {
  it("mène chaque ligne à la fiche CLIENT, pas à la fiche du compte", () => {
    // `US-CLIENT-LISTER` : « chaque ligne ouvre la fiche du client ».
    rendre();
    expect(screen.getByRole("link", { name: "Inès Garnier" })).toHaveAttribute(
      "href",
      `/admin/utilisateurs/${ID}/client`,
    );
  });

  it("montre les colonnes de la SPEC : téléphone, inscription, interventions, statut", () => {
    rendre();

    for (const entete of [
      "Email",
      "Téléphone",
      "Inscription",
      "Interventions",
      "Statut",
    ]) {
      expect(
        screen.getByRole("columnheader", { name: new RegExp(entete) }),
      ).toBeInTheDocument();
    }
    const ligne = premiereLigne();
    expect(within(ligne).getAllByText("+33612345678").length).toBeGreaterThan(
      0,
    );
    expect(within(ligne).getByText("12 mars 2025")).toBeInTheDocument();
    expect(within(ligne).getByText("2")).toBeInTheDocument();
    expect(within(ligne).getByText("Actif")).toBeInTheDocument();
  });

  it("n'affiche pas de colonne Rôles", () => {
    // Plan validé, point 6 : les colonnes de `US-CLIENT-LISTER`, sans plus.
    rendre();
    expect(
      screen.queryByRole("columnheader", { name: /Rôles/ }),
    ).not.toBeInTheDocument();
  });

  it("dit l'absence de téléphone au lieu d'une cellule vide", () => {
    rendre([client({ phone: null })]);
    expect(
      within(premiereLigne()).getAllByText("Non renseigné").length,
    ).toBeGreaterThan(0);
  });

  it("trie par nom ou par inscription, en gardant les filtres", () => {
    rendre([client()], "inscription", "asc");

    const inscription = screen.getByRole("columnheader", {
      name: /Inscription/,
    });
    expect(inscription).toHaveAttribute("aria-sort", "ascending");
    expect(screen.getByRole("columnheader", { name: /Nom/ })).toHaveAttribute(
      "aria-sort",
      "none",
    );

    const lien = within(inscription).getByRole("link");
    const cible = new URL(lien.getAttribute("href") ?? "", "http://x");
    expect(cible.pathname).toBe("/admin/utilisateurs");
    expect(Object.fromEntries(cible.searchParams)).toEqual({
      role: "clients",
      q: "garnier",
      tri: "inscription",
      sens: "desc",
    });
  });

  it("garde email et téléphone lisibles sous le nom quand leurs colonnes se replient", () => {
    // Patron, pièce « Tableau » : ce qui ne tient pas à 375 px passe sous le nom.
    rendre();
    expect(screen.getAllByText("ines.garnier@example.test")).toHaveLength(2);
    expect(screen.getAllByText("+33612345678")).toHaveLength(2);
  });

  it("garde le nombre d'interventions lisible sous le nom quand sa colonne se replie", () => {
    // Mesuré par l'E2E à 375 px : la colonne écrasait le nom.
    rendre([
      client({ id: "a", email: "a@example.test", nombreInterventions: 0 }),
      client({ id: "b", email: "b@example.test", nombreInterventions: 1 }),
      client({ id: "c", email: "c@example.test", nombreInterventions: 2 }),
    ]);
    expect(screen.getByText("0 intervention")).toBeInTheDocument();
    expect(screen.getByText("1 intervention")).toBeInTheDocument();
    expect(screen.getByText("2 interventions")).toBeInTheDocument();
  });

  it("n'a aucune violation axe", async () => {
    const { container } = rendre();
    expect(await axe(container)).toHaveNoViolations();
  });
});
