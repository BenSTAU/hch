import { beforeEach, describe, expect, it, vi } from "vitest";

const readSessionToken = vi.fn();
vi.mock("./session", () => ({ readSessionToken: () => readSessionToken() }));

// `redirect()` de Next fonctionne par throw. On reproduit ce contrat : un test
// qui se contenterait de vérifier l'appel laisserait passer un code qui
// continue son exécution après la redirection.
const redirect = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});
vi.mock("next/navigation", () => ({
  redirect: (url: string) => redirect(url),
}));

const findUserById = vi.fn();
vi.mock("@/lib/db/queries/auth", () => ({
  findUserById: (id: string) => findUserById(id),
}));

const { verifySession, getOptionalUser, getCurrentUser } =
  await import("./dal");

beforeEach(() => vi.clearAllMocks());

const COMPTE = {
  id: "user-1",
  email: "admin@homecyclhome.fr",
  firstname: "Admin",
  lastname: "Principal",
  roles: ["ROLE_ADMIN"],
  sessionsRevokedAt: null,
};

describe("verifySession", () => {
  it("redirige vers la connexion quand aucune session n'est présente", async () => {
    readSessionToken.mockResolvedValue(null);
    await expect(verifySession()).rejects.toThrow("NEXT_REDIRECT:/connexion");
    expect(redirect).toHaveBeenCalledWith("/connexion");
  });

  it("renvoie la charge utile quand la session est valide", async () => {
    readSessionToken.mockResolvedValue({
      sub: "user-1",
      roles: ["ROLE_ADMIN"],
    });
    findUserById.mockResolvedValue(COMPTE);
    await expect(verifySession()).resolves.toEqual({
      sub: "user-1",
      roles: ["ROLE_ADMIN"],
    });
    expect(redirect).not.toHaveBeenCalled();
  });
});

describe("getCurrentUser", () => {
  it("redirige quand la session est absente, sans interroger la base", async () => {
    readSessionToken.mockResolvedValue(null);
    await expect(getCurrentUser()).rejects.toThrow("NEXT_REDIRECT:/connexion");
    expect(findUserById).not.toHaveBeenCalled();
  });

  it("ne renvoie qu'un DTO, jamais l'entité complète", async () => {
    readSessionToken.mockResolvedValue({
      sub: "user-1",
      roles: ["ROLE_ADMIN"],
    });
    findUserById.mockResolvedValue({
      id: "user-1",
      email: "admin@homecyclhome.fr",
      firstname: "Admin",
      lastname: "Principal",
      roles: ["ROLE_ADMIN"],
      phone: "+33639980001",
      isActive: true,
      deletedAt: null,
      createdAt: new Date(),
    });

    const user = await getCurrentUser();

    // CLAUDE.md §Authentication : « MUST NOT renvoyer un objet User complet au
    // client : DTO ». Le téléphone et les horodatages n'ont rien à faire dans
    // ce qui traverse la frontière serveur/client.
    expect(user).toEqual({
      id: "user-1",
      email: "admin@homecyclhome.fr",
      firstname: "Admin",
      lastname: "Principal",
      roles: ["ROLE_ADMIN"],
    });
  });

  it("redirige quand la session désigne un utilisateur absent de la base", async () => {
    readSessionToken.mockResolvedValue({ sub: "fantome", roles: [] });
    findUserById.mockResolvedValue(null);
    await expect(getCurrentUser()).rejects.toThrow("NEXT_REDIRECT:/connexion");
  });
});

// `getOptionalUser` est la seule lecture de session montée sur une surface
// PUBLIQUE, et c'est ce qui alimente `AppHeader`. Trois propriétés y portent
// plus lourd que sur son homologue redirigeant : elle ne redirige jamais
// (Constitution §5.1 ouvre l'accueil à tous), elle applique la même révocation
// que `getCurrentUser`, et elle ferme le même DTO.
describe("getOptionalUser", () => {
  const EN_BASE = {
    id: "user-1",
    email: "camille@example.test",
    firstname: "Camille",
    lastname: "Durand",
    roles: ["ROLE_CLIENT"],
  };

  it("renvoie `null` sans session, sans rediriger ni interroger la base", async () => {
    readSessionToken.mockResolvedValue(null);

    await expect(getOptionalUser()).resolves.toBeNull();
    expect(redirect).not.toHaveBeenCalled();
    expect(findUserById).not.toHaveBeenCalled();
  });

  it("renvoie le DTO quand la session est utilisable", async () => {
    readSessionToken.mockResolvedValue({
      sub: "user-1",
      roles: ["ROLE_CLIENT"],
    });
    findUserById.mockResolvedValue(EN_BASE);

    await expect(getOptionalUser()).resolves.toEqual(EN_BASE);
    expect(redirect).not.toHaveBeenCalled();
  });

  it("renvoie `null`, sans rediriger, sur un compte révoqué", async () => {
    // `findUserById` filtre `isActive: true` et `deletedAt: null`
    // (src/lib/db/queries/auth.ts:255). Un compte désactivé par un
    // administrateur ou pseudonymisé au titre du droit à l'oubli remonte donc
    // `null` alors que le JWT reste valide jusqu'à 7 jours.
    //
    // Sur `getCurrentUser` cet état produit une redirection ; ici il DOIT
    // produire `null`, sinon l'accueil public renverrait vers `/connexion`
    // toute personne portant un cookie périmé : y compris celle qui vient de
    // se faire fermer son compte, qui ne pourrait plus consulter le catalogue
    // que la Constitution §5.1 ouvre à tous.
    readSessionToken.mockResolvedValue({
      sub: "user-desactive",
      roles: ["ROLE_CLIENT"],
    });
    findUserById.mockResolvedValue(null);

    await expect(getOptionalUser()).resolves.toBeNull();
    expect(redirect).not.toHaveBeenCalled();
    expect(findUserById).toHaveBeenCalledWith("user-desactive");
  });

  it("préfère les rôles de la base à ceux du jeton", async () => {
    // Même exigence de fraîcheur que `getCurrentUser`. Elle compte aussi ici :
    // rien n'interdit à une surface publique de conditionner un affichage au
    // rôle, et le faire sur les rôles du JETON hériterait d'un retard de 7
    // jours sur toute rétrogradation.
    readSessionToken.mockResolvedValue({
      sub: "user-1",
      roles: ["ROLE_ADMIN"],
    });
    findUserById.mockResolvedValue({ ...EN_BASE, roles: ["ROLE_CLIENT"] });

    await expect(getOptionalUser()).resolves.toMatchObject({
      roles: ["ROLE_CLIENT"],
    });
  });

  it("ferme la projection quoi qu'ajoute le `select` de la requête", async () => {
    // Propriété générale, et non la forme d'un jeu de champs donné : c'est la
    // valeur qui descend jusqu'à `AppHeader`, sur une page servie à des
    // visiteurs anonymes. Un passe-plat de l'entité Prisma y ferait fuir le
    // hash du mot de passe dans la charge utile du rendu.
    readSessionToken.mockResolvedValue({
      sub: "user-1",
      roles: ["ROLE_CLIENT"],
    });
    findUserById.mockResolvedValue({
      ...EN_BASE,
      passwordHash: "$2b$10$hash-qui-n-a-rien-a-faire-la",
      phone: "+33639980001",
      deletedAt: null,
      createdAt: new Date(),
    });

    const user = await getOptionalUser();

    expect(Object.keys(user ?? {}).sort()).toEqual([
      "email",
      "firstname",
      "id",
      "lastname",
      "roles",
    ]);
    expect(JSON.stringify(user)).not.toContain("$2b$10$");
  });

  it("ne mémoïse pas au-delà de la requête", async () => {
    // Même garde que pour les deux autres lectures : une mémoïsation au niveau
    // du module vivrait aussi longtemps que le processus Next et servirait la
    // session du premier visiteur à tous les suivants. Le risque est PLUS
    // grand ici : c'est la seule des trois montée sur une page publique, donc
    // la plus sollicitée par des visiteurs distincts.
    readSessionToken.mockResolvedValue({
      sub: "user-1",
      roles: ["ROLE_CLIENT"],
    });
    findUserById.mockResolvedValue(EN_BASE);
    await getOptionalUser();

    readSessionToken.mockResolvedValue(null);

    await expect(getOptionalUser()).resolves.toBeNull();
    expect(readSessionToken).toHaveBeenCalledTimes(2);
  });
});

describe("portée de `cache()` : la mémoïsation ne franchit pas la requête", () => {
  // Vérifier la déduplication passerait aussi avec une mémoïsation maison au
  // niveau du module : et celle-là serait une faille : le module vit aussi
  // longtemps que le processus Next, donc un `Map` module-level servirait la
  // session du premier utilisateur à tous les suivants. On vérifie donc
  // l'inverse de l'intuition : hors scope de requête React, AUCUNE mémoïsation.
  describe("verifySession : la mémoïsation ne franchit pas la requête", () => {
    it("relit le jeton à chaque appel hors scope de requête React", async () => {
      // Deux appels successifs = deux requêtes distinctes, du point de vue de
      // ce test. Si le compteur restait à 1, la valeur serait retenue quelque
      // part au-delà de la requête, et la session d'un utilisateur pourrait
      // être servie à un autre.
      // Depuis T-B1-04, `verifySession` lit le compte : il en faut un.
      findUserById.mockResolvedValue(COMPTE);
      readSessionToken.mockResolvedValue({
        sub: "user-1",
        roles: ["ROLE_TECH"],
      });
      await verifySession();

      readSessionToken.mockResolvedValue({
        sub: "user-2",
        roles: ["ROLE_ADMIN"],
      });
      const seconde = await verifySession();

      expect(readSessionToken).toHaveBeenCalledTimes(2);
      expect(seconde.sub).toBe("user-2");
    });

    it("ne retient pas une redirection passée", async () => {
      // Symétrique du précédent : une absence de session mémorisée
      // interdirait de se connecter sans redémarrer le serveur.
      readSessionToken.mockResolvedValue(null);
      await expect(verifySession()).rejects.toThrow("NEXT_REDIRECT:/connexion");

      findUserById.mockResolvedValue(COMPTE);
      readSessionToken.mockResolvedValue({ sub: "user-1", roles: [] });
      await expect(verifySession()).resolves.toEqual({
        sub: "user-1",
        roles: [],
      });
    });
  });

  describe("getCurrentUser : la mémoïsation ne franchit pas la requête", () => {
    const dbUser = (id: string, roles: string[]) => ({
      id,
      email: `${id}@homecyclhome.fr`,
      firstname: "Prénom",
      lastname: "Nom",
      roles,
    });

    it("réinterroge la base à chaque appel hors scope de requête React", async () => {
      readSessionToken.mockResolvedValue({
        sub: "user-1",
        roles: ["ROLE_ADMIN"],
      });
      findUserById.mockResolvedValue(dbUser("user-1", ["ROLE_ADMIN"]));
      await getCurrentUser();

      readSessionToken.mockResolvedValue({
        sub: "user-2",
        roles: ["ROLE_CLIENT"],
      });
      findUserById.mockResolvedValue(dbUser("user-2", ["ROLE_CLIENT"]));
      const seconde = await getCurrentUser();

      expect(findUserById).toHaveBeenCalledTimes(2);
      expect(seconde.id).toBe("user-2");
    });

    it("voit immédiatement une rétrogradation appliquée en base", async () => {
      // Conséquence directe de l'absence de cache trans-requête : révoquer un
      // rôle prend effet au rendu suivant, pas à l'expiration du jeton.
      readSessionToken.mockResolvedValue({
        sub: "user-1",
        roles: ["ROLE_ADMIN"],
      });

      findUserById.mockResolvedValue(dbUser("user-1", ["ROLE_ADMIN"]));
      expect((await getCurrentUser()).roles).toEqual(["ROLE_ADMIN"]);

      findUserById.mockResolvedValue(dbUser("user-1", ["ROLE_CLIENT"]));
      expect((await getCurrentUser()).roles).toEqual(["ROLE_CLIENT"]);
    });
  });
});

describe("révocation et fraîcheur des rôles", () => {
  // Un JWT de 7 jours porte une photographie des rôles, la base porte leur état
  // courant. `verifySession` lit le jeton, `getCurrentUser` lit la base : c'est
  // cet écart qui décide du délai avant qu'une décision d'administration
  // produise son effet.
  describe("verifySession - ce qu'elle ne vérifie pas", () => {
    it("lit le compte : un jeton révoqué ou un compte fermé redirige", async () => {
      // Remplace « n'interroge jamais la base » (T-B1-04, plan validé, point
      // 7) : sans lecture du compte, `verifySession` ne pourrait pas honorer
      // la révocation d'ADR-018 §8, et resterait une porte ouverte à un jeton
      // volé. Le contrôle sans base n'existe plus.
      readSessionToken.mockResolvedValue({
        sub: "user-1",
        roles: ["ROLE_TECH"],
        iat: 1_000,
      });
      findUserById.mockResolvedValue(null);

      await expect(verifySession()).rejects.toThrow("NEXT_REDIRECT:/connexion");
      expect(findUserById).toHaveBeenCalledWith("user-1");
    });

    it("renvoie les rôles du JETON, donc potentiellement périmés", async () => {
      // Scénario : un administrateur rétrograde un technicien. Le jeton du
      // technicien, lui, porte encore ROLE_TECH pendant 7 jours au maximum.
      // Toute garde d'autorisation bâtie sur `verifySession().roles` héritera
      // de ce délai.
      //
      // C'est pourquoi `src/lib/auth/permissions.ts` bâtit `requireAdmin` sur
      // `getCurrentUser` et non sur `verifySession` : la garde de rôle lit la
      // base, pas le jeton.
      readSessionToken.mockResolvedValue({
        sub: "user-1",
        roles: ["ROLE_ADMIN"],
      });
      findUserById.mockResolvedValue({ ...COMPTE, roles: ["ROLE_CLIENT"] });

      const session = await verifySession();

      expect(session.roles).toEqual(["ROLE_ADMIN"]);
    });
  });

  describe("getCurrentUser : révocation effective", () => {
    it("préfère les rôles de la base à ceux du jeton", async () => {
      // C'est la propriété qui rend la révocation possible. Un appelant qui
      // passe par `getCurrentUser` voit l'état courant ; un appelant qui se
      // contente de `verifySession` voit l'état d'il y a 7 jours.
      readSessionToken.mockResolvedValue({
        sub: "user-1",
        roles: ["ROLE_ADMIN"],
      });
      findUserById.mockResolvedValue({
        id: "user-1",
        email: "ancien-admin@homecyclhome.fr",
        firstname: "Ancien",
        lastname: "Admin",
        roles: ["ROLE_CLIENT"],
      });

      const user = await getCurrentUser();

      expect(user.roles).toEqual(["ROLE_CLIENT"]);
    });

    it("coupe la session d'un compte désactivé depuis l'émission du jeton", async () => {
      // `findUserById` filtre sur `isActive: true`
      // (src/lib/db/queries/auth.ts:32) : un compte désactivé remonte `null`,
      // donc redirection. Le soft-delete administrateur produit bien une
      // déconnexion, sans attendre l'expiration du jeton.
      readSessionToken.mockResolvedValue({
        sub: "user-1",
        roles: ["ROLE_ADMIN"],
      });
      findUserById.mockResolvedValue(null);

      await expect(getCurrentUser()).rejects.toThrow(
        "NEXT_REDIRECT:/connexion",
      );
    });

    it("coupe la session d'un compte pseudonymisé", async () => {
      // Même mécanique via le filtre `deletedAt: null`. Le droit à l'oubli
      // (Constitution §4.1) ne doit pas laisser une session ouverte derrière
      // lui.
      readSessionToken.mockResolvedValue({
        sub: "user-oublie",
        roles: ["ROLE_CLIENT"],
      });
      findUserById.mockResolvedValue(null);

      await expect(getCurrentUser()).rejects.toThrow(
        "NEXT_REDIRECT:/connexion",
      );
      expect(findUserById).toHaveBeenCalledWith("user-oublie");
    });

    it("ne recopie jamais un champ ajouté au `select` de la requête", async () => {
      // Le bloc `getCurrentUser` plus haut vérifie la forme du DTO sur un jeu
      // de champs donné. Celui-ci vérifie la propriété générale : quoi
      // qu'ajoute demain le `select` de `findUserById`, la projection reste
      // fermée.
      readSessionToken.mockResolvedValue({
        sub: "user-1",
        roles: ["ROLE_ADMIN"],
      });
      findUserById.mockResolvedValue({
        id: "user-1",
        email: "admin@homecyclhome.fr",
        firstname: "Admin",
        lastname: "Principal",
        roles: ["ROLE_ADMIN"],
        passwordHash: "$2b$10$hash-qui-n-a-rien-a-faire-la",
        resetToken: "jeton-secret",
        phone: "+33639980001",
      });

      const user = await getCurrentUser();

      expect(Object.keys(user).sort()).toEqual([
        "email",
        "firstname",
        "id",
        "lastname",
        "roles",
      ]);
      expect(JSON.stringify(user)).not.toContain("$2b$10$");
    });
  });
});

// ADR-018 §8 : une date de révocation sur le compte, contrôlée à la lecture du
// compte qui a déjà lieu à chaque requête.
describe("révocation par `sessions_revoked_at` (ADR-018 §8)", () => {
  /// Révocation à 10:00:00,500 : le jeton porte des secondes entières (`iat`,
  /// `jose`), la colonne des microsecondes.
  const REVOQUE_LE = new Date("2026-12-08T10:00:00.500Z");
  const SECONDE_DE_REVOCATION = Math.floor(REVOQUE_LE.getTime() / 1000);

  function sessionEmiseA(iat: number) {
    readSessionToken.mockResolvedValue({
      sub: "user-1",
      roles: ["ROLE_ADMIN"],
      iat,
    });
    findUserById.mockResolvedValue({
      ...COMPTE,
      sessionsRevokedAt: REVOQUE_LE,
    });
  }

  it("refuse un jeton émis avant la révocation", async () => {
    sessionEmiseA(SECONDE_DE_REVOCATION - 1);
    await expect(getOptionalUser()).resolves.toBeNull();
  });

  it("redirige vers la connexion un jeton révoqué, par toutes les portes", async () => {
    sessionEmiseA(SECONDE_DE_REVOCATION - 3600);
    await expect(getCurrentUser()).rejects.toThrow("NEXT_REDIRECT:/connexion");
    await expect(verifySession()).rejects.toThrow("NEXT_REDIRECT:/connexion");
  });

  it("accepte un jeton émis après la révocation", async () => {
    sessionEmiseA(SECONDE_DE_REVOCATION + 1);
    await expect(getOptionalUser()).resolves.toMatchObject({ id: "user-1" });
  });

  it("accepte un jeton émis dans la seconde même de la révocation", async () => {
    // Fenêtre assumée (plan validé de T-B1-04, point 7) : sans elle, une
    // connexion faite dans la seconde qui suit une réinitialisation serait
    // refusée aussitôt, son `iat` arrondi à la seconde précédant l'instant de
    // révocation. Le prix : un jeton émis dans la même seconde, avant elle,
    // survit. Moins d'une seconde.
    sessionEmiseA(SECONDE_DE_REVOCATION);
    await expect(getOptionalUser()).resolves.toMatchObject({ id: "user-1" });
  });

  it("n'a aucun effet tant que la colonne est nulle", async () => {
    readSessionToken.mockResolvedValue({
      sub: "user-1",
      roles: ["ROLE_ADMIN"],
      iat: 1,
    });
    findUserById.mockResolvedValue(COMPTE);
    await expect(getOptionalUser()).resolves.toMatchObject({ id: "user-1" });
  });

  it("ne laisse pas la date de révocation traverser vers le client", async () => {
    sessionEmiseA(SECONDE_DE_REVOCATION + 1);
    const user = await getOptionalUser();
    expect(user).not.toHaveProperty("sessionsRevokedAt");
  });
});
