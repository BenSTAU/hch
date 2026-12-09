// @vitest-environment node
//
// Canal auxiliaire temporel de la DEMANDE de réinitialisation.
//
// Seul un compte actif écrit un jeton et part dans un envoi. La réponse est
// identique (`password-reset.test.ts`), mais l'anti-énumération de la
// Constitution §4.2 porte sur ce qu'un attaquant OBSERVE, et la durée en fait
// partie. Le quota de 3/24 h ne ferme pas ce canal : une seule mesure par
// adresse suffit à classer.
//
// ⚠️ **Les latences sont INJECTÉES, pas mesurées**, comme dans
// `activate.timing.test.ts` : ce fichier prouve que l'écart n'est pas
// structurel (l'envoi SMTP hors du chemin de réponse), pas une valeur d'écart.
import { beforeEach, describe, expect, it, vi } from "vitest";

/// Un aller-retour vers Postgres par le tunnel SSH, hypothèse basse.
const LATENCE_DB = 10;

/// Un aller-retour `smtp.gmail.com`, hypothèse basse (ADR-017).
const LATENCE_SMTP = 150;

function apres<T>(ms: number, valeur: T): Promise<T> {
  return new Promise((resoudre) => setTimeout(() => resoudre(valeur), ms));
}

const findAccountForPasswordReset = vi.fn();
const replacePendingPasswordResetToken = vi.fn();
vi.mock("@/lib/db/queries/auth", () => ({
  findAccountForPasswordReset: (email: string) =>
    findAccountForPasswordReset(email),
  replacePendingPasswordResetToken: (input: unknown) =>
    replacePendingPasswordResetToken(input),
  findPasswordResetToken: async () => null,
  resetPasswordWithToken: async () => false,
}));

const sendPasswordResetEmail = vi.fn();
vi.mock("@/lib/email/reinitialisation", () => ({
  sendPasswordResetEmail: (input: unknown) => sendPasswordResetEmail(input),
}));
vi.mock("@/lib/email/mot-de-passe-modifie", () => ({
  sendPasswordChangedEmail: async () => undefined,
}));

// Lancé et jamais attendu, seule propriété de `after()` qui compte ici.
vi.mock("@/lib/email/dispatch", () => ({
  dispatchEmail: (_libelle: string, envoyer: () => Promise<void>) => {
    void envoyer().catch(() => undefined);
  },
}));

vi.mock("@/lib/rate-limit", () => ({
  // Payé sur TOUS les chemins, avant la lecture du compte.
  consumeRateLimit: () => apres(LATENCE_DB, { allowed: true }),
  clearRateLimit: async () => undefined,
  passwordResetRateLimitKey: (email: string) => `reset:${email}`,
  loginRateLimitKey: (email: string) => `login:${email}`,
  PASSWORD_RESET_LIMIT: 3,
  PASSWORD_RESET_WINDOW_MS: 24 * 60 * 60 * 1000,
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), {
      digest: `NEXT_REDIRECT;push;${url};307;`,
    });
  },
}));

const { requestPasswordReset } = await import("./password-reset");

/// Médiane plutôt que moyenne : un hoquet du ramasse-miettes emporte une
/// moyenne, pas une médiane. Même helper que `activate.timing.test.ts`.
async function medianDuration(run: () => Promise<unknown>, samples = 5) {
  const durations: number[] = [];
  for (let i = 0; i < samples; i += 1) {
    const start = performance.now();
    await run();
    durations.push(performance.now() - start);
  }
  durations.sort((a, b) => a - b);
  return durations[Math.floor(durations.length / 2)]!;
}

function demander(email: string) {
  return requestPasswordReset({ email }).catch(() => undefined);
}

beforeEach(() => {
  vi.clearAllMocks();
  findAccountForPasswordReset.mockImplementation((email: string) =>
    apres(
      LATENCE_DB,
      email === "camille@example.test"
        ? { id: "user-1", firstname: "Camille" }
        : null,
    ),
  );
  replacePendingPasswordResetToken.mockImplementation(() =>
    apres(LATENCE_DB, undefined),
  );
  sendPasswordResetEmail.mockImplementation(() =>
    apres(LATENCE_SMTP, undefined),
  );
});

describe("requestPasswordReset : indiscernabilité au chronomètre", () => {
  it("répond en un temps comparable sur une adresse inconnue et sur un compte actif", async () => {
    const inconnu = await medianDuration(() => demander("absent@example.test"));
    const actif = await medianDuration(() => demander("camille@example.test"));

    // Garde-fou : sans coût mesurable sur le chemin court, la comparaison ne
    // voudrait rien dire.
    expect(inconnu).toBeGreaterThan(5);

    // Seuil large, comme pour le renvoi d'activation : on cherche l'absence
    // de décrochage, pas l'égalité. Un envoi SMTP attendu le ferait passer
    // bien au-delà (150 ms contre 20).
    expect(actif / inconnu).toBeLessThan(3);
  });
});
