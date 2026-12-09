// @vitest-environment node
//
// Invitation d'un utilisateur - `US-UTILISATEUR-AJOUTER` (T-B1-05) : garde
// avant validation, email envoyé seulement après l'écriture, refus sans
// email ni invalidation.
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireAdmin = vi.fn();
vi.mock("@/lib/auth/permissions", () => ({
  requireAdmin: () => requireAdmin(),
}));

const inviterUtilisateur = vi.fn();
vi.mock("@/lib/db/queries/users", () => ({
  inviterUtilisateur: (champs: unknown, actorId: string, jeton: unknown) =>
    inviterUtilisateur(champs, actorId, jeton),
}));

const sendInvitationEmail = vi.fn();
vi.mock("@/lib/email/invitation", () => ({
  sendInvitationEmail: (input: unknown) => sendInvitationEmail(input),
}));

const dispatchEmail = vi.fn(
  (_libelle: string, envoyer: () => Promise<void>) => {
    void envoyer().catch(() => undefined);
  },
);
vi.mock("@/lib/email/dispatch", () => ({
  dispatchEmail: (libelle: string, envoyer: () => Promise<void>) =>
    dispatchEmail(libelle, envoyer),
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

const { inviterUtilisateurAction } = await import("./inviter-utilisateur");
const { hashVerificationToken } = await import("@/lib/auth/verification-token");

const ADMIN = {
  id: "admin-1",
  email: "admin@homecyclhome.fr",
  firstname: "Admin",
  lastname: "Principal",
  roles: ["ROLE_ADMIN"],
};

const SAISIE = {
  firstname: "Inès",
  lastname: "Garnier",
  email: "Ines.Garnier@Exemple.fr",
  roles: ["ROLE_TECH"],
};

const ID = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  vi.clearAllMocks();
  requireAdmin.mockResolvedValue(ADMIN);
  sendInvitationEmail.mockResolvedValue(undefined);
  inviterUtilisateur.mockResolvedValue({
    ok: true,
    id: ID,
    email: "ines.garnier@exemple.fr",
    firstname: "Inès",
  });
});

describe("inviterUtilisateurAction, garde de rôle", () => {
  it("refuse un appelant sans ROLE_ADMIN avant validation et écriture", async () => {
    requireAdmin.mockRejectedValue(
      Object.assign(new Error("NEXT_HTTP_ERROR_FALLBACK;403"), {
        digest: "NEXT_HTTP_ERROR_FALLBACK;403",
      }),
    );

    await expect(inviterUtilisateurAction({} as never)).rejects.toThrow(
      "NEXT_HTTP_ERROR_FALLBACK;403",
    );
    expect(inviterUtilisateur).not.toHaveBeenCalled();
  });
});

describe("inviterUtilisateurAction, succès", () => {
  it("écrit le compte avec l'auteur et un jeton de 24 h rangé par son hash", async () => {
    await inviterUtilisateurAction(SAISIE).catch(() => undefined);

    const [champs, auteur, jeton] = inviterUtilisateur.mock.calls[0] as [
      Record<string, unknown>,
      string,
      { tokenHash: string; expiresAt: Date },
    ];
    expect(champs).toEqual({
      firstname: "Inès",
      lastname: "Garnier",
      email: "ines.garnier@exemple.fr",
      roles: ["ROLE_TECH"],
    });
    expect(auteur).toBe("admin-1");
    expect(jeton.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    const ecart = jeton.expiresAt.getTime() - Date.now();
    expect(ecart).toBeGreaterThan(23.9 * 60 * 60 * 1000);
    expect(ecart).toBeLessThanOrEqual(24 * 60 * 60 * 1000);
  });

  it("envoie le jeton EN CLAIR, dont le hash est celui rangé en base", async () => {
    await inviterUtilisateurAction(SAISIE).catch(() => undefined);

    const [, , jeton] = inviterUtilisateur.mock.calls[0] as [
      unknown,
      unknown,
      { tokenHash: string },
    ];
    const envoi = sendInvitationEmail.mock.calls[0]?.[0] as {
      to: string;
      firstname: string;
      token: string;
    };
    expect(envoi.to).toBe("ines.garnier@exemple.fr");
    expect(envoi.firstname).toBe("Inès");
    expect(hashVerificationToken(envoi.token)).toBe(jeton.tokenHash);
  });

  it("revalide puis redirige vers la liste avec l'identifiant", async () => {
    await inviterUtilisateurAction(SAISIE).catch(() => undefined);

    expect(revalidatePath).toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith(`/admin/utilisateurs?invite=${ID}`);
  });
});

describe("inviterUtilisateurAction, refus", () => {
  it("dit que l'email est pris, sans email ni invalidation", async () => {
    inviterUtilisateur.mockResolvedValue({ ok: false, reason: "email_pris" });

    const resultat = await inviterUtilisateurAction(SAISIE);

    expect(resultat?.data?.error).toBe(
      "Un utilisateur existe déjà avec cet email",
    );
    expect(sendInvitationEmail).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it("refuse une saisie sans rôle sans atteindre la base", async () => {
    const resultat = await inviterUtilisateurAction({ ...SAISIE, roles: [] });

    expect(resultat?.validationErrors).toBeDefined();
    expect(inviterUtilisateur).not.toHaveBeenCalled();
  });
});
