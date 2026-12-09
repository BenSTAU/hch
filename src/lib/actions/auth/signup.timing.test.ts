// @vitest-environment node
//
// Canal auxiliaire temporel de l'inscription.
//
// `signup.test.ts` prouve que les trois issues produisent la MÊME redirection.
// C'est nécessaire et insuffisant : l'anti-énumération de la Constitution §4.2
// porte sur ce qu'un attaquant peut OBSERVER, et le temps de réponse en fait
// partie. Le formulaire d'inscription est un oracle par nature : lui seul sait
// si une adresse est libre : et aucune DoD de T-V3-02 ne le mentionne.
//
// Sans discipline, l'écart est structurel : le chemin « email libre » exécute
// un hachage, le chemin « email déjà pris » n'en exécute aucun. C'est la classe
// de fuite mesurée sur T-J0-04 à 1 300×-16 000×
// (src/lib/auth/authenticate.timing.test.ts), réintroduite par une autre porte.
//
// L'aller-retour SMTP des chemins qui envoient ne pèse pas sur la réponse :
// l'envoi part après elle, par `after()` (`src/lib/email/dispatch.ts`), ce que
// le mock ci-dessous reproduit.
//
// Mesures entrelacées depuis T-B1-04, seuils inchangés : voir
// `src/test/interleaved-medians.ts`.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { interleavedMedians } from "@/test/interleaved-medians";

const findAccountForSignup = vi.fn();
const createLocalAccount = vi.fn();
const replacePendingEmailVerificationToken = vi.fn();
vi.mock("@/lib/db/queries/auth", () => ({
  findAccountForSignup: (email: string) => findAccountForSignup(email),
  createLocalAccount: (input: unknown) => createLocalAccount(input),
  replacePendingEmailVerificationToken: (input: unknown) =>
    replacePendingEmailVerificationToken(input),
}));

const sendActivationEmail = vi.fn();
vi.mock("@/lib/email/activation", () => ({
  sendActivationEmail: (input: unknown) => sendActivationEmail(input),
}));

// Reproduit la propriété de `src/lib/email/dispatch.ts` qui compte ici : l'envoi
// est lancé mais **pas attendu**, donc son coût ne s'ajoute pas à la durée de
// réponse. C'est ce qui ferme le canal temporel plutôt qu'un leurre.
vi.mock("@/lib/email/dispatch", () => ({
  dispatchEmail: (_libelle: string, envoyer: () => Promise<void>) => {
    void envoyer().catch(() => undefined);
  },
}));

vi.mock("@/lib/rate-limit", () => ({
  consumeRateLimit: async () => ({ allowed: true }),
  activationRateLimitKey: (email: string) => `activation:${email}`,
  ACTIVATION_RESEND_LIMIT: 3,
  ACTIVATION_RESEND_WINDOW_MS: 24 * 60 * 60 * 1000,
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), {
      digest: `NEXT_REDIRECT;push;${url};307;`,
    });
  },
}));

// `@/lib/auth/password` n'est PAS mocké : c'est le coût du hachage qu'on mesure.
const { signup } = await import("./signup");

const FORMULAIRE = {
  firstname: "Camille",
  lastname: "Durand",
  email: "camille@example.test",
  password: "un-mot-de-passe-long",
  passwordConfirmation: "un-mot-de-passe-long",
};

function compte(overrides: Record<string, unknown> = {}) {
  return {
    id: "user-1",
    firstname: "Camille",
    isActive: false,
    hasCompletedEmailVerification: false,
    hasLocalPassword: true,
    ...overrides,
  };
}

/// `redirect()` lève et next-safe-action relance l'interruption : les trois
/// issues rejettent toutes. On mesure le temps passé, pas le résultat : mais une
/// promesse rejetée non capturée ferait échouer la mesure au lieu de la produire.
function soumettre() {
  return signup(FORMULAIRE).catch(() => undefined);
}

/// Un chemin d'inscription : pose l'état du compte, puis soumet.
function issue(compteExistant: unknown) {
  return () => {
    findAccountForSignup.mockResolvedValue(compteExistant);
    return soumettre();
  };
}

const EMAIL_LIBRE = issue(null);
const JAMAIS_ACTIVE = issue(compte());
const DEJA_ACTIVE = issue(
  compte({ isActive: true, hasCompletedEmailVerification: true }),
);

beforeEach(() => {
  vi.clearAllMocks();
  createLocalAccount.mockResolvedValue({ userId: "user-1" });
  sendActivationEmail.mockResolvedValue(undefined);
});

describe("signup : indiscernabilité au chronomètre", () => {
  it("paie le hachage même quand l'email est déjà pris", async () => {
    const [emailLibre, emailPris] = await interleavedMedians([
      EMAIL_LIBRE,
      DEJA_ACTIVE,
    ]);

    // Garde-fou : sans hachage réellement exécuté, la comparaison ne veut rien
    // dire et l'échec du test ne serait pas interprétable.
    expect(emailLibre).toBeGreaterThan(5);
    // Seuil large, comme sur `authenticate` : on ne cherche pas l'égalité à la
    // nanoseconde, on cherche l'absence de décrochage. Une sortie anticipée
    // avant le hachage produit un rapport de deux à trois ordres de grandeur.
    expect(emailPris).toBeGreaterThan(emailLibre! * 0.5);
  });

  it("garde les trois issues dans le même ordre de grandeur", async () => {
    // Formulation directe de la propriété : l'attaquant n'a pas de référence,
    // il a trois séries de mesures et cherche laquelle décroche.
    const mesures = await interleavedMedians([
      EMAIL_LIBRE,
      JAMAIS_ACTIVE,
      DEJA_ACTIVE,
    ]);

    const min = Math.min(...mesures);
    const max = Math.max(...mesures);

    expect(min).toBeGreaterThan(5);
    expect(max / min).toBeLessThan(3);
  });

  it("hache exactement une fois par soumission", async () => {
    // Deux hachages sur un chemin et un seul sur l'autre rétabliraient l'écart
    // que le premier test ferme, avec un facteur 2 au lieu de 1 000 : moins
    // visible, tout aussi exploitable sur un grand nombre de mesures. Le
    // décompte exact est prouvé sans chronomètre dans `signup.test.ts` ; ce
    // test-ci garde la propriété telle qu'un attaquant la mesure.
    const [unSeulHachage, surRenvoi] = await interleavedMedians([
      EMAIL_LIBRE,
      JAMAIS_ACTIVE,
    ]);

    expect(surRenvoi! / unSeulHachage!).toBeLessThan(1.8);
  });
});
