// @vitest-environment node
//
// Server Action d'ajout d'un produit au catalogue. La garde compte ici et pas
// sur l'écran : une Server Action exportée est un endpoint POST public
// (ADR-006 v2).
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireAdmin = vi.fn();
vi.mock("@/lib/auth/permissions", () => ({
  requireAdmin: () => requireAdmin(),
}));

const creerProduit = vi.fn();
vi.mock("@/lib/db/queries/produits", () => ({
  creerProduit: (champs: unknown, actorId: string) =>
    creerProduit(champs, actorId),
}));

const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({
  revalidatePath: (chemin: string, type?: string) =>
    revalidatePath(chemin, type),
}));

const redirect = vi.fn((cible: string) => {
  throw Object.assign(new Error(`NEXT_REDIRECT;${cible}`), {
    digest: `NEXT_REDIRECT;replace;${cible};307;`,
  });
});
vi.mock("next/navigation", () => ({
  redirect: (cible: string) => redirect(cible),
}));

const { ajouterProduitCatalogue } = await import("./ajouter-produit-catalogue");

function forbiddenError(): Error {
  const error = new Error("NEXT_HTTP_ERROR_FALLBACK;403");
  Object.assign(error, { digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
  return error;
}

const ADMIN = {
  id: "admin-1",
  email: "admin@homecyclhome.fr",
  firstname: "Admin",
  lastname: "Principal",
  roles: ["ROLE_ADMIN"],
};

const SAISIE = {
  label: "Antivol en U",
  description: "",
  price: "39,9",
  stock: "15",
  categoryId: "4",
};

beforeEach(() => {
  vi.clearAllMocks();
  requireAdmin.mockResolvedValue(ADMIN);
  creerProduit.mockResolvedValue({ ok: true, id: 12, label: "Antivol en U" });
});

describe("ajouterProduitCatalogue, garde de rôle", () => {
  it("refuse un appelant sans ROLE_ADMIN avant toute écriture", async () => {
    requireAdmin.mockRejectedValue(forbiddenError());

    await expect(ajouterProduitCatalogue(SAISIE)).rejects.toThrow(
      "NEXT_HTTP_ERROR_FALLBACK;403",
    );
    expect(creerProduit).not.toHaveBeenCalled();
  });

  it("refuse avant même la validation du schéma", async () => {
    // Un appelant anonyme ne doit pas lire la forme du schéma dans les erreurs.
    requireAdmin.mockRejectedValue(forbiddenError());

    await expect(
      ajouterProduitCatalogue({} as unknown as typeof SAISIE),
    ).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;403");
  });
});

describe("ajouterProduitCatalogue, écriture", () => {
  it("transmet les valeurs normalisées et l'administrateur du contexte", async () => {
    await ajouterProduitCatalogue(SAISIE).catch(() => undefined);

    expect(creerProduit).toHaveBeenCalledWith(
      {
        label: "Antivol en U",
        description: null,
        price: "39.90",
        stock: 15,
        categoryId: 4,
      },
      "admin-1",
    );
  });

  it("invalide le catalogue puis redirige avec l'IDENTIFIANT, jamais le libellé", async () => {
    await ajouterProduitCatalogue(SAISIE).catch(() => undefined);

    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
    expect(redirect).toHaveBeenCalledWith("/admin/produits?ajoute=12");
  });
});

describe("ajouterProduitCatalogue, refus", () => {
  it("rend les messages de la SPEC", async () => {
    creerProduit.mockResolvedValue({ ok: false, reason: "nom_pris" });
    expect((await ajouterProduitCatalogue(SAISIE))?.data?.error).toBe(
      "Un produit actif portant ce nom existe déjà",
    );

    creerProduit.mockResolvedValue({ ok: false, reason: "categorie_invalide" });
    expect((await ajouterProduitCatalogue(SAISIE))?.data?.error).toBe(
      "Catégorie invalide",
    );
  });

  it("n'invalide ni ne redirige quand rien n'a été écrit", async () => {
    creerProduit.mockResolvedValue({ ok: false, reason: "nom_pris" });

    await ajouterProduitCatalogue(SAISIE);

    expect(revalidatePath).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it("refuse une saisie invalide sans atteindre la base", async () => {
    const resultat = await ajouterProduitCatalogue({ ...SAISIE, stock: "-1" });

    expect(resultat?.validationErrors).toBeDefined();
    expect(creerProduit).not.toHaveBeenCalled();
  });
});
