// @vitest-environment node
//
// La suppression de compte, `US-COMPTE-SUPPRIMER`. Éprouve l'orchestration,
// pas les gardes du helper métier : le titulaire vient de la SESSION, la
// session est détruite AVANT la redirection, l'invalidation porte sur le
// layout entier, et un refus ne détruit ni n'invalide rien.
import { beforeEach, describe, expect, it, vi } from "vitest";

const getCurrentUser = vi.fn();
vi.mock("@/lib/auth/dal", () => ({
  getCurrentUser: () => getCurrentUser(),
}));

const pseudonymiserCompte = vi.fn();
vi.mock("@/lib/db/queries/users", () => ({
  pseudonymiserCompte: (args: unknown) => pseudonymiserCompte(args),
}));

// Le quota garde ses vraies constantes et sa vraie fonction de clé ; seules
// ses fonctions d'accès sont remplacées, et le client Prisma neutralisé.
vi.mock("@/lib/db/client", () => ({ db: {} }));
const consumeLockout = vi.fn();
const clearRateLimit = vi.fn();
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  consumeLockout: (...args: unknown[]) => consumeLockout(...args),
  clearRateLimit: (...args: unknown[]) => clearRateLimit(...args),
}));

const destroySession = vi.fn();
vi.mock("@/lib/auth/session", () => ({
  destroySession: () => destroySession(),
}));

const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({
  revalidatePath: (chemin: string, type?: string) =>
    revalidatePath(chemin, type),
}));

// `redirect` de Next fonctionne par throw, et c'est ce qui est reproduit ici :
// un double qui rendrait une valeur laisserait passer du code écrit après lui.
//
// Le `digest` n'est pas décoratif, et il a fait rougir ce test avant de le
// faire passer : c'est à lui que `next-safe-action` reconnaît une redirection
// pour la re-lever. Sans lui, la bibliothèque prend le throw pour une panne et
// rend un `serverError` générique - le client resterait connecté sur un compte
// effacé, en lisant « une erreur est survenue ». Même double que
// `logout.test.ts` et `login.test.ts`.
const redirect = vi.fn((chemin: string) => {
  throw Object.assign(new Error("NEXT_REDIRECT"), {
    digest: `NEXT_REDIRECT;push;${chemin};307;`,
  });
});
vi.mock("next/navigation", () => ({
  redirect: (chemin: string) => redirect(chemin),
}));

const { supprimerCompte } = await import("./supprimer-compte");
const { CHEMIN_COMPTE_SUPPRIME } = await import("@/lib/routes");

const CLIENT = "8c7d6e5f-4a3b-4291-8180-7f6e5d4c3b2a";

beforeEach(() => {
  vi.clearAllMocks();
  getCurrentUser.mockResolvedValue({
    id: CLIENT,
    email: "camille@exemple.fr",
    firstname: "Camille",
    lastname: "Roux",
    roles: ["ROLE_CLIENT"],
  });
  pseudonymiserCompte.mockResolvedValue({ ok: true });
  destroySession.mockResolvedValue(undefined);
  consumeLockout.mockResolvedValue({ allowed: true });
});

describe("supprimerCompte", () => {
  it("passe l'identifiant de la session, jamais celui de la charge utile", async () => {
    // Rappel d'ADR-006 v2 : cette action est un endpoint POST public. Le schéma
    // ne porte aucun identifiant, et c'est la raison pour laquelle le 403 de
    // l'US §Cas d'erreur ne peut pas se produire - il n'y a rien à falsifier.
    await supprimerCompte({ motDePasse: "secret" }).catch(() => undefined);

    expect(pseudonymiserCompte).toHaveBeenCalledWith(
      expect.objectContaining({ userId: CLIENT, motDePasse: "secret" }),
    );
  });

  it("fixe l'instant une seule fois et le transmet au helper", async () => {
    await supprimerCompte({ motDePasse: "secret" }).catch(() => undefined);

    const [args] = pseudonymiserCompte.mock.calls[0] as [{ maintenant: Date }];
    expect(args.maintenant).toBeInstanceOf(Date);
  });

  it("détruit la session puis redirige vers l'accueil avec le message final", async () => {
    // La redirection **traverse** `next-safe-action` au lieu d'être avalée en
    // `serverError` : c'est la propriété que cette assertion tient, et elle
    // n'est vraie que parce que le double porte le `digest` de Next.
    await expect(supprimerCompte({ motDePasse: "secret" })).rejects.toThrow(
      "NEXT_REDIRECT",
    );

    expect(destroySession).toHaveBeenCalledTimes(1);
    expect(redirect).toHaveBeenCalledWith(CHEMIN_COMPTE_SUPPRIME);
    // L'ordre est la propriété, pas la présence : rediriger avant de détruire
    // le cookie afficherait l'accueil en session ouverte sur un compte qui
    // n'existe plus.
    expect(destroySession.mock.invocationCallOrder[0]).toBeLessThan(
      redirect.mock.invocationCallOrder[0] as number,
    );
  });

  it("invalide le layout entier et non la seule page d'accueil", async () => {
    await supprimerCompte({ motDePasse: "secret" }).catch(() => undefined);

    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("rend le libellé de l'US quand le mot de passe est faux, sans rien détruire", async () => {
    pseudonymiserCompte.mockResolvedValue({
      ok: false,
      reason: "mot_de_passe_invalide",
    });

    const resultat = await supprimerCompte({ motDePasse: "faux" });

    expect(resultat?.data).toEqual({
      ok: false,
      message: "Mot de passe incorrect",
    });
    expect(destroySession).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
    // Rien n'a changé en base : revalider ferait recharger l'écran qui porte le
    // message, et le message partirait avec lui.
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("rend le libellé de l'US au dernier administrateur", async () => {
    pseudonymiserCompte.mockResolvedValue({
      ok: false,
      reason: "dernier_admin",
    });

    const resultat = await supprimerCompte({ motDePasse: "secret" });

    expect(resultat?.data?.message).toBe(
      "Vous êtes le dernier administrateur - désignez un remplaçant avant de supprimer votre compte",
    );
    expect(destroySession).not.toHaveBeenCalled();
  });

  it("oriente vers le contact un compte sans mot de passe local", async () => {
    pseudonymiserCompte.mockResolvedValue({
      ok: false,
      reason: "sans_mot_de_passe",
    });

    const resultat = await supprimerCompte({ motDePasse: "peu importe" });

    // Le message doit dire QUOI FAIRE : un compte Google pur ne peut pas
    // confirmer par mot de passe, et l'US ne connaît pas d'autre facteur. Le
    // second facteur est reporté sur la DoD de T-V3-04, qui livre l'OAuth.
    expect(resultat?.data?.message).toMatch(/Google/);
    expect(resultat?.data?.message).toMatch(/Contactez-nous/);
    expect(destroySession).not.toHaveBeenCalled();
  });

  it("refuse l'appelant sans session AVANT toute lecture du schéma", async () => {
    // Le middleware d'`authActionClient` est le seul rempart : `src/proxy.ts`
    // laisse explicitement passer les requêtes portant `Next-Action`. Charge
    // utile volontairement invalide, pour affirmer l'ORDRE middleware puis Zod
    // puis corps : un anonyme n'apprend ni la forme du schéma ni l'existence
    // du compte visé.
    getCurrentUser.mockRejectedValue(new Error("NEXT_REDIRECT"));

    const resultat = await supprimerCompte({ motDePasse: "" }).catch(
      () => undefined,
    );

    expect(pseudonymiserCompte).not.toHaveBeenCalled();
    expect(destroySession).not.toHaveBeenCalled();
    expect(resultat?.validationErrors).toBeUndefined();
  });

  it("refuse un mot de passe vide avant d'atteindre le helper", async () => {
    const resultat = await supprimerCompte({ motDePasse: "" });

    expect(resultat?.validationErrors).toBeDefined();
    expect(pseudonymiserCompte).not.toHaveBeenCalled();
  });

  it("refuse un mot de passe démesuré avant d'atteindre le hachage", async () => {
    // Sans cette borne, un appelant offre au serveur un hachage d'une entrée
    // arbitrairement longue sur un endpoint POST public. La borne est celle
    // de la politique (ADR-018 §4) : aucun mot de passe valide ne la dépasse.
    const resultat = await supprimerCompte({ motDePasse: "a".repeat(129) });

    expect(resultat?.validationErrors).toBeDefined();
    expect(pseudonymiserCompte).not.toHaveBeenCalled();
  });

  it("accepte un mot de passe valide de 128 caractères hors du plan de base", async () => {
    // 128 vélos font 128 points de code, donc un mot de passe que la politique
    // accepte, mais 256 unités UTF-16 : l'ancienne borne `.max(200)` les
    // refusait, et ce compte n'aurait jamais pu se supprimer.
    pseudonymiserCompte.mockResolvedValue({ ok: true });
    // Le succès redirige, par throw.
    await supprimerCompte({ motDePasse: "🚲".repeat(128) }).catch(() => {});

    expect(pseudonymiserCompte).toHaveBeenCalledWith(
      expect.objectContaining({ motDePasse: "🚲".repeat(128) }),
    );
  });
});

describe("supprimerCompte - plafond de tentatives (T-B1-08)", () => {
  // Comme la connexion : 5 échecs, puis 10 minutes de blocage ferme. Une
  // session volée ne doit pas offrir un essai de mot de passe illimité sur
  // la seule mutation irréversible du produit.
  const TROP_DE_TENTATIVES = "Trop de tentatives. Réessayez dans 10 minutes.";

  it("réserve la tentative sur l'identifiant de session, AVANT le mot de passe", async () => {
    await supprimerCompte({ motDePasse: "secret" }).catch(() => undefined);

    expect(consumeLockout).toHaveBeenCalledWith(
      `suppression:${CLIENT}`,
      5,
      10 * 60 * 1000,
    );
    expect(consumeLockout.mock.invocationCallOrder[0]).toBeLessThan(
      pseudonymiserCompte.mock.invocationCallOrder[0]!,
    );
  });

  it("refuse la sixième tentative sans vérifier le mot de passe", async () => {
    consumeLockout.mockResolvedValue({ allowed: false, retryAfterMs: 60_000 });

    const resultat = await supprimerCompte({ motDePasse: "secret" });

    expect(resultat?.data).toEqual({ ok: false, message: TROP_DE_TENTATIVES });
    expect(pseudonymiserCompte).not.toHaveBeenCalled();
    expect(destroySession).not.toHaveBeenCalled();
  });

  it("ne divulgue pas le délai restant", async () => {
    consumeLockout.mockResolvedValue({ allowed: false, retryAfterMs: 421_000 });

    const resultat = await supprimerCompte({ motDePasse: "secret" });

    expect(JSON.stringify(resultat?.data)).not.toContain("421");
  });

  it("vaut refus quand le quota est en panne, sans vérifier le mot de passe", async () => {
    consumeLockout.mockRejectedValue(
      Object.assign(new Error("transaction"), { code: "P2028" }),
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const resultat = await supprimerCompte({ motDePasse: "secret" });

    expect(resultat?.serverError).toBeUndefined();
    expect(resultat?.data).toEqual({ ok: false, message: TROP_DE_TENTATIVES });
    expect(pseudonymiserCompte).not.toHaveBeenCalled();
  });

  it("efface le compteur quand le mot de passe était bon mais la suppression refusée", async () => {
    // Le dernier administrateur a prouvé son mot de passe : ses refus ne
    // doivent pas le mener au blocage, comme une connexion réussie efface le
    // sien.
    pseudonymiserCompte.mockResolvedValue({
      ok: false,
      reason: "dernier_admin",
    });

    await supprimerCompte({ motDePasse: "secret" });

    expect(clearRateLimit).toHaveBeenCalledWith(`suppression:${CLIENT}`);
  });

  it("garde le compteur sur un mauvais mot de passe", async () => {
    pseudonymiserCompte.mockResolvedValue({
      ok: false,
      reason: "mot_de_passe_invalide",
    });

    await supprimerCompte({ motDePasse: "faux" });

    expect(clearRateLimit).not.toHaveBeenCalled();
  });

  // Ajouté par l'agent testeur de T-B1-08.
  it("rend quand même le libellé du dernier administrateur si l'effacement échoue", async () => {
    // L'effacement du compteur est un CONFORT (le titulaire a prouvé son mot
    // de passe), le message est une OBLIGATION de l'US §Cas d'erreur. La même
    // asymétrie est déjà tranchée dans `password-reset.ts:138-143`, où l'échec
    // de `clearRateLimit` est journalisé et n'annule pas l'opération réussie.
    // Ici il n'est pas gardé : une panne transitoire de la base transforme un
    // refus nommé en « Une erreur est survenue », sur l'écran d'une action
    // irréversible, et le dernier administrateur n'apprend pas pourquoi il est
    // refusé.
    pseudonymiserCompte.mockResolvedValue({
      ok: false,
      reason: "dernier_admin",
    });
    clearRateLimit.mockRejectedValue(new Error("base indisponible"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const resultat = await supprimerCompte({ motDePasse: "secret" });

    expect(resultat?.serverError).toBeUndefined();
    expect(resultat?.data?.message).toBe(
      "Vous êtes le dernier administrateur - désignez un remplaçant avant de supprimer votre compte",
    );
  });

  it("rend la tentative d'un compte sans mot de passe local, qui n'a rien à deviner", async () => {
    // Un compte 100 % Google ne peut JAMAIS confirmer par mot de passe : les
    // tentatives consommées ne protégeaient rien, et la sixième remplaçait le
    // message qui dit quoi faire par « Trop de tentatives ». Constat 5 du
    // testeur, tranché par Benjamin le 2026-12-10 : le compteur est effacé,
    // comme pour le dernier administrateur. Oracle inversé par cette
    // décision (règle du test rouge, cas 3) : il figeait le constat.
    pseudonymiserCompte.mockResolvedValue({
      ok: false,
      reason: "sans_mot_de_passe",
    });

    const resultat = await supprimerCompte({ motDePasse: "peu importe" });

    expect(consumeLockout).toHaveBeenCalledTimes(1);
    expect(clearRateLimit).toHaveBeenCalledWith(`suppression:${CLIENT}`);
    expect(resultat?.data?.message).toMatch(/Contactez-nous/);
  });
});
