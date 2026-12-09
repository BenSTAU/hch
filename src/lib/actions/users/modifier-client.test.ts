// @vitest-environment node
//
// Fiche client - `US-CLIENT-MODIFIER` (T-B1-06) : garde, relais du jeton,
// messages de la SPEC, aucune invalidation sur un refus, et ce que la charge
// utile ne peut PAS porter : la fiche client ne modifie ni l'email ni les rôles.
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireAdmin = vi.fn();
vi.mock("@/lib/auth/permissions", () => ({
  requireAdmin: () => requireAdmin(),
}));

const modifierClient = vi.fn();
vi.mock("@/lib/db/queries/users", () => ({
  modifierClient: (entree: unknown, actorId: string) =>
    modifierClient(entree, actorId),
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

const { modifierClientAction } = await import("./modifier-client");

const ADMIN = {
  id: "admin-1",
  email: "admin@homecyclhome.fr",
  firstname: "Admin",
  lastname: "Principal",
  roles: ["ROLE_ADMIN"],
};

const ID = "33333333-3333-4333-8333-333333333333";

const SAISIE = {
  id: ID,
  version: "jeton-de-la-fiche",
  firstname: "Inès",
  lastname: "Garnier",
  phone: "06 12 34 56 78",
};

beforeEach(() => {
  vi.clearAllMocks();
  requireAdmin.mockResolvedValue(ADMIN);
  modifierClient.mockResolvedValue({
    ok: true,
    nom: "Inès Garnier",
    changements: ["phone"],
  });
});

describe("modifierClientAction, garde de rôle", () => {
  it("refuse un appelant sans ROLE_ADMIN avant toute écriture", async () => {
    requireAdmin.mockRejectedValue(
      Object.assign(new Error("NEXT_HTTP_ERROR_FALLBACK;403"), {
        digest: "NEXT_HTTP_ERROR_FALLBACK;403",
      }),
    );

    await expect(modifierClientAction(SAISIE)).rejects.toThrow(
      "NEXT_HTTP_ERROR_FALLBACK;403",
    );
    expect(modifierClient).not.toHaveBeenCalled();
  });
});

describe("modifierClientAction, relais", () => {
  it("transmet le jeton, le téléphone normalisé et l'auteur", async () => {
    await modifierClientAction(SAISIE).catch(() => undefined);

    expect(modifierClient).toHaveBeenCalledWith(
      {
        id: ID,
        version: "jeton-de-la-fiche",
        firstname: "Inès",
        lastname: "Garnier",
        phone: "+33612345678",
      },
      "admin-1",
    );
  });

  it("ne relaie ni rôles, ni email, ni statut, ni auteur glissés dans la charge utile", async () => {
    // Une Server Action exportée est un endpoint POST public (ADR-006 v2) :
    // l'absence des cases de rôle à l'écran ne prouve rien.
    await modifierClientAction({
      ...SAISIE,
      roles: ["ROLE_ADMIN"],
      email: "autre@exemple.fr",
      isActive: false,
      actorId: "admin-2",
    } as never).catch(() => undefined);

    const [entree, auteur] = modifierClient.mock.calls[0] as [
      Record<string, unknown>,
      string,
    ];
    expect(entree).not.toHaveProperty("roles");
    expect(entree).not.toHaveProperty("email");
    expect(entree).not.toHaveProperty("isActive");
    expect(auteur).toBe("admin-1");
  });

  it("n'appelle pas la requête sur une saisie invalide", async () => {
    const resultat = await modifierClientAction({
      ...SAISIE,
      lastname: "",
      phone: "12",
    }).catch(() => undefined);

    expect(resultat?.validationErrors).toBeDefined();
    expect(modifierClient).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });
});

describe("modifierClientAction, refus", () => {
  it("rend les messages de la SPEC, sans invalider ni rediriger", async () => {
    const attendus: [Record<string, unknown>, string][] = [
      [
        { reason: "perime" },
        "Ce compte a été modifié entre-temps, rechargez la fiche",
      ],
      [{ reason: "introuvable" }, "Compte introuvable"],
    ];

    for (const [refus, message] of attendus) {
      modifierClient.mockResolvedValue({ ok: false, ...refus });
      expect((await modifierClientAction(SAISIE))?.data?.error).toBe(message);
    }
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });
});

describe("modifierClientAction, succès", () => {
  it("revalide puis revient au filtre « Clients » avec l'identifiant", async () => {
    await modifierClientAction(SAISIE).catch(() => undefined);

    expect(revalidatePath).toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith(
      `/admin/utilisateurs?role=clients&client=${ID}`,
    );
  });

  it("dit « Aucune modification » sans invalider quand rien n'a changé", async () => {
    modifierClient.mockResolvedValue({
      ok: true,
      nom: "Inès Garnier",
      changements: [],
    });

    await modifierClientAction(SAISIE).catch(() => undefined);

    expect(revalidatePath).not.toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith(
      "/admin/utilisateurs?role=clients&inchange=1",
    );
  });
});
