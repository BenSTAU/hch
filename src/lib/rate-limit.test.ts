// @vitest-environment node
//
// Compteur anti-abus, PLAN S4 §11 : fenêtre GLISSANTE pour les renvois
// d'activation et les réinitialisations, blocage FERME de 10 minutes pour les
// échecs de connexion.
//
// La propriété à préserver est l'anti-énumération : la clé compte pour **toute
// chaîne tentée**, sinon « trop de tentatives » ne s'afficherait que pour les
// comptes existants.
import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.fn();
const create = vi.fn();
const deleteMany = vi.fn();

const executeRaw = vi.fn();

// `consumeRateLimit` tourne dans une transaction depuis T-B1-04 : le client de
// transaction est ici le même objet que le client global. Ce que ce mock ne
// prouve pas (le verrou attend réellement), `rate-limit.db.test.ts` le prouve
// contre PostgreSQL.
vi.mock("@/lib/db/client", () => {
  const client = {
    rateLimit: { findMany, create, deleteMany },
    $executeRaw: (...args: unknown[]) => executeRaw(...args),
  };
  return {
    db: {
      ...client,
      $transaction: (callback: (tx: typeof client) => unknown) =>
        callback(client),
    },
  };
});

const {
  ACTIVATION_RESEND_LIMIT,
  ACTIVATION_RESEND_WINDOW_MS,
  LOGIN_FAILURE_LIMIT,
  LOGIN_LOCKOUT_MS,
  PASSWORD_RESET_LIMIT,
  PASSWORD_RESET_WINDOW_MS,
  activationRateLimitKey,
  clearRateLimit,
  consumeRateLimit,
  loginRateLimitKey,
  passwordResetRateLimitKey,
  GEOCODAGE_LIMIT,
  GEOCODAGE_WINDOW_MS,
  consumeLockout,
  geocodageRateLimitKey,
  suppressionRateLimitKey,
} = await import("./rate-limit");

const MAINTENANT = new Date("2026-08-08T12:00:00.000Z");

function ilYA(minutes: number): { attemptedAt: Date } {
  return { attemptedAt: new Date(MAINTENANT.getTime() - minutes * 60_000) };
}

beforeEach(() => {
  vi.clearAllMocks();
  findMany.mockResolvedValue([]);
  deleteMany.mockResolvedValue({ count: 0 });
});

describe("seuils", () => {
  it("plafonne les renvois d'activation à 3 par 24 h", () => {
    // module-1-utilisateurs.md:233, repris par PLAN S4 §11.1.
    expect(ACTIVATION_RESEND_LIMIT).toBe(3);
    expect(ACTIVATION_RESEND_WINDOW_MS).toBe(24 * 60 * 60 * 1000);
  });

  it("préfixe la clé par l'usage, jamais l'email seul", () => {
    // Trois usages partagent la table. Sans préfixe, un échec de connexion
    // consommerait le quota de renvoi d'activation du même email.
    expect(activationRateLimitKey("client@example.test")).toBe(
      "activation:client@example.test",
    );
  });

  it("bloque la connexion 10 minutes fermes au bout de 5 échecs", () => {
    // module-1-utilisateurs.md:298-300 amendée le 2026-08-09, reprise par PLAN
    // S4 §11.1. La durée n'est plus une fenêtre qui glisse mais un blocage qui
    // expire, d'où le nom : `WINDOW` sur une valeur qui ne glisse plus serait
    // un identifiant menteur.
    expect(LOGIN_FAILURE_LIMIT).toBe(5);
    expect(LOGIN_LOCKOUT_MS).toBe(10 * 60 * 1000);
  });

  it("plafonne les demandes de réinitialisation à 3 par 24 h", () => {
    // US-COMPTE-MOT-DE-PASSE-OUBLIE et PLAN S4 §11.1 : 3 / 24 h, fenêtre
    // glissante, clé `reset:<email>`.
    expect(PASSWORD_RESET_LIMIT).toBe(3);
    expect(PASSWORD_RESET_WINDOW_MS).toBe(24 * 60 * 60 * 1000);
    expect(passwordResetRateLimitKey("client@example.test")).toBe(
      "reset:client@example.test",
    );
  });

  it("ramène la clé de réinitialisation à la forme canonique de l'email", () => {
    // Sans quoi chaque variante de casse ou d'espace obtiendrait ses trois
    // demandes : « Client@Example.test » et « client@example.test » désignent
    // la même boîte, donc le même plafond.
    expect(passwordResetRateLimitKey("  Client@Example.TEST ")).toBe(
      "reset:client@example.test",
    );
  });

  it("donne à la connexion un préfixe distinct de l'activation", () => {
    expect(loginRateLimitKey("client@example.test")).toBe(
      "login:client@example.test",
    );
    expect(loginRateLimitKey("client@example.test")).not.toBe(
      activationRateLimitKey("client@example.test"),
    );
  });
});

describe("suppression de compte", () => {
  it("porte le compteur sur l'identifiant du compte, sous un préfixe propre", () => {
    // L'appelant est authentifié : l'identifiant vient de la session et ne
    // change pas, là où l'email changera au bloc 3.
    expect(suppressionRateLimitKey("8c7d6e5f")).toBe("suppression:8c7d6e5f");
    expect(suppressionRateLimitKey("8c7d6e5f")).not.toBe(
      loginRateLimitKey("8c7d6e5f"),
    );
  });
});

describe("géocodage anonyme - clé par IP (PLAN S4 §11.1 amendé, T-B1-08)", () => {
  // La seule surface publique sortante : `verifierAdresse` relaie la BAN
  // pour un visiteur sans compte, donc sans email ni identifiant. L'IP est
  // le seul discriminant, lue sur `X-Real-IP` que nginx écrase.

  it("plafonne à 30 vérifications par 10 minutes", () => {
    expect(GEOCODAGE_LIMIT).toBe(30);
    expect(GEOCODAGE_WINDOW_MS).toBe(10 * 60 * 1000);
  });

  it("porte une IPv4 telle quelle", () => {
    expect(geocodageRateLimitKey("203.0.113.7")).toBe("geocodage:203.0.113.7");
  });

  it("ramène une IPv6 à son /64, qu'un abonné fait tourner à volonté", () => {
    // Un accès IPv6 reçoit en général un /64 entier : sans regroupement, le
    // plafond se contournerait en changeant les 64 bits bas.
    expect(geocodageRateLimitKey("2001:db8:1:2:3:4:5:6")).toBe(
      "geocodage:2001:db8:1:2::/64",
    );
    expect(geocodageRateLimitKey("2001:DB8:1:2:ffff::1")).toBe(
      "geocodage:2001:db8:1:2::/64",
    );
    expect(geocodageRateLimitKey("2001:0db8:0001:0002::")).toBe(
      "geocodage:2001:db8:1:2::/64",
    );
    expect(geocodageRateLimitKey("2001:db8::1")).toBe(
      "geocodage:2001:db8:0:0::/64",
    );
    expect(geocodageRateLimitKey("2001:db8:1:3::1")).not.toBe(
      geocodageRateLimitKey("2001:db8:1:2::1"),
    );
  });

  it("traite une IPv4 encapsulée en IPv6 comme l'IPv4", () => {
    expect(geocodageRateLimitKey("::ffff:203.0.113.7")).toBe(
      "geocodage:203.0.113.7",
    );
  });

  it("retombe sur une clé partagée sans adresse exploitable", () => {
    // En-tête absent : pas de nginx devant (dev, CI). Partagée plutôt
    // qu'ouverte : une production mal configurée se verrait vite.
    for (const valeur of [
      null,
      "",
      "  ",
      "pas une ip",
      "203.0.113.7, 10.0.0.1",
    ]) {
      expect(geocodageRateLimitKey(valeur)).toBe("geocodage:sans-ip");
    }
  });

  it("n'entre jamais dans l'espace de noms d'un usage de compte", () => {
    const cle = geocodageRateLimitKey("203.0.113.7");
    for (const prefixe of [
      "login:",
      "activation:",
      "reset:",
      "upload:",
      "suppression:",
    ]) {
      expect(cle.startsWith(prefixe)).toBe(false);
    }
  });
});

// Ajouté par l'agent testeur de T-B1-08. `X-Real-IP` est une CHAÎNE de
// l'extérieur : nginx est censé l'écraser, mais la fonction de clé est le seul
// endroit du dépôt où cette chaîne est interprétée, et elle doit survivre à
// n'importe quoi. Une exception ici remonterait en `serverError` et rendrait
// une réponse que les autres chemins de `verifierAdresse` n'ont pas.
describe("géocodage anonyme - en-tête hostile ou tordu", () => {
  /// Formes valides, formes limites, formes invalides, et deux tentatives de
  /// détournement de l'espace de noms des compteurs de compte.
  const ENTETES = [
    "203.0.113.7",
    "  203.0.113.7  ",
    "203.0.113.7%eth0",
    "203.0.113.7\n",
    "2001:db8:1:2::1",
    "2001:DB8:1:2::1",
    "fe80::1%eth0",
    "fe80::1%25eth0",
    "::",
    "::1",
    "0:0:0:0:0:0:0:0",
    "1:2:3:4:5:6:7::",
    "::ffff:0.0.0.0",
    "::ffff:255.255.255.255",
    "::ffff:1.2.3.4",
    "::1.2.3.4",
    "64:ff9b::1.2.3.4",
    "2001:db8::1.2.3.4",
    "1:2:3:4:5:6:1.2.3.4",
    "1:2:3:4:5::1.2.3.4",
    "999.999.999.999",
    "2001:db8:::1",
    "203.0.113.7, 10.0.0.1",
    "login:victime@example.test",
    "geocodage:203.0.113.7",
    "sans-ip",
    "%",
    "%%",
    "",
    " ",
    "x".repeat(5_000),
  ] as const;

  it("ne lève jamais, et rend toujours une clé du seul espace géocodage", () => {
    for (const entete of ENTETES) {
      const cle = geocodageRateLimitKey(entete);
      expect(cle.startsWith("geocodage:")).toBe(true);
      expect(cle).not.toContain("\n");
    }
    expect(geocodageRateLimitKey(null).startsWith("geocodage:")).toBe(true);
  });

  it("ne fabrique jamais la clé d'un compteur de compte", () => {
    // Le seul séparateur entre les usages est le préfixe (PLAN S4 §11.1) : une
    // IP qui produirait `login:…` offrirait à un anonyme le compteur d'un
    // titulaire, donc son verrou de connexion.
    for (const entete of [...ENTETES, null]) {
      const cle = geocodageRateLimitKey(entete);
      for (const prefixe of [
        "login:",
        "activation:",
        "reset:",
        "upload:",
        "suppression:",
      ]) {
        expect(cle.startsWith(prefixe)).toBe(false);
      }
    }
  });

  it("donne la même clé à deux écritures du même /64", () => {
    // Si la forme compressée et la forme longue donnaient deux clés, le plafond
    // se contournerait en changeant de notation - nginx n'en écrit qu'une, mais
    // rien dans le code ne le garantit.
    const attendue = geocodageRateLimitKey("2001:db8:1:2::1");
    for (const variante of [
      "2001:0db8:0001:0002:0000:0000:0000:0001",
      "2001:db8:1:2:0:0:0:1",
      "2001:DB8:1:2::1",
      "  2001:db8:1:2::1  ",
      "2001:db8:1:2::1%eth0",
      "2001:db8:1:2:ffff:ffff:ffff:ffff",
    ]) {
      expect(geocodageRateLimitKey(variante)).toBe(attendue);
    }
  });

  it("ne confond pas deux /64 voisins, ni l'IPv4 avec l'IPv6 qui l'encapsule", () => {
    const cles = new Set([
      geocodageRateLimitKey("2001:db8:1:2::1"),
      geocodageRateLimitKey("2001:db8:1:3::1"),
      geocodageRateLimitKey("2001:db8:2:2::1"),
      geocodageRateLimitKey("203.0.113.7"),
      geocodageRateLimitKey("203.0.113.8"),
      geocodageRateLimitKey("geocodage:sans-ip"),
    ]);
    expect(cles.size).toBe(6);
    // L'IPv4 encapsulée en notation pointée rejoint bien sa propre IPv4.
    expect(geocodageRateLimitKey("::ffff:203.0.113.7")).toBe(
      geocodageRateLimitKey("203.0.113.7"),
    );
  });
});

// Régime FERME (SPEC §298-300) : la connexion et, depuis T-B1-08, la
// suppression de compte. La tentative est RÉSERVÉE sous le verrou de la clé
// avant la vérification du mot de passe, et le succès efface le compteur :
// compter les tentatives revient alors à compter les échecs, sans la course
// qui laissait une rafale passer avant le premier enregistrement.
//
// ⚠️ Le blocage est FERME et la fenêtre ne glisse pas : sous une fenêtre
// glissante, une requête toutes les 3 minutes suffit à tenir indéfiniment le
// verrou sur le compte d'un tiers.
describe("consumeLockout - blocage ferme", () => {
  it("autorise sous le seuil et réserve la tentative", async () => {
    findMany.mockResolvedValue([ilYA(10), ilYA(5)]);

    const verdict = await consumeLockout("login:a@b.test", 5, 10 * 60_000, {
      now: MAINTENANT,
    });

    expect(verdict).toEqual({ allowed: true });
    expect(create).toHaveBeenCalledWith({
      data: { key: "login:a@b.test", attemptedAt: MAINTENANT },
    });
  });

  it("prend le verrou de la clé avant de lire le compteur", async () => {
    await consumeLockout("login:a@b.test", 5, 10 * 60_000, {
      now: MAINTENANT,
    });

    const [gabarit, cle] = executeRaw.mock.calls[0] as [
      TemplateStringsArray,
      string,
    ];
    expect(gabarit.join("?")).toContain("pg_advisory_xact_lock");
    expect(cle).toBe("login:a@b.test");
    expect(executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      findMany.mock.invocationCallOrder[0]!,
    );
  });

  it("réserve aussi après la remise à zéro d'un verrou expiré", async () => {
    findMany.mockResolvedValue([
      ilYA(24),
      ilYA(20),
      ilYA(16),
      ilYA(14),
      ilYA(10),
    ]);

    await consumeLockout("login:a@b.test", 5, 10 * 60_000, {
      now: MAINTENANT,
    });

    expect(create).toHaveBeenCalledWith({
      data: { key: "login:a@b.test", attemptedAt: MAINTENANT },
    });
  });

  it("bloque au 5e échec et date l'échéance sur CET échec, pas sur le premier", async () => {
    // Le pivot du changement. En fenêtre glissante le délai partait de la plus
    // ANCIENNE des cinq (ici 60 000 ms) : c'est elle qui allait sortir et
    // libérer un jeton. Un blocage ferme part du 5e échec, celui qui arme le
    // verrou, et dure 10 minutes pleines quoi qu'il arrive ensuite.
    findMany.mockResolvedValue([ilYA(14), ilYA(10), ilYA(6), ilYA(3), ilYA(1)]);

    const verdict = await consumeLockout("login:a@b.test", 5, 10 * 60_000, {
      now: MAINTENANT,
    });

    expect(verdict).toEqual({ allowed: false, retryAfterMs: 9 * 60_000 });
  });

  it("n'enregistre rien même quand il refuse", async () => {
    findMany.mockResolvedValue([ilYA(14), ilYA(10), ilYA(6), ilYA(3), ilYA(1)]);

    await consumeLockout("login:a@b.test", 5, 10 * 60_000, {
      now: MAINTENANT,
    });

    expect(create).not.toHaveBeenCalled();
  });

  it("ne prolonge pas l'échéance quand on insiste pendant le blocage", async () => {
    // La 6e tentative, puis la 7e deux minutes plus tard, lisent le même 5e
    // échec : l'échéance ne bouge pas d'une milliseconde, elle se rapproche.
    // C'est exactement le défaut relevé le 2026-08-09 - marteler tenait le
    // verrou ouvert indéfiniment.
    findMany.mockResolvedValue([ilYA(14), ilYA(10), ilYA(6), ilYA(3), ilYA(1)]);

    const sixieme = await consumeLockout("login:a@b.test", 5, 10 * 60_000, {
      now: MAINTENANT,
    });
    const septieme = await consumeLockout("login:a@b.test", 5, 10 * 60_000, {
      now: new Date(MAINTENANT.getTime() + 2 * 60_000),
    });

    expect(sixieme).toEqual({ allowed: false, retryAfterMs: 9 * 60_000 });
    expect(septieme).toEqual({ allowed: false, retryAfterMs: 7 * 60_000 });
    expect(create).not.toHaveBeenCalled();
  });

  it("tient encore une seconde avant l'échéance", async () => {
    findMany.mockResolvedValue([
      ilYA(14),
      ilYA(13),
      ilYA(12),
      ilYA(11),
      { attemptedAt: new Date(MAINTENANT.getTime() - (10 * 60_000 - 1_000)) },
    ]);

    const verdict = await consumeLockout("login:a@b.test", 5, 10 * 60_000, {
      now: MAINTENANT,
    });

    expect(verdict).toEqual({ allowed: false, retryAfterMs: 1_000 });
  });

  it("remet le compteur à zéro à l'expiration, et l'efface vraiment", async () => {
    // « puis compteur remis à zéro » (SPEC §300). La remise à zéro doit être
    // ÉCRITE : laisser les cinq lignes en place ferait retomber la 6e tentative
    // sur un compteur déjà plein, et le blocage se rearmerait tout seul.
    findMany.mockResolvedValue([
      ilYA(24),
      ilYA(20),
      ilYA(16),
      ilYA(14),
      ilYA(10),
    ]);

    const verdict = await consumeLockout("login:a@b.test", 5, 10 * 60_000, {
      now: MAINTENANT,
    });

    expect(verdict).toEqual({ allowed: true });
    expect(deleteMany).toHaveBeenCalledWith({
      where: {
        key: "login:a@b.test",
        // Borné aux lignes RELUES, pas la clé entière : un échec concurrent
        // enregistré entre la lecture et la suppression appartient au cycle
        // suivant et ne doit pas disparaître avec l'ancien.
        attemptedAt: { lte: new Date(MAINTENANT.getTime() - 10 * 60_000) },
      },
    });
  });

  it("ne fait plus glisser la fenêtre : cinq échecs étalés bloquent quand même", async () => {
    // Quatre échecs très anciens et un récent. En fenêtre glissante de 15 min,
    // les quatre premiers étaient sortis et la tentative passait. Le compteur
    // ferme ne les oublie plus : seuls une connexion réussie (`clearRateLimit`)
    // ou la purge des 24 h les effacent. Conséquence assumée de l'amendement.
    findMany.mockResolvedValue([
      ilYA(90),
      ilYA(88),
      ilYA(86),
      ilYA(84),
      ilYA(5),
    ]);

    const verdict = await consumeLockout("login:a@b.test", 5, 10 * 60_000, {
      now: MAINTENANT,
    });

    expect(verdict).toEqual({ allowed: false, retryAfterMs: 5 * 60_000 });
  });

  it("compte pour une chaîne qui ne désigne aucun compte", async () => {
    // PLAN S4 §11.2. C'est la propriété qui empêche « trop de tentatives » de
    // devenir un oracle d'existence : le helper ne consulte jamais `users`.
    const verdict = await consumeLockout(
      "login:inconnu@example.test",
      5,
      10 * 60_000,
      { now: MAINTENANT },
    );

    expect(verdict).toEqual({ allowed: true });
  });

  it("lit la clé sans borne de fenêtre, et laisse la purge des 24 h trancher", async () => {
    // Plus de borne `gte` : une ligne dans la table appartient au cycle
    // courant tant que le blocage n'a pas expiré, quel que soit son âge.
    await consumeLockout("login:a@b.test", 5, 10 * 60_000, {
      now: MAINTENANT,
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { key: "login:a@b.test" } }),
    );
  });

  it("purge sur 24 h, la plus large des fenêtres", async () => {
    // Purger sur 10 min effacerait les lignes que le renvoi d'activation compte
    // encore sur 24 h, et un attaquant obtiendrait un quota de renvoi neuf en
    // soumettant une connexion.
    await consumeLockout("login:a@b.test", 5, 10 * 60_000, {
      now: MAINTENANT,
    });

    expect(deleteMany).toHaveBeenCalledWith({
      where: {
        attemptedAt: { lt: new Date(MAINTENANT.getTime() - 24 * 60 * 60_000) },
      },
    });
  });

  it("borne la lecture au plafond", async () => {
    // `take: limit`, en ordre croissant : la 5e ligne lue est l'échec qui arme
    // le verrou. La lecture est faite à chaque soumission, y compris par qui
    // martèle - sans borne, chaque refus coûterait de plus en plus cher.
    await consumeLockout("login:a@b.test", 5, 10 * 60_000, {
      now: MAINTENANT,
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 5, orderBy: { attemptedAt: "asc" } }),
    );
  });

  it("ne lit que la clé demandée, jamais l'ensemble de la table", async () => {
    // Un plafond global transformerait cinq erreurs de frappe d'un visiteur en
    // déni de service pour tous les autres.
    findMany.mockResolvedValue([ilYA(1), ilYA(2), ilYA(3), ilYA(4), ilYA(5)]);

    await consumeLockout("login:a@b.test", 5, 10 * 60_000, {
      now: MAINTENANT,
    });

    const args = findMany.mock.calls[0]?.[0] as { where: { key: string } };
    expect(args.where.key).toBe("login:a@b.test");
  });
});

describe("cloisonnement des usages", () => {
  // La table est PARTAGÉE entre des compteurs aux
  // plafonds très différents, et depuis le 2026-08-09 aux régimes différents :
  // 5 échecs puis 10 min de verrou ferme pour la connexion, 3/24 h glissantes
  // pour le renvoi d'activation, autant pour la réinitialisation en T-V3-05. Le
  // seul séparateur est le préfixe de clé : s'il fuit, le quota le plus
  // permissif rouvre le plus strict.

  it("n'ouvre aucune collision entre les deux espaces de noms", async () => {
    // Ni l'un ni l'autre des préfixes n'est préfixe de l'autre, donc aucune
    // adresse - si tordue soit-elle - ne peut fabriquer une clé `login:` qui
    // vaille une clé `activation:`.
    const tordues = [
      "activation:victime@example.test",
      "login:victime@example.test",
      "",
      ":",
      "a@b.test",
    ];

    for (const valeur of tordues) {
      expect(loginRateLimitKey(valeur)).not.toBe(
        activationRateLimitKey(valeur),
      );
      const reset = passwordResetRateLimitKey(valeur);
      expect(reset.startsWith("reset:")).toBe(true);
      expect(reset.startsWith("login:")).toBe(false);
      expect(reset.startsWith("activation:")).toBe(false);
      expect(loginRateLimitKey(valeur).startsWith("activation:")).toBe(false);
      expect(activationRateLimitKey(valeur).startsWith("login:")).toBe(false);
    }
  });

  it("n'efface que la clé visée, pas les autres compteurs du même email", async () => {
    // `clearRateLimit` est appelé par la connexion RÉUSSIE
    // (src/lib/actions/auth/login.ts:64). S'il effaçait par email plutôt que
    // par clé, une connexion réussie remettrait à zéro le quota de renvoi
    // d'activation - 3 emails par 24 h deviendrait 3 par connexion, soit un
    // relais de spam authentifié.
    await clearRateLimit(loginRateLimitKey("victime@example.test"));

    expect(deleteMany).toHaveBeenCalledWith({
      where: { key: "login:victime@example.test" },
    });
    expect(deleteMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          key: "activation:victime@example.test",
        }),
      }),
    );
  });
});

describe("clearRateLimit", () => {
  it("efface les tentatives de la seule clé visée", async () => {
    // Purge après une connexion réussie : quatre erreurs de frappe suivies du
    // bon mot de passe ne doivent pas laisser une mine à retardement pour les
    // quinze minutes suivantes. Non tranché par S4 §11 - arbitré le 2026-08-09,
    // à répercuter au write-back.
    await clearRateLimit("login:a@b.test");

    expect(deleteMany).toHaveBeenCalledWith({
      where: { key: "login:a@b.test" },
    });
  });
});

describe("consumeRateLimit - verrou de la clé", () => {
  it("prend le verrou de la clé avant de lire le compteur", async () => {
    findMany.mockResolvedValue([]);
    await consumeRateLimit("activation:a@b.test", 3, 60_000, {
      now: MAINTENANT,
    });

    const [gabarit, cle] = executeRaw.mock.calls[0] as [
      TemplateStringsArray,
      string,
    ];
    expect(gabarit.join("?")).toContain("pg_advisory_xact_lock");
    expect(cle).toBe("activation:a@b.test");
    expect(executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      findMany.mock.invocationCallOrder[0]!,
    );
  });
});

describe("consumeRateLimit - sous le seuil", () => {
  it("autorise et enregistre la tentative", async () => {
    const verdict = await consumeRateLimit("activation:a@b.test", 3, 60_000, {
      now: MAINTENANT,
    });

    expect(verdict).toEqual({ allowed: true });
    expect(create).toHaveBeenCalledWith({
      data: { key: "activation:a@b.test", attemptedAt: MAINTENANT },
    });
  });

  it("ne compte que les tentatives DANS la fenêtre", async () => {
    await consumeRateLimit("activation:a@b.test", 3, 15 * 60_000, {
      now: MAINTENANT,
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          key: "activation:a@b.test",
          attemptedAt: { gte: new Date(MAINTENANT.getTime() - 15 * 60_000) },
        },
      }),
    );
  });

  it("autorise la tentative qui atteint tout juste le seuil", async () => {
    findMany.mockResolvedValue([ilYA(10), ilYA(5)]);

    const verdict = await consumeRateLimit(
      "activation:a@b.test",
      3,
      60 * 60_000,
      {
        now: MAINTENANT,
      },
    );

    expect(verdict).toEqual({ allowed: true });
    expect(create).toHaveBeenCalledOnce();
  });
});

describe("consumeRateLimit - au seuil", () => {
  it("refuse quand la fenêtre est pleine", async () => {
    findMany.mockResolvedValue([ilYA(30), ilYA(20), ilYA(10)]);

    const verdict = await consumeRateLimit(
      "activation:a@b.test",
      3,
      60 * 60_000,
      {
        now: MAINTENANT,
      },
    );

    expect(verdict).toEqual({ allowed: false, retryAfterMs: 30 * 60_000 });
  });

  it("n'enregistre RIEN sur un refus", async () => {
    // Sinon la fenêtre ne se vide jamais : chaque tentative refusée repousse
    // l'échéance, et le plafond devient un bannissement définitif.
    findMany.mockResolvedValue([ilYA(30), ilYA(20), ilYA(10)]);

    await consumeRateLimit("activation:a@b.test", 3, 60 * 60_000, {
      now: MAINTENANT,
    });

    expect(create).not.toHaveBeenCalled();
  });

  it("calcule le délai depuis la tentative la PLUS ANCIENNE de la fenêtre", async () => {
    // C'est elle qui sortira la première, donc elle qui libère un jeton. Partir
    // de la plus récente ferait attendre une fenêtre entière à quelqu'un dont
    // le quota se libère dans une minute.
    findMany.mockResolvedValue([ilYA(23 * 60), ilYA(60), ilYA(1)]);

    const verdict = await consumeRateLimit(
      "activation:a@b.test",
      3,
      24 * 60 * 60_000,
      { now: MAINTENANT },
    );

    expect(verdict).toEqual({ allowed: false, retryAfterMs: 60 * 60_000 });
  });
});

describe("consumeRateLimit - purge", () => {
  it("supprime les lignes de plus de 24 h à chaque lecture", async () => {
    // Purge opportuniste, pas de tâche planifiée (PLAN S4 §11.2). 24 h est la
    // plus large des trois fenêtres : purger sur la fenêtre de l'appelant
    // effacerait les lignes que les deux autres usages comptent encore.
    await consumeRateLimit("activation:a@b.test", 3, 15 * 60_000, {
      now: MAINTENANT,
    });

    expect(deleteMany).toHaveBeenCalledWith({
      where: {
        attemptedAt: {
          lt: new Date(MAINTENANT.getTime() - 24 * 60 * 60 * 1000),
        },
      },
    });
  });
});

describe("consumeRateLimit - la clé compte pour toute chaîne", () => {
  it("compte un email qui ne correspond à aucun compte", async () => {
    // La propriété anti-énumération de PLAN S4 §11.2. Le helper ne consulte
    // JAMAIS `users` : il ne sait pas, et ne doit pas savoir, si la clé
    // désigne un compte existant.
    const verdict = await consumeRateLimit(
      "activation:inconnu@example.test",
      3,
      60_000,
      { now: MAINTENANT },
    );

    expect(verdict).toEqual({ allowed: true });
    expect(create).toHaveBeenCalledWith({
      data: {
        key: "activation:inconnu@example.test",
        attemptedAt: MAINTENANT,
      },
    });
  });
});
