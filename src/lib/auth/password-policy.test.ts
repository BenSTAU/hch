// @vitest-environment node
import { describe, expect, it } from "vitest";

import commonPasswords from "./common-passwords.json";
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

// La liste est une DONNÉE, et la comparaison qui l'exploite est une égalité
// exacte sur la forme NFC passée en minuscules
// (`password-policy.ts`). Une entrée qui sort de ces invariants ne bloque donc
// RIEN, en silence : une majuscule ne sera jamais rencontrée, une entrée de
// moins de 12 points de code est déjà refusée par la longueur, une entrée en
// NFD ne correspondra jamais à une saisie normalisée. Rien ne le vérifiait, et
// la régénération décrite dans `docs/external/common-passwords.md` est
// manuelle.
describe("liste embarquée : invariants du filtrage (T-B1-04)", () => {
  const entrees: readonly string[] = commonPasswords;

  it("porte le nombre d'entrées annoncé par `docs/external/common-passwords.md`", () => {
    expect(entrees).toHaveLength(1197);
  });

  it("n'a que des entrées en minuscules", () => {
    expect(entrees.filter((e) => e !== e.toLowerCase())).toEqual([]);
  });

  it("n'a que des entrées en forme NFC", () => {
    expect(entrees.filter((e) => e !== e.normalize("NFC"))).toEqual([]);
  });

  it("n'a que des entrées de 12 à 128 points de code, les bornes de la politique", () => {
    const horsBornes = entrees.filter((e) => {
      const longueur = [...e].length;
      return longueur < 12 || longueur > 128;
    });
    expect(horsBornes).toEqual([]);
  });

  it("n'a aucun doublon", () => {
    expect(new Set(entrees).size).toBe(entrees.length);
  });
});
