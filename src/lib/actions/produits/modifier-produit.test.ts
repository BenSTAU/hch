// @vitest-environment node
//
// Server Action de modification d'un produit : garde, relais du jeton de
// version, refus sans écriture ni invalidation.
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireAdmin = vi.fn();
vi.mock("@/lib/auth/permissions", () => ({
  requireAdmin: () => requireAdmin(),
}));

const modifierProduit = vi.fn();
vi.mock("@/lib/db/queries/produits", () => ({
  modifierProduit: (entree: unknown, actorId: string) =>
    modifierProduit(entree, actorId),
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

const { modifierProduitAction } = await import("./modifier-produit");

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
  id: 2,
  version: "jeton-de-la-fiche",
  label: "Antivol en U",
  description: "",
  price: "39.90",
  stock: "12",
  categoryId: "",
  isActive: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  requireAdmin.mockResolvedValue(ADMIN);
  modifierProduit.mockResolvedValue({
    ok: true,
    label: "Antivol en U",
    changements: ["stock"],
  });
});

describe("modifierProduitAction, garde de rôle", () => {
  it("refuse un appelant sans ROLE_ADMIN avant toute écriture", async () => {
    requireAdmin.mockRejectedValue(forbiddenError());

    await expect(modifierProduitAction(SAISIE)).rejects.toThrow(
      "NEXT_HTTP_ERROR_FALLBACK;403",
    );
    expect(modifierProduit).not.toHaveBeenCalled();
  });
});

describe("modifierProduitAction, relais du jeton", () => {
  it("transmet le jeton reçu tel quel, avec le stock compté", async () => {
    await modifierProduitAction(SAISIE).catch(() => undefined);

    expect(modifierProduit).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 2,
        version: "jeton-de-la-fiche",
        stock: 12,
        categoryId: null,
      }),
      "admin-1",
    );
  });

  it("refuse une soumission sans jeton sans atteindre la base", async () => {
    const resultat = await modifierProduitAction({ ...SAISIE, version: "" });

    expect(resultat?.validationErrors).toBeDefined();
    expect(modifierProduit).not.toHaveBeenCalled();
  });
});

describe("modifierProduitAction, refus", () => {
  it("rend le message de la SPEC quand une vente ou un autre administrateur est passé", async () => {
    modifierProduit.mockResolvedValue({ ok: false, reason: "perime" });

    expect((await modifierProduitAction(SAISIE))?.data?.error).toBe(
      "Ce produit a changé entre-temps, rechargez la fiche",
    );
  });

  it("distingue les quatre refus", async () => {
    const attendus = {
      introuvable: "Produit introuvable",
      nom_pris: "Un produit actif portant ce nom existe déjà",
      categorie_invalide: "Catégorie invalide",
    } as const;

    for (const [reason, message] of Object.entries(attendus)) {
      modifierProduit.mockResolvedValue({ ok: false, reason });
      expect((await modifierProduitAction(SAISIE))?.data?.error).toBe(message);
    }
  });

  it("n'invalide ni ne redirige quand rien n'a été écrit", async () => {
    modifierProduit.mockResolvedValue({ ok: false, reason: "perime" });

    await modifierProduitAction(SAISIE);

    expect(revalidatePath).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });
});

describe("modifierProduitAction, succès", () => {
  it("invalide le catalogue puis redirige avec l'identifiant", async () => {
    await modifierProduitAction(SAISIE).catch(() => undefined);

    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
    expect(redirect).toHaveBeenCalledWith("/admin/produits?modifie=2");
  });

  it("n'invalide rien quand rien n'a changé", async () => {
    modifierProduit.mockResolvedValue({
      ok: true,
      label: "Antivol en U",
      changements: [],
    });

    await modifierProduitAction(SAISIE).catch(() => undefined);

    expect(revalidatePath).not.toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith("/admin/produits?inchange=1");
  });
});
