// @vitest-environment node
import bcrypt from "bcrypt";
import { beforeEach, describe, expect, it, vi } from "vitest";

const findUserForLogin = vi.fn();
const replaceLocalPasswordHash = vi.fn();
vi.mock("@/lib/db/queries/auth", () => ({
  findUserForLogin: (email: string) => findUserForLogin(email),
  replaceLocalPasswordHash: (input: unknown) => replaceLocalPasswordHash(input),
}));

const { authenticateWithPassword } = await import("./authenticate");
const { hashPassword, needsRehash, verifyPassword } =
  await import("./password");

const HASH = await hashPassword("bon-mot-de-passe");

function user(overrides: Record<string, unknown> = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    roles: ["ROLE_ADMIN"],
    isActive: true,
    authProviders: [{ provider: "local", passwordHash: HASH }],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  replaceLocalPasswordHash.mockResolvedValue(true);
});

describe("authenticateWithPassword", () => {
  it("accepte des identifiants corrects sur un compte actif", async () => {
    findUserForLogin.mockResolvedValue(user());
    const result = await authenticateWithPassword(
      "admin@homecyclhome.fr",
      "bon-mot-de-passe",
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.user.id).toBe("11111111-1111-4111-8111-111111111111");
      expect(result.user.roles).toEqual(["ROLE_ADMIN"]);
    }
  });

  it("rejette un mauvais mot de passe", async () => {
    findUserForLogin.mockResolvedValue(user());
    const result = await authenticateWithPassword(
      "admin@homecyclhome.fr",
      "mauvais-mot-de-passe",
    );
    expect(result.ok).toBe(false);
  });

  it("rejette un email inconnu", async () => {
    findUserForLogin.mockResolvedValue(null);
    const result = await authenticateWithPassword(
      "inconnu@homecyclhome.fr",
      "bon-mot-de-passe",
    );
    expect(result.ok).toBe(false);
  });

  it("rejette un compte désactivé même avec le bon mot de passe", async () => {
    findUserForLogin.mockResolvedValue(user({ isActive: false }));
    const result = await authenticateWithPassword(
      "admin@homecyclhome.fr",
      "bon-mot-de-passe",
    );
    expect(result.ok).toBe(false);
  });

  it("rejette un compte sans provider local (OAuth pur)", async () => {
    findUserForLogin.mockResolvedValue(user({ authProviders: [] }));
    const result = await authenticateWithPassword(
      "admin@homecyclhome.fr",
      "bon-mot-de-passe",
    );
    expect(result.ok).toBe(false);
  });

  // Anti-énumération (Constitution §4.2, SPEC §6.1) : les quatre causes de
  // refus doivent être indiscernables de l'extérieur. Un appelant qui pourrait
  // distinguer « email inconnu » de « mot de passe faux » permettrait de
  // savoir quels comptes existent.
  it("renvoie un refus strictement identique quelle que soit la cause", async () => {
    const causes = [
      { label: "email inconnu", value: null },
      { label: "mauvais mot de passe", value: user() },
      { label: "compte désactivé", value: user({ isActive: false }) },
      { label: "sans provider local", value: user({ authProviders: [] }) },
    ];

    const results = [];
    for (const cause of causes) {
      findUserForLogin.mockResolvedValue(cause.value);
      results.push(
        await authenticateWithPassword(
          "admin@homecyclhome.fr",
          cause.label === "mauvais mot de passe" ? "faux" : "bon-mot-de-passe",
        ),
      );
    }

    for (const result of results) {
      expect(result).toEqual(results[0]);
    }
  });
});

// ADR-018 §3 : la migration se fait à la connexion réussie, sans reset.
describe("authenticateWithPassword - migration des hashs au login", () => {
  function avecHash(
    passwordHash: string,
    overrides: Record<string, unknown> = {},
  ) {
    return user({
      authProviders: [{ provider: "local", passwordHash }],
      ...overrides,
    });
  }

  /// Le nouveau hash transmis à l'écriture, pour l'examiner.
  function nouveauHashEcrit(): string {
    const appel = replaceLocalPasswordHash.mock.calls[0]?.[0] as
      { nouveauHash: string } | undefined;
    if (!appel) throw new Error("aucune écriture de hash");
    return appel.nouveauHash;
  }

  it("remplace un hash bcrypt par un hash Argon2id quand le mot de passe est bon", async () => {
    const ancien = await bcrypt.hash("bon-mot-de-passe", 10);
    findUserForLogin.mockResolvedValue(avecHash(ancien));

    const result = await authenticateWithPassword(
      "admin@homecyclhome.fr",
      "bon-mot-de-passe",
    );

    expect(result.ok).toBe(true);
    expect(replaceLocalPasswordHash).toHaveBeenCalledWith({
      userId: "11111111-1111-4111-8111-111111111111",
      // L'écriture est conditionnée à l'ancien hash : un mot de passe changé
      // entre-temps ne doit pas être écrasé par celui-ci.
      ancienHash: ancien,
      nouveauHash: expect.stringMatching(/^\$argon2id\$/),
    });
    expect(needsRehash(nouveauHashEcrit())).toBe(false);
    await expect(
      verifyPassword("bon-mot-de-passe", nouveauHashEcrit()),
    ).resolves.toBe(true);
  });

  it("recalcule un hash Argon2id dont les paramètres diffèrent des courants", async () => {
    // Un vrai hash au repli d'ADR-018 §1 (12 Mio, t=3) : réécrire les
    // paramètres d'un hash courant ne correspondrait plus à son empreinte.
    const argon2 = await import("argon2");
    const repli = await argon2.hash("bon-mot-de-passe", {
      type: argon2.argon2id,
      memoryCost: 12288,
      timeCost: 3,
      parallelism: 1,
    });
    findUserForLogin.mockResolvedValue(avecHash(repli));

    const result = await authenticateWithPassword(
      "admin@homecyclhome.fr",
      "bon-mot-de-passe",
    );

    expect(result.ok).toBe(true);
    expect(replaceLocalPasswordHash).toHaveBeenCalledTimes(1);
    expect(nouveauHashEcrit()).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });

  it("ne réécrit rien quand le hash est déjà aux paramètres courants", async () => {
    findUserForLogin.mockResolvedValue(user());
    await authenticateWithPassword("admin@homecyclhome.fr", "bon-mot-de-passe");
    expect(replaceLocalPasswordHash).not.toHaveBeenCalled();
  });

  it("ne migre rien sur un mot de passe faux", async () => {
    findUserForLogin.mockResolvedValue(
      avecHash(await bcrypt.hash("bon-mot-de-passe", 10)),
    );
    await authenticateWithPassword("admin@homecyclhome.fr", "mauvais-mot");
    expect(replaceLocalPasswordHash).not.toHaveBeenCalled();
  });

  it("ne migre rien sur un compte désactivé, même avec le bon mot de passe", async () => {
    // La migration suit une connexion RÉUSSIE (ADR-018 §3) : un compte fermé
    // n'en a pas.
    findUserForLogin.mockResolvedValue(
      avecHash(await bcrypt.hash("bon-mot-de-passe", 10), { isActive: false }),
    );
    const result = await authenticateWithPassword(
      "admin@homecyclhome.fr",
      "bon-mot-de-passe",
    );
    expect(result.ok).toBe(false);
    expect(replaceLocalPasswordHash).not.toHaveBeenCalled();
  });

  it("connecte quand même si l'écriture du nouveau hash échoue", async () => {
    // Le recalcul améliore le stockage, il ne conditionne pas l'accès : la
    // connexion suivante réessaiera.
    const erreur = vi.spyOn(console, "error").mockImplementation(() => {});
    replaceLocalPasswordHash.mockRejectedValue(new Error("base injoignable"));
    findUserForLogin.mockResolvedValue(
      avecHash(await bcrypt.hash("bon-mot-de-passe", 10)),
    );

    const result = await authenticateWithPassword(
      "admin@homecyclhome.fr",
      "bon-mot-de-passe",
    );

    expect(result.ok).toBe(true);
    expect(erreur).toHaveBeenCalled();
    erreur.mockRestore();
  });

  it("ne migre rien sur un hash hors de la fourchette, même avec le bon mot de passe", async () => {
    // Croisement des deux règles d'ADR-018 §5 et §3 : un hash qui annonce des
    // paramètres démesurés est refusé sans calcul, donc la connexion échoue,
    // donc il n'y a pas de connexion réussie à migrer. Ce test tient l'ordre
    // des deux gardes : un recalcul placé avant le contrôle de fourchette
    // ferait payer le coût annoncé par un hash corrompu.
    const erreur = vi.spyOn(console, "error").mockImplementation(() => {});
    const demesure = (await hashPassword("bon-mot-de-passe")).replace(
      /m=\d+,t=\d+,p=\d+/,
      "m=4194304,t=2,p=1",
    );
    findUserForLogin.mockResolvedValue(avecHash(demesure));

    const result = await authenticateWithPassword(
      "admin@homecyclhome.fr",
      "bon-mot-de-passe",
    );

    expect(result.ok).toBe(false);
    expect(replaceLocalPasswordHash).not.toHaveBeenCalled();
    erreur.mockRestore();
  });

  it("migre un mot de passe bcrypt non normalisé sur sa forme NFC", async () => {
    // ADR-018, Conséquences : vérifié tel que saisi, puis recalculé sur la
    // forme NFC. Ensuite, les deux compositions ouvrent le compte.
    const nfc = "café-du-matin-au-port";
    const nfd = nfc.normalize("NFD");
    findUserForLogin.mockResolvedValue(avecHash(await bcrypt.hash(nfd, 10)));

    const result = await authenticateWithPassword("admin@homecyclhome.fr", nfd);

    expect(result.ok).toBe(true);
    await expect(verifyPassword(nfc, nouveauHashEcrit())).resolves.toBe(true);
    await expect(verifyPassword(nfd, nouveauHashEcrit())).resolves.toBe(true);
  });
});
