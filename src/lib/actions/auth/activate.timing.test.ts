// @vitest-environment node
//
// Canal auxiliaire temporel du RENVOI d'activation.
//
// Le chemin inéligible s'arrête après deux lectures, là où le chemin éligible
// paie en plus un remplacement de jeton et un envoi. La réponse est identique,
// mais l'anti-énumération de la Constitution §4.2 porte sur ce qu'un attaquant
// OBSERVE, et la durée en fait partie. Le quota de 3/24 h ne la ferme pas : il
// est indexé par email, et une seule mesure par adresse suffit à classer.
//
// ⚠️ **Les latences sont INJECTÉES, pas mesurées.** Ce fichier ne prouve
// aucune valeur d'écart : il prouve que l'écart est STRUCTUREL, donc qu'il
// existe pour tout couple de latences non nulles.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { interleavedMedians } from "@/test/interleaved-medians";

/// Un aller-retour vers Postgres à travers le tunnel SSH (CLAUDE.md §Deux postes
/// de développement fixe le seuil de repli à 80 ms de latence de tunnel ; 10 ms
/// est une hypothèse basse, favorable au code testé).
const LATENCE_DB = 10;

/// Un aller-retour `smtp.gmail.com` : connexion, STARTTLS, AUTH, DATA. 150 ms
/// est également une hypothèse basse - ADR-017 §Décision retient Gmail, pas un
/// relais local.
const LATENCE_SMTP = 150;

function apres<T>(ms: number, valeur: T): Promise<T> {
  return new Promise((resoudre) => setTimeout(() => resoudre(valeur), ms));
}

const findAccountForSignup = vi.fn();
const replacePendingEmailVerificationToken = vi.fn();
vi.mock("@/lib/db/queries/auth", () => ({
  findEmailVerificationToken: async () => null,
  activateAccountWithToken: async () => undefined,
  findAccountForSignup: (email: string) => findAccountForSignup(email),
  replacePendingEmailVerificationToken: (input: unknown) =>
    replacePendingEmailVerificationToken(input),
}));

const sendActivationEmail = vi.fn();
vi.mock("@/lib/email/activation", () => ({
  sendActivationEmail: (input: unknown) => sendActivationEmail(input),
}));

// `dispatchEmail` confie l'envoi à `after()` de Next, hors du chemin de
// réponse. Le mock reproduit la seule propriété qui compte ici, lancé et
// jamais attendu : sans lui, `after()` s'exécuterait hors de tout contexte de
// requête Next, ce que la documentation ne définit pas.
vi.mock("@/lib/email/dispatch", () => ({
  dispatchEmail: (_libelle: string, envoyer: () => Promise<void>) => {
    void envoyer().catch(() => undefined);
  },
}));

vi.mock("@/lib/rate-limit", () => ({
  // Payé sur les DEUX chemins : `resendActivation` décompte avant toute
  // lecture de compte, et c'est le bon ordre. Ce n'est pas ce coût-là qui trahit.
  consumeRateLimit: () => apres(LATENCE_DB, { allowed: true }),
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

const { resendActivation } = await import("./activate");

const EN_ATTENTE = {
  id: "user-1",
  firstname: "Camille",
  isActive: false,
  hasCompletedEmailVerification: false,
  hasLocalPassword: true,
};

const DEJA_ACTIVE = {
  id: "user-2",
  firstname: "Alix",
  isActive: true,
  hasCompletedEmailVerification: true,
  hasLocalPassword: true,
};

function renvoyer(email: string) {
  return resendActivation({ email }).catch(() => undefined);
}

beforeEach(() => {
  vi.clearAllMocks();
  findAccountForSignup.mockImplementation((email: string) =>
    apres(LATENCE_DB, email === "camille@example.test" ? EN_ATTENTE : null),
  );
  replacePendingEmailVerificationToken.mockImplementation(() =>
    apres(LATENCE_DB, undefined),
  );
  sendActivationEmail.mockImplementation(() => apres(LATENCE_SMTP, undefined));
});

describe("resendActivation - indiscernabilité au chronomètre", () => {
  // Mesures ENTRELACÉES (`interleavedMedians`) : deux blocs successifs voient
  // deux charges de machine, et un pic sur le second imitait un décrochage
  // (ratio 4,15 sous une passe parallèle, constat 5 du testeur de T-B1-05).

  function inconnu() {
    return renvoyer("absent@example.test");
  }

  function enAttente() {
    findAccountForSignup.mockImplementation(() =>
      apres(LATENCE_DB, EN_ATTENTE),
    );
    return renvoyer("camille@example.test");
  }

  function dejaActive() {
    findAccountForSignup.mockImplementation(() =>
      apres(LATENCE_DB, DEJA_ACTIVE),
    );
    return renvoyer("alix@example.test");
  }

  it("répond en un temps comparable sur une adresse inconnue et sur un renvoi réel", async () => {
    const [cheminInconnu, renvoiReel] = await interleavedMedians([
      () => {
        findAccountForSignup.mockImplementation(() => apres(LATENCE_DB, null));
        return inconnu();
      },
      enAttente,
    ]);

    // Garde-fou : sans coût mesurable sur le chemin court, la comparaison ne
    // voudrait rien dire et un échec ne serait pas interprétable.
    expect(cheminInconnu).toBeGreaterThan(5);

    // Seuil large, comme sur `authenticate` et `signup` : on cherche l'absence
    // de décrochage. Le chemin éligible paie une écriture de plus (le jeton),
    // soit un ratio structurel de 1,5 avec ces latences ; l'envoi SMTP sur le
    // chemin de réponse le porterait au-delà de 6.
    expect(renvoiReel! / cheminInconnu!).toBeLessThan(3);
  });

  it("répond en un temps comparable sur un compte déjà activé", async () => {
    // Variante qui compte davantage que la précédente : ici l'adresse EXISTE
    // dans les deux cas, et seul l'état du compte change. C'est la mesure qui
    // sépare « ce compte est en attente d'activation » de « ce compte est
    // activé ».
    const [active, attente] = await interleavedMedians([dejaActive, enAttente]);

    expect(active).toBeGreaterThan(5);
    expect(attente! / active!).toBeLessThan(3);
  });
});

describe("resendActivation - l'envoi hors du chemin de réponse, sans chronomètre", () => {
  it("répond même si l'envoi SMTP ne se termine jamais", async () => {
    // Propriété que le chronomètre ne fait qu'approcher : si l'action attendait
    // l'envoi, elle ne répondrait pas ici. Insensible à la charge.
    sendActivationEmail.mockImplementation(() => new Promise(() => {}));
    findAccountForSignup.mockImplementation(() =>
      apres(LATENCE_DB, EN_ATTENTE),
    );

    const issue = await Promise.race([
      resendActivation({ email: "camille@example.test" }),
      apres(2_000, "bloquée" as const),
    ]);

    expect(issue).not.toBe("bloquée");
    expect(sendActivationEmail).toHaveBeenCalledTimes(1);
  });
});
