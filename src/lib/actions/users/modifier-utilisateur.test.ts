// @vitest-environment node
//
// Modification d'un compte - `US-UTILISATEUR-MODIFIER` (T-B1-05) : garde,
// relais du jeton, messages de la SPEC, aucune invalidation sur un refus.
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireAdmin = vi.fn();
vi.mock("@/lib/auth/permissions", () => ({
  requireAdmin: () => requireAdmin(),
}));

const modifierUtilisateur = vi.fn();
vi.mock("@/lib/db/queries/users", () => ({
  modifierUtilisateur: (entree: unknown, actorId: string) =>
    modifierUtilisateur(entree, actorId),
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

const { modifierUtilisateurAction } = await import("./modifier-utilisateur");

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
  phone: "",
  roles: ["ROLE_TECH"],
};

beforeEach(() => {
  vi.clearAllMocks();
  requireAdmin.mockResolvedValue(ADMIN);
  modifierUtilisateur.mockResolvedValue({
    ok: true,
    nom: "Inès Garnier",
    changements: ["roles"],
  });
});

describe("modifierUtilisateurAction, garde de rôle", () => {
  it("refuse un appelant sans ROLE_ADMIN avant toute écriture", async () => {
    requireAdmin.mockRejectedValue(
      Object.assign(new Error("NEXT_HTTP_ERROR_FALLBACK;403"), {
        digest: "NEXT_HTTP_ERROR_FALLBACK;403",
      }),
    );

    await expect(modifierUtilisateurAction(SAISIE)).rejects.toThrow(
      "NEXT_HTTP_ERROR_FALLBACK;403",
    );
    expect(modifierUtilisateur).not.toHaveBeenCalled();
  });
});

describe("modifierUtilisateurAction, relais", () => {
  it("transmet le jeton, le téléphone vidé en NULL et l'auteur", async () => {
    await modifierUtilisateurAction(SAISIE).catch(() => undefined);

    expect(modifierUtilisateur).toHaveBeenCalledWith(
      {
        id: ID,
        version: "jeton-de-la-fiche",
        firstname: "Inès",
        lastname: "Garnier",
        phone: null,
        roles: ["ROLE_TECH"],
      },
      "admin-1",
    );
  });
});

describe("modifierUtilisateurAction, refus", () => {
  it("rend les messages de la SPEC", async () => {
    const attendus: [Record<string, unknown>, string][] = [
      [
        { reason: "perime" },
        "Ce compte a été modifié entre-temps, rechargez la fiche",
      ],
      [
        { reason: "soi_admin" },
        "Vous ne pouvez pas vous retirer le rôle administrateur",
      ],
      [
        { reason: "dernier_admin" },
        "Il doit rester au moins un administrateur actif",
      ],
      [
        { reason: "rendez_vous", nombre: 2 },
        "Ce technicien a 2 rendez-vous à venir : réaffectez-les d'abord",
      ],
      [{ reason: "introuvable" }, "Compte introuvable"],
    ];

    for (const [refus, message] of attendus) {
      modifierUtilisateur.mockResolvedValue({ ok: false, ...refus });
      expect((await modifierUtilisateurAction(SAISIE))?.data?.error).toBe(
        message,
      );
    }
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Ajouts de l'agent testeur (ADR-020 §3, axe « rôles ») : ce que la charge
// utile peut porter. `validations/users.test.ts` éprouve le schéma seul ;
// ici c'est la CHAÎNE action + schéma + relais, la seule que l'appelant
// anonyme atteint - une Server Action exportée est un endpoint POST public
// (ADR-006 v2), et rien ne garantit que le `roles` reçu vienne des cases.
// ─────────────────────────────────────────────────────────────────────────
describe("modifierUtilisateurAction, ce que `roles` peut porter", () => {
  it("canonise l'ordre et les doublons avant d'atteindre la requête", async () => {
    // La forme canonique est celle du jeton de version et de l'audit : si une
    // charge utile pouvait écrire `["ROLE_TECH","ROLE_TECH"]`, le compte
    // porterait un tableau dont l'empreinte ne se reproduirait plus, et la
    // fiche serait périmée dès son premier enregistrement.
    await modifierUtilisateurAction({
      ...SAISIE,
      roles: ["ROLE_TECH", "ROLE_ADMIN", "ROLE_TECH"],
    }).catch(() => undefined);

    expect(modifierUtilisateur).toHaveBeenCalledWith(
      expect.objectContaining({ roles: ["ROLE_ADMIN", "ROLE_TECH"] }),
      "admin-1",
    );
  });

  it("n'appelle pas la requête quand un rôle est inconnu", async () => {
    const resultat = await modifierUtilisateurAction({
      ...SAISIE,
      roles: ["ROLE_TECH", "ROLE_SUPERADMIN"],
    }).catch(() => undefined);

    expect(resultat?.validationErrors).toBeDefined();
    expect(modifierUtilisateur).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it("n'appelle pas la requête quand aucun rôle n'est coché", async () => {
    // `US-UTILISATEUR-MODIFIER` §Cas d'erreur : « Au moins un rôle est requis,
    // et rien n'est écrit ». Un compte sans rôle n'aurait plus d'espace.
    const resultat = await modifierUtilisateurAction({
      ...SAISIE,
      roles: [],
    }).catch(() => undefined);

    expect(resultat?.validationErrors).toBeDefined();
    expect(modifierUtilisateur).not.toHaveBeenCalled();
  });

  it("ne relaie ni email ni statut glissés dans la charge utile", async () => {
    // L'email n'est pas modifiable par l'administrateur (§Contexte), et le
    // statut a sa propre action et sa confirmation.
    await modifierUtilisateurAction({
      ...SAISIE,
      email: "autre@exemple.fr",
      isActive: false,
    } as never).catch(() => undefined);

    const [entree] = modifierUtilisateur.mock.calls[0] as [
      Record<string, unknown>,
    ];
    expect(entree).not.toHaveProperty("email");
    expect(entree).not.toHaveProperty("isActive");
  });

  it("ne laisse pas la charge utile désigner l'auteur de la modification", async () => {
    // L'acteur de l'audit vient du contexte d'`adminActionClient`, pas du
    // formulaire : sinon la trace de la Constitution §4.2 serait choisie par
    // celui qu'elle doit désigner, et la garde « on ne se retire pas son rôle
    // admin » se contournerait en se faisant passer pour quelqu'un d'autre.
    await modifierUtilisateurAction({
      ...SAISIE,
      actorId: "admin-2",
    } as never).catch(() => undefined);

    expect(modifierUtilisateur).toHaveBeenCalledWith(
      expect.anything(),
      "admin-1",
    );
  });
});

describe("modifierUtilisateurAction, succès", () => {
  it("revalide puis redirige avec l'identifiant", async () => {
    await modifierUtilisateurAction(SAISIE).catch(() => undefined);

    expect(revalidatePath).toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith(`/admin/utilisateurs?modifie=${ID}`);
  });

  it("dit « Aucune modification » sans invalider quand rien n'a changé", async () => {
    modifierUtilisateur.mockResolvedValue({
      ok: true,
      nom: "Inès Garnier",
      changements: [],
    });

    await modifierUtilisateurAction(SAISIE).catch(() => undefined);

    expect(revalidatePath).not.toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith("/admin/utilisateurs?inchange=1");
  });
});
