// @vitest-environment node
//
// Les entrées hostiles du hachage : un hash stocké qui annonce un coût démesuré
// (ADR-018 §5), une rafale de connexions simultanées (au plus 4 hachages à la
// fois), et la troncature de bcrypt, qui ne concerne plus que les hashs hérités.
//
// Les deux bibliothèques sont ENVELOPPÉES, pas remplacées : chaque appel part
// vers la vraie fonction, sauf dans le test du plafond, qui tient les appels en
// suspens à la main pour compter ceux qui tournent en même temps.
import { afterEach, describe, expect, it, vi } from "vitest";

const argon2Hash = vi.fn();
const argon2Verify = vi.fn();
vi.mock("argon2", async (importOriginal) => {
  const reel = await importOriginal<typeof import("argon2")>();
  argon2Hash.mockImplementation(reel.hash);
  argon2Verify.mockImplementation(reel.verify);
  return { ...reel, hash: argon2Hash, verify: argon2Verify };
});

const bcryptCompare = vi.fn();
vi.mock("bcrypt", async (importOriginal) => {
  const reel = await importOriginal<{ default: typeof import("bcrypt") }>();
  bcryptCompare.mockImplementation(reel.default.compare);
  return { default: { ...reel.default, compare: bcryptCompare } };
});

const { default: bcrypt } = await import("bcrypt");
const { DECOY_HASH, hashPassword, verifyPassword } = await import("./password");

const HASH = await hashPassword("un-vrai-mot-de-passe");

function avecParametres(parametres: string): string {
  return HASH.replace(/m=\d+,t=\d+,p=\d+/, parametres);
}

afterEach(() => {
  argon2Hash.mockClear();
  argon2Verify.mockClear();
  bcryptCompare.mockClear();
});

describe("paramètres lus dans un hash stocké (ADR-018 §5)", () => {
  it.each([
    ["une mémoire au-delà de 64 Mio", "m=65537,t=2,p=1"],
    ["une mémoire de 4 Gio", "m=4194304,t=2,p=1"],
    ["plus de 10 itérations", "m=19456,t=11,p=1"],
    ["un parallélisme au-delà de 4", "m=19456,t=2,p=5"],
  ])("refuse %s sans calculer avec ces paramètres", async (_, parametres) => {
    const erreur = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(
      verifyPassword("un-vrai-mot-de-passe", avecParametres(parametres)),
    ).resolves.toBe(false);

    // Seul le leurre a été calculé : même coût que les autres refus, et rien
    // aux paramètres annoncés.
    expect(argon2Verify).toHaveBeenCalledTimes(1);
    expect(argon2Verify).toHaveBeenCalledWith(DECOY_HASH, expect.anything());
    // Un hash corrompu est un incident d'exploitation : il se signale.
    expect(erreur).toHaveBeenCalled();
    erreur.mockRestore();
  });

  it.each([
    ["un cost bcrypt de 15", 15],
    ["un cost bcrypt de 31", 31],
    ["un cost bcrypt de 3", 3],
  ])("refuse %s sans lancer bcrypt", async (_, cost) => {
    const erreur = vi.spyOn(console, "error").mockImplementation(() => {});
    const vrai = await bcrypt.hash("un-vrai-mot-de-passe", 4);
    const corrompu = vrai.replace(
      /^\$2b\$04\$/,
      `$2b$${String(cost).padStart(2, "0")}$`,
    );

    await expect(
      verifyPassword("un-vrai-mot-de-passe", corrompu),
    ).resolves.toBe(false);

    expect(bcryptCompare).not.toHaveBeenCalled();
    expect(argon2Verify).toHaveBeenCalledWith(DECOY_HASH, expect.anything());
    erreur.mockRestore();
  });

  it("calcule le leurre sur un hash absent, comme sur un mot de passe faux", async () => {
    await expect(verifyPassword("peu-importe", null)).resolves.toBe(false);
    expect(argon2Verify).toHaveBeenCalledWith(DECOY_HASH, expect.anything());
  });
});

describe("plafond de concurrence (ADR-018 §5)", () => {
  it("ne lance jamais plus de 4 hachages à la fois, et sert les suivants dans l'ordre", async () => {
    const enSuspens: Array<() => void> = [];
    argon2Hash.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          enSuspens.push(() => resolve("$argon2id$fictif"));
        }),
    );
    const laisserTourner = () => new Promise((r) => setTimeout(r, 0));

    const rafale = Array.from({ length: 10 }, (_, i) =>
      hashPassword(`mot-de-passe-${i}`),
    );
    await laisserTourner();
    expect(argon2Hash).toHaveBeenCalledTimes(4);

    // Un hachage se termine : un seul de la file prend sa place.
    enSuspens.shift()!();
    await laisserTourner();
    expect(argon2Hash).toHaveBeenCalledTimes(5);
    expect(argon2Hash.mock.calls[4]?.[0]).toBe("mot-de-passe-4");

    while (enSuspens.length > 0) {
      enSuspens.shift()!();
      await laisserTourner();
    }
    await expect(Promise.all(rafale)).resolves.toHaveLength(10);
    expect(argon2Hash).toHaveBeenCalledTimes(10);
  });

  it("rend son jeton quand un hachage échoue", async () => {
    argon2Hash.mockRejectedValue(new Error("panne du module natif"));
    const echecs = await Promise.allSettled(
      Array.from({ length: 6 }, () => hashPassword("mot-de-passe-qui-echoue")),
    );
    expect(echecs.every((e) => e.status === "rejected")).toBe(true);

    // Sans restitution, quatre échecs suffiraient à bloquer tout hachage futur.
    argon2Hash.mockResolvedValue("$argon2id$fictif");
    await expect(hashPassword("apres-la-panne")).resolves.toBe(
      "$argon2id$fictif",
    );
  });
});

describe("bcrypt hérité, troncature à 72 octets", () => {
  it("un hash bcrypt hérité ne lit que les 72 premiers octets", async () => {
    // Comportement de bcrypt, constaté : il reste vrai pour les comptes non
    // encore migrés. Leur première connexion réussie les recalcule en
    // Argon2id, qui lit l'entrée entière.
    const base = "a".repeat(72);
    const hash = await bcrypt.hash(base, 4);
    await expect(verifyPassword(`${base}-suffixe`, hash)).resolves.toBe(true);
  });

  it("un hash Argon2id lit l'entrée entière, au-delà de 72 octets", async () => {
    const base = "a".repeat(72);
    const hash = await hashPassword(base);
    await expect(verifyPassword(`${base}-suffixe`, hash)).resolves.toBe(false);
  });
});

describe("verifyPassword, entrées dégénérées", () => {
  it("refuse un mot de passe vide contre un hash réel", async () => {
    await expect(verifyPassword("", HASH)).resolves.toBe(false);
  });

  it("refuse sans lever un hash tronqué", async () => {
    await expect(
      verifyPassword("un-vrai-mot-de-passe", HASH.slice(0, 40)),
    ).resolves.toBe(false);
  });
});
