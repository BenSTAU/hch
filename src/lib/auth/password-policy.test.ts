// @vitest-environment node
import { describe, expect, it } from "vitest";

import { checkPasswordPolicy } from "./password-policy";

const CAMILLE = {
  email: "c.durand@example.test",
  firstname: "Camille",
  lastname: "Durand",
};

describe("checkPasswordPolicy : mots de passe courants (ADR-018 §4)", () => {
  it("refuse un mot de passe de la liste embarquée", () => {
    expect(checkPasswordPolicy("qwerty123456", CAMILLE)).toEqual({
      ok: false,
      reason: "common",
    });
  });

  it("compare sans tenir compte de la casse", () => {
    expect(checkPasswordPolicy("QWERTY123456", CAMILLE)).toEqual({
      ok: false,
      reason: "common",
    });
  });

  it("accepte une phrase de passe qui n'y figure pas", () => {
    expect(checkPasswordPolicy("trois-vélos-dans-la-cour", CAMILLE)).toEqual({
      ok: true,
    });
  });
});

describe("checkPasswordPolicy : termes du contexte (ADR-018 §4)", () => {
  it.each([
    ["le prénom", "camille-et-son-velo"],
    ["le nom", "mon-velo-DURAND-2026"],
    ["la partie locale de l'email", "cdurand-velo-rouge"],
    ["le nom du service", "HomeCyclHome2026!"],
    ["le nom du client fictif", "le-cycle-lyonnais-26"],
  ])("refuse un mot de passe qui contient %s", (_, motDePasse) => {
    expect(checkPasswordPolicy(motDePasse, CAMILLE)).toEqual({
      ok: false,
      reason: "context",
    });
  });

  it("ignore accents et séparateurs dans la comparaison", () => {
    // « Hélène » se retrouve dans « helene » comme dans « H.é.l.è.n.e » :
    // un dérivé du terme reste le terme (NIST, « and derivatives thereof »).
    const helene = { ...CAMILLE, firstname: "Hélène" };
    expect(checkPasswordPolicy("helene-velo-rouge", helene)).toEqual({
      ok: false,
      reason: "context",
    });
    expect(checkPasswordPolicy("velo-H.é.l.è.n.e-42", helene)).toEqual({
      ok: false,
      reason: "context",
    });
  });

  it("ne retient pas un terme de moins de 4 caractères", () => {
    // Un prénom « Al » bloquerait « albatros », « balade », « cheval »… Seuil
    // tranché au plan de T-B1-04.
    const court = { email: "al@example.test", firstname: "Al", lastname: "Bo" };
    expect(checkPasswordPolicy("albatros-du-port-bo", court)).toEqual({
      ok: true,
    });
  });

  it("accepte un mot de passe sans rapport avec le contexte", () => {
    expect(checkPasswordPolicy("trois-vélos-dans-la-cour", CAMILLE)).toEqual({
      ok: true,
    });
  });

  it("tient sans prénom ni nom (seuls l'email et le service)", () => {
    expect(
      checkPasswordPolicy("cdurand-velo-rouge", { email: "c.durand@x.test" }),
    ).toEqual({ ok: false, reason: "context" });
  });
});
