// @vitest-environment node
import bcrypt from "bcrypt";
import { describe, expect, it } from "vitest";

import {
  DECOY_HASH,
  hashPassword,
  needsRehash,
  verifyPassword,
} from "./password";

/// « café » avec un « é » composé (U+00E9) ou décomposé (« e » + U+0301) :
/// deux suites d'octets différentes pour un mot que l'utilisateur voit à
/// l'identique. Selon le clavier ou le système, l'un ou l'autre arrive.
const CAFE_NFC = "café-du-matin-au-port";
const CAFE_NFD = CAFE_NFC.normalize("NFD");

/// Hash Argon2id dont on remplace les paramètres annoncés : le calcul ne va
/// jamais jusqu'au bout avec ces valeurs-là, c'est ce qu'on vérifie.
function avecParametres(hash: string, parametres: string): string {
  return hash.replace(/m=\d+,t=\d+,p=\d+/, parametres);
}

describe("hashPassword", () => {
  it("produit un hash Argon2id au format PHC, aux paramètres d'ADR-018 §1", async () => {
    const hash = await hashPassword("correct horse battery staple");
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });

  it("ne produit jamais deux fois le même hash pour le même mot de passe", async () => {
    const [a, b] = await Promise.all([
      hashPassword("même mot de passe"),
      hashPassword("même mot de passe"),
    ]);
    // Le sel est aléatoire : deux hashs identiques trahiraient son absence.
    expect(a).not.toBe(b);
  });

  it("hache la forme NFC : les deux compositions d'un même mot ouvrent le compte", async () => {
    const hash = await hashPassword(CAFE_NFD);
    await expect(verifyPassword(CAFE_NFC, hash)).resolves.toBe(true);
    await expect(verifyPassword(CAFE_NFD, hash)).resolves.toBe(true);
  });
});

describe("verifyPassword", () => {
  it("accepte le bon mot de passe", async () => {
    const hash = await hashPassword("s3cr3t-v4lide");
    await expect(verifyPassword("s3cr3t-v4lide", hash)).resolves.toBe(true);
  });

  it("rejette un mauvais mot de passe", async () => {
    const hash = await hashPassword("s3cr3t-v4lide");
    await expect(verifyPassword("s3cr3t-invalide", hash)).resolves.toBe(false);
  });

  it("rejette sans lever quand le hash est absent, vide ou mal formé", async () => {
    // Un compte OAuth pur porte password_hash = NULL. L'appelant ne doit pas
    // avoir à s'en prémunir par un try/catch.
    await expect(verifyPassword("peu importe", null)).resolves.toBe(false);
    await expect(verifyPassword("peu importe", "")).resolves.toBe(false);
    await expect(verifyPassword("peu importe", "pas-un-hash")).resolves.toBe(
      false,
    );
  });

  it("ne reconnaît que les deux préfixes d'ADR-018 §3", async () => {
    const argon2i = (await hashPassword("x-mot-de-passe")).replace(
      "$argon2id$",
      "$argon2i$",
    );
    const bcrypt2a = (await bcrypt.hash("x-mot-de-passe", 10)).replace(
      "$2b$",
      "$2a$",
    );
    await expect(verifyPassword("x-mot-de-passe", argon2i)).resolves.toBe(
      false,
    );
    await expect(verifyPassword("x-mot-de-passe", bcrypt2a)).resolves.toBe(
      false,
    );
  });
});

describe("verifyPassword - hashs bcrypt hérités (ADR-018 §3)", () => {
  it("vérifie encore un hash bcrypt", async () => {
    const hash = await bcrypt.hash("ancien-mot-de-passe", 10);
    await expect(verifyPassword("ancien-mot-de-passe", hash)).resolves.toBe(
      true,
    );
    await expect(verifyPassword("autre-mot-de-passe", hash)).resolves.toBe(
      false,
    );
  });

  it("vérifie l'entrée TELLE QUE SAISIE contre un hash bcrypt, sans la normaliser", async () => {
    // Avant ADR-018, le mot de passe était haché tel quel. Un compte inscrit
    // depuis un clavier qui décompose les accents a un hash de la forme NFD :
    // normaliser l'entrée avant bcrypt le verrouillerait dehors.
    const hash = await bcrypt.hash(CAFE_NFD, 10);
    await expect(verifyPassword(CAFE_NFD, hash)).resolves.toBe(true);
  });

  it("ne rapproche pas les deux compositions contre un hash bcrypt (limite assumée)", async () => {
    // Conséquence directe de la règle précédente, écrite par ADR-018
    // (Conséquences) : tant que le hash est bcrypt, seule la composition
    // d'origine passe. La première connexion réussie lève la limite.
    const hash = await bcrypt.hash(CAFE_NFD, 10);
    await expect(verifyPassword(CAFE_NFC, hash)).resolves.toBe(false);
  });
});

describe("needsRehash", () => {
  it("demande le recalcul de tout hash bcrypt", async () => {
    expect(needsRehash(await bcrypt.hash("ancien-mot-de-passe", 10))).toBe(
      true,
    );
  });

  it("ne demande rien pour un hash Argon2id aux paramètres courants", async () => {
    expect(needsRehash(await hashPassword("mot-de-passe-courant"))).toBe(false);
  });

  it("demande le recalcul d'un hash Argon2id aux paramètres différents", async () => {
    const courant = await hashPassword("mot-de-passe-courant");
    // Le repli d'ADR-018 §1 : ni inférieur ni supérieur au réglage courant,
    // différent. Le recalcul est ce qui fait converger les hashs.
    expect(needsRehash(avecParametres(courant, "m=12288,t=3,p=1"))).toBe(true);
    expect(needsRehash(avecParametres(courant, "m=19456,t=1,p=1"))).toBe(true);
  });

  it("ne demande rien pour un hash qu'il ne sait pas lire", () => {
    expect(needsRehash("pas-un-hash")).toBe(false);
  });
});

describe("le leurre de temps (ADR-018 §6)", () => {
  it("est un hash Argon2id aux paramètres courants", () => {
    // Un leurre resté sur d'anciens paramètres coûterait un autre temps que
    // les vrais hashs, et l'écart trahirait l'existence des comptes. Ce test
    // rougit si les paramètres changent sans que le leurre soit régénéré.
    expect(DECOY_HASH).toMatch(/^\$argon2id\$/);
    expect(needsRehash(DECOY_HASH)).toBe(false);
  });
});
