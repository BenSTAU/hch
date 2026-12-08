// @vitest-environment node
//
// Canal auxiliaire temporel de l'anti-énumération.
//
// `authenticate.test.ts` prouve que les quatre causes de refus produisent un
// objet IDENTIQUE. C'est nécessaire et insuffisant : l'anti-énumération de la
// Constitution §4.2 et de la SPEC §6.1 porte sur ce qu'un attaquant peut
// OBSERVER, et le temps de réponse en fait partie.
//
// ⚠️ Ce que ces tests gardent est le hachage de leurre (`DECOY_HASH` de
// `src/lib/auth/password.ts`, Argon2id aux paramètres courants), qui fait payer
// le même coût aux chemins sortant avant la vérification du mot de passe. Le
// retirer les rend rouges.
//
// Mesures entrelacées depuis T-B1-04, seuils inchangés : voir
// `src/test/interleaved-medians.ts`.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { interleavedMedians } from "@/test/interleaved-medians";

const findUserForLogin = vi.fn();
vi.mock("@/lib/db/queries/auth", () => ({
  findUserForLogin: (email: string) => findUserForLogin(email),
}));

const { authenticateWithPassword } = await import("./authenticate");
const { hashPassword } = await import("./password");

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

/// Un chemin de refus : pose son mock, puis tente la connexion.
function chemin(valeur: unknown, motDePasse = "mauvais-mot-de-passe") {
  return () => {
    findUserForLogin.mockResolvedValue(valeur);
    return authenticateWithPassword("cible@homecyclhome.fr", motDePasse);
  };
}

/// Référence : le chemin qui vérifie réellement le hash stocké. Tout chemin de
/// refus notablement plus rapide que celui-ci est distinguable au chronomètre.
const MOT_DE_PASSE_FAUX = chemin(user());

beforeEach(() => vi.clearAllMocks());

describe("authenticateWithPassword : indiscernabilité au chronomètre", () => {
  it("ne répond pas plus vite sur un email inconnu que sur un mot de passe faux", async () => {
    const [reference, emailInconnu] = await interleavedMedians([
      MOT_DE_PASSE_FAUX,
      chemin(null),
    ]);

    // Garde-fou : si le hachage lui-même est instantané, la mesure ne veut
    // rien dire et l'échec du test ne serait pas interprétable.
    expect(reference).toBeGreaterThan(5);
    // Seuil délibérément large : on ne cherche pas une égalité stricte, mais
    // un ordre de grandeur. Un `return REFUSED` avant le hachage produit un
    // rapport de l'ordre de 100x, mesurable à distance et sur un réseau bruité.
    expect(emailInconnu).toBeGreaterThan(reference! * 0.5);
  });

  it("ne répond pas plus vite sur un compte sans provider local", async () => {
    // Un compte OAuth pur EXISTE. Répondre instantanément revient à confirmer
    // à la fois l'existence du compte et le fait qu'il n'a pas de mot de
    // passe : soit exactement l'énumération que la Constitution §4.2 interdit.
    const [reference, sansProvider] = await interleavedMedians([
      MOT_DE_PASSE_FAUX,
      chemin(user({ authProviders: [] })),
    ]);

    expect(reference).toBeGreaterThan(5);
    expect(sansProvider).toBeGreaterThan(reference! * 0.5);
  });

  it("garde les quatre causes de refus dans le même ordre de grandeur", async () => {
    // Formulation DIRECTE de la propriété : les tests ci-dessus comparent
    // chaque cause à une référence, celui-ci compare les causes ENTRE ELLES.
    // C'est ce que voit un attaquant : il n'a pas de référence, il a quatre
    // séries de mesures et cherche laquelle décroche.
    const durees = await interleavedMedians([
      chemin(null),
      MOT_DE_PASSE_FAUX,
      chemin(user({ authProviders: [] }), "peu-importe"),
      chemin(user({ isActive: false }), "bon-mot-de-passe"),
    ]);

    const min = Math.min(...durees);
    const max = Math.max(...durees);

    // Garde-fou : sans hachage réellement exécuté, le rapport serait trivial.
    expect(min).toBeGreaterThan(5);
    // Seuil large : on cherche l'absence de décrochage. 3× reste
    // indétectable derrière la variance réseau ; 1 300× ne l'était pas.
    expect(max / min).toBeLessThan(3);
  });

  it("ne répond pas plus vite sur un compte désactivé", async () => {
    // `isActive` est vérifié APRÈS le mot de passe
    // (`src/lib/auth/authenticate.ts`), donc le hachage s'exécute quand même.
    // Ce test est là pour qu'un refactor qui remonterait ce garde se voie.
    const [reference, desactive] = await interleavedMedians([
      MOT_DE_PASSE_FAUX,
      chemin(user({ isActive: false }), "bon-mot-de-passe"),
    ]);

    expect(reference).toBeGreaterThan(5);
    expect(desactive).toBeGreaterThan(reference! * 0.5);
  });
});
