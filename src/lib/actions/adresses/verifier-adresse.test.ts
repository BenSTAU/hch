// @vitest-environment node
//
// `verifierAdresse`, ouverte au visiteur anonyme et seul appel sortant non
// authentifié du dépôt (points ouverts : relais anonyme vers la BAN). Plafond
// par IP depuis T-B1-08, voie A de l'arbitrage de PLAN S4 §11.1.
//
// La BAN passe par MSW (ADR-014 §Stack) : un compteur sur son handler dit si
// l'appel sortant est parti. Seul ce qui exige un PostgreSQL est mocké.
import { http } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
