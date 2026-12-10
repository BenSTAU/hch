// @vitest-environment node
//
// `verifierAdresse`, ouverte au visiteur anonyme et seul appel sortant non
// authentifié du dépôt (points ouverts : relais anonyme vers la BAN). Plafond
// par IP depuis T-B1-08, voie A de l'arbitrage de PLAN S4 §11.1.
//
// La BAN passe par MSW (ADR-014 §Stack) : un compteur sur son handler dit si
// l'appel sortant est parti. Seul ce qui exige un PostgreSQL est mocké.
import { http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ADRESSE_DEMO, entiteBan, reponseBan } from "@/mocks/handlers";
import { server } from "@/mocks/node";

let entetes = new Headers();
vi.mock("next/headers", () => ({
  headers: async () => entetes,
}));

const trouverZoneCouvrante = vi.fn();
vi.mock("@/lib/geo/postgis", () => ({
  trouverZoneCouvrante: (point: unknown) => trouverZoneCouvrante(point),
}));

vi.mock("@/lib/db/client", () => ({ db: {} }));
const consumeRateLimit = vi.fn();
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  consumeRateLimit: (...args: unknown[]) => consumeRateLimit(...args),
}));

const { verifierAdresse } = await import("./verifier-adresse");
const { BAN_SEARCH_URL } = await import("@/lib/geo/ban");

const SUGGESTION = {
  label: ADRESSE_DEMO.label,
  street: ADRESSE_DEMO.name,
  postcode: "69003",
  city: "Lyon",
  citycode: "69383",
  lon: ADRESSE_DEMO.lon,
  lat: ADRESSE_DEMO.lat,
};

const TROP_DE_VERIFICATIONS =
  "Trop de vérifications d'adresse. Réessayez dans quelques minutes.";
const INDISPONIBLE =
  "Service de géolocalisation temporairement indisponible. Réessayez.";

let appelsBan = 0;
let quotaAvantBan: boolean | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  entetes = new Headers({ "x-real-ip": "203.0.113.7" });
  appelsBan = 0;
  quotaAvantBan = null;
  consumeRateLimit.mockResolvedValue({ allowed: true });
  trouverZoneCouvrante.mockResolvedValue({
    ok: true,
    zoneId: 1,
    zoneName: "Lyon Centre",
  });
  server.use(
    http.get(BAN_SEARCH_URL, () => {
      appelsBan += 1;
      quotaAvantBan = consumeRateLimit.mock.calls.length > 0;
      return reponseBan([entiteBan({ ...ADRESSE_DEMO, type: "housenumber" })]);
    }),
  );
});

describe("verifierAdresse - plafond par IP (T-B1-08)", () => {
  it("décompte sur l'IP de X-Real-IP, AVANT l'appel sortant", async () => {
    await verifierAdresse(SUGGESTION);

    expect(consumeRateLimit).toHaveBeenCalledWith(
      "geocodage:203.0.113.7",
      30,
      10 * 60 * 1000,
    );
    expect(quotaAvantBan).toBe(true);
  });

  it("ignore X-Forwarded-For, que le client peut forger", async () => {
    // nginx AJOUTE à ce que le client envoie : le premier élément est libre.
    entetes = new Headers({
      "x-forwarded-for": "198.51.100.1",
      "x-real-ip": "203.0.113.7",
    });
    await verifierAdresse(SUGGESTION);
    expect(consumeRateLimit.mock.calls[0]?.[0]).toBe("geocodage:203.0.113.7");

    vi.clearAllMocks();
    consumeRateLimit.mockResolvedValue({ allowed: true });
    entetes = new Headers({ "x-forwarded-for": "198.51.100.1" });
    await verifierAdresse(SUGGESTION);
    expect(consumeRateLimit.mock.calls[0]?.[0]).toBe("geocodage:sans-ip");
  });

  it("refuse au-delà du plafond sans appeler la BAN", async () => {
    consumeRateLimit.mockResolvedValue({
      allowed: false,
      retryAfterMs: 421_000,
    });

    const resultat = await verifierAdresse(SUGGESTION);

    expect(resultat?.data).toEqual({
      ok: false,
      message: TROP_DE_VERIFICATIONS,
      horsZone: false,
    });
    expect(appelsBan).toBe(0);
    expect(trouverZoneCouvrante).not.toHaveBeenCalled();
    expect(JSON.stringify(resultat?.data)).not.toContain("421");
  });

  it("vaut refus sous le message d'indisponibilité quand le quota est en panne", async () => {
    consumeRateLimit.mockRejectedValue(
      Object.assign(new Error("transaction"), { code: "P2028" }),
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const resultat = await verifierAdresse(SUGGESTION);

    expect(resultat?.serverError).toBeUndefined();
    expect(resultat?.data).toEqual({
      ok: false,
      message: INDISPONIBLE,
      horsZone: false,
    });
    expect(appelsBan).toBe(0);
  });

  it("sous le plafond, vérifie l'adresse comme avant", async () => {
    const resultat = await verifierAdresse(SUGGESTION);

    expect(appelsBan).toBe(1);
    expect(resultat?.data).toMatchObject({
      ok: true,
      zoneId: 1,
      zoneName: "Lyon Centre",
    });
  });
});

// Ajouté par l'agent testeur de T-B1-08.
describe("verifierAdresse - plafond par IP, cas limites", () => {
  it("ramène une IPv6 à son /64 avant de décompter", async () => {
    // Un accès IPv6 reçoit un /64 entier : sans ce regroupement, le plafond se
    // contournerait en changeant les 64 bits bas, et le seul test de l'action
    // portait sur une IPv4.
    entetes = new Headers({ "x-real-ip": "2001:db8:1:2:3:4:5:6" });

    await verifierAdresse(SUGGESTION);

    expect(consumeRateLimit.mock.calls[0]?.[0]).toBe(
      "geocodage:2001:db8:1:2::/64",
    );
  });

  it("donne deux compteurs à deux visiteurs, et un seul à deux appels du même", async () => {
    // La propriété qui fait du plafond autre chose qu'un compteur global : un
    // visiteur ne doit pas fermer le tunnel à tous les autres.
    entetes = new Headers({ "x-real-ip": "203.0.113.7" });
    await verifierAdresse(SUGGESTION);
    await verifierAdresse(SUGGESTION);
    entetes = new Headers({ "x-real-ip": "198.51.100.4" });
    await verifierAdresse(SUGGESTION);

    const cles = consumeRateLimit.mock.calls.map(([cle]) => cle);
    expect(cles).toEqual([
      "geocodage:203.0.113.7",
      "geocodage:203.0.113.7",
      "geocodage:198.51.100.4",
    ]);
  });

  it("décompte même quand l'adresse est introuvable, sans jeton gratuit", async () => {
    // Sinon le martèlement le moins cher - un libellé qui ne résout rien -
    // serait exactement celui que le plafond ne verrait pas, alors qu'il coûte
    // un appel sortant à la BAN comme les autres.
    server.use(http.get(BAN_SEARCH_URL, () => reponseBan([])));

    const resultat = await verifierAdresse(SUGGESTION);

    expect(consumeRateLimit).toHaveBeenCalledTimes(1);
    expect(resultat?.data).toEqual({
      ok: false,
      message: "Adresse introuvable. Vérifiez les informations.",
      horsZone: false,
    });
  });

  it("décompte même quand la BAN est en panne", async () => {
    server.use(
      http.get(BAN_SEARCH_URL, () => new Response(null, { status: 503 })),
    );

    const resultat = await verifierAdresse(SUGGESTION);

    expect(consumeRateLimit).toHaveBeenCalledTimes(1);
    expect(resultat?.data).toMatchObject({ ok: false, message: INDISPONIBLE });
  });

  it("ne confond pas un refus de quota avec un hors zone", async () => {
    // `horsZone` pilote l'écran du tunnel : à `true`, il traite le refus comme
    // définitif pour cette adresse. Un quota dépassé est temporaire, et
    // l'adresse n'est pas en cause.
    consumeRateLimit.mockResolvedValue({ allowed: false, retryAfterMs: 1_000 });

    const resultat = await verifierAdresse(SUGGESTION);

    expect(resultat?.data).toMatchObject({
      horsZone: false,
      message: TROP_DE_VERIFICATIONS,
    });
  });
});

describe("verifierAdresse - clé partagée visible en production (T-B1-08)", () => {
  // Constat 2 du testeur, tranché par Benjamin le 2026-12-10 : sans
  // X-Real-IP, tous les visiteurs partagent un seul plafond. En production
  // c'est une mauvaise configuration de nginx, qui doit se lire dans les
  // journaux avant de fermer l'étape adresse à tout le monde.
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("avertit en production quand X-Real-IP manque", async () => {
    vi.stubEnv("NODE_ENV", "production");
    entetes = new Headers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await verifierAdresse(SUGGESTION);

    expect(consumeRateLimit.mock.calls[0]?.[0]).toBe("geocodage:sans-ip");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("X-Real-IP");
  });

  it("n'avertit pas hors production, où aucun nginx ne pose l'en-tête", async () => {
    vi.stubEnv("NODE_ENV", "development");
    entetes = new Headers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await verifierAdresse(SUGGESTION);

    expect(warn).not.toHaveBeenCalled();
  });

  it("n'avertit pas en production quand l'en-tête est exploitable", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await verifierAdresse(SUGGESTION);

    expect(warn).not.toHaveBeenCalled();
  });
});
