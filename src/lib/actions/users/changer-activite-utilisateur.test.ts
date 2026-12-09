// @vitest-environment node
//
// Désactivation et réactivation - `US-UTILISATEUR-SUPPRIMER` (T-B1-05).
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireAdmin = vi.fn();
vi.mock("@/lib/auth/permissions", () => ({
  requireAdmin: () => requireAdmin(),
}));

const changerActiviteUtilisateur = vi.fn();
vi.mock("@/lib/db/queries/users", () => ({
  changerActiviteUtilisateur: (
    entree: unknown,
    actorId: string,
    maintenant: Date,
  ) => changerActiviteUtilisateur(entree, actorId, maintenant),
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

const { changerActiviteUtilisateurAction } =
  await import("./changer-activite-utilisateur");

const ADMIN = {
  id: "admin-1",
  email: "admin@homecyclhome.fr",
  firstname: "Admin",
  lastname: "Principal",
  roles: ["ROLE_ADMIN"],
};

const ID = "33333333-3333-4333-8333-333333333333";
const DESACTIVER = { id: ID, version: "jeton", actif: false };

beforeEach(() => {
  vi.clearAllMocks();
  requireAdmin.mockResolvedValue(ADMIN);
  changerActiviteUtilisateur.mockResolvedValue({
    ok: true,
    nom: "Inès Garnier",
    change: true,
  });
});

describe("changerActiviteUtilisateurAction", () => {
  it("refuse un appelant sans ROLE_ADMIN avant toute écriture", async () => {
    requireAdmin.mockRejectedValue(
      Object.assign(new Error("NEXT_HTTP_ERROR_FALLBACK;403"), {
        digest: "NEXT_HTTP_ERROR_FALLBACK;403",
      }),
    );

    await expect(changerActiviteUtilisateurAction(DESACTIVER)).rejects.toThrow(
      "NEXT_HTTP_ERROR_FALLBACK;403",
    );
    expect(changerActiviteUtilisateur).not.toHaveBeenCalled();
  });

  it("transmet la demande, l'auteur et l'instant", async () => {
    await changerActiviteUtilisateurAction(DESACTIVER).catch(() => undefined);

    expect(changerActiviteUtilisateur).toHaveBeenCalledWith(
      DESACTIVER,
      "admin-1",
      expect.any(Date),
    );
  });

  it("rend les messages de la SPEC", async () => {
    const attendus: [Record<string, unknown>, string][] = [
      [
        { reason: "perime" },
        "Ce compte a été modifié entre-temps, rechargez la fiche",
      ],
      [
        { reason: "soi_meme" },
        "Vous ne pouvez pas désactiver votre propre compte",
      ],
      [
        { reason: "dernier_admin" },
        "Il doit rester au moins un administrateur actif",
      ],
      [
        { reason: "rendez_vous", nombre: 1 },
        "Ce compte a 1 rendez-vous à venir : annulez-les ou réaffectez-les d'abord",
      ],
      [
        { reason: "en_attente" },
        "Ce compte n'a pas encore été activé par son titulaire",
      ],
      [{ reason: "introuvable" }, "Compte introuvable"],
    ];

    for (const [refus, message] of attendus) {
      changerActiviteUtilisateur.mockResolvedValue({ ok: false, ...refus });
      expect(
        (await changerActiviteUtilisateurAction(DESACTIVER))?.data?.error,
      ).toBe(message);
    }
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it("redirige vers la liste avec le marqueur de désactivation", async () => {
    await changerActiviteUtilisateurAction(DESACTIVER).catch(() => undefined);

    expect(revalidatePath).toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith(
      `/admin/utilisateurs?desactive=${ID}`,
    );
  });

  it("redirige avec le marqueur de réactivation", async () => {
    await changerActiviteUtilisateurAction({
      ...DESACTIVER,
      actif: true,
    }).catch(() => undefined);

    expect(redirect).toHaveBeenCalledWith(`/admin/utilisateurs?reactive=${ID}`);
  });

  it("dit « Aucune modification » quand l'état était déjà celui-là", async () => {
    changerActiviteUtilisateur.mockResolvedValue({
      ok: true,
      nom: "Inès Garnier",
      change: false,
    });

    await changerActiviteUtilisateurAction(DESACTIVER).catch(() => undefined);

    expect(revalidatePath).not.toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith("/admin/utilisateurs?inchange=1");
  });
});
