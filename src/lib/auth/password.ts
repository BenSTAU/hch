import "server-only";

import { argon2id, hash as argon2Hash, verify as argon2Verify } from "argon2";
import bcrypt from "bcrypt";

import { ARGON2_PARAMS } from "./argon2-params";

/// Hachage des mots de passe, ADR-018 : Argon2id pour tout hash neuf, bcrypt
/// vérifié tant que des hashs hérités existent. L'algorithme se lit au préfixe
/// du hash stocké, le format PHC portant déjà ses paramètres.

/// Hash de leurre, Argon2id aux paramètres courants, d'une valeur aléatoire
/// qui n'est le mot de passe de personne. Il n'est pas là pour être trouvé mais
/// pour être **calculé** : chaque refus coûte un hachage, sinon l'existence
/// d'un compte se lit au chronomètre (ADR-018 §6). À régénérer si
/// `ARGON2_PARAMS` change : `password.test.ts` le vérifie.
export const DECOY_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$DPTo9KclVjcJTuz2uPXKvw$uctITriW5F7thgWwesWYaoN3ztUKesmIwaWPxA5lcaY";

/// Au plus 4 hachages simultanés, ~76 Mo au pire (ADR-018 §5). Les suivants
/// attendent leur tour, dans l'ordre d'arrivée.
const MAX_CONCURRENT_HASHES = 4;

/// Bornes hautes des paramètres lus dans un hash stocké (ADR-018 §5, valeurs
/// tranchées au plan de T-B1-04) : un hash corrompu qui annonce 4 Gio ne doit
/// pas rendre chaque connexion coûteuse.
const ARGON2_MAX = { memoryCost: 65_536, timeCost: 10, parallelism: 4 };
const BCRYPT_COST_MIN = 4;
const BCRYPT_COST_MAX = 14;

const ARGON2ID_PHC =
  /^\$argon2id\$v=19\$m=(\d{1,10}),t=(\d{1,10}),p=(\d{1,10})\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/;
const BCRYPT_2B = /^\$2b\$(\d{2})\$[./A-Za-z0-9]{53}$/;

type StoredHash =
  | {
      algo: "argon2id";
      memoryCost: number;
      timeCost: number;
      parallelism: number;
    }
  | { algo: "bcrypt"; cost: number }
  | { algo: "unknown" };

function parseStoredHash(stored: string): StoredHash {
  const argon = ARGON2ID_PHC.exec(stored);
  if (argon) {
    return {
      algo: "argon2id",
      memoryCost: Number(argon[1]),
      timeCost: Number(argon[2]),
      parallelism: Number(argon[3]),
    };
  }
  const bc = BCRYPT_2B.exec(stored);
  if (bc) return { algo: "bcrypt", cost: Number(bc[1]) };
  return { algo: "unknown" };
}

function isWithinBounds(parsed: StoredHash): boolean {
  switch (parsed.algo) {
    case "argon2id":
      return (
        parsed.memoryCost >= 1 &&
        parsed.memoryCost <= ARGON2_MAX.memoryCost &&
        parsed.timeCost >= 1 &&
        parsed.timeCost <= ARGON2_MAX.timeCost &&
        parsed.parallelism >= 1 &&
        parsed.parallelism <= ARGON2_MAX.parallelism
      );
    case "bcrypt":
      return parsed.cost >= BCRYPT_COST_MIN && parsed.cost <= BCRYPT_COST_MAX;
    case "unknown":
      return false;
    default: {
      const exhaustive: never = parsed;
      return exhaustive;
    }
  }
}

let running = 0;
const waiting: Array<() => void> = [];

/// Le jeton se TRANSMET au suivant de la file plutôt que d'être rendu puis
/// repris : sans ça, un appel arrivé entre deux pourrait doubler la file.
async function withHashSlot<T>(work: () => Promise<T>): Promise<T> {
  if (running < MAX_CONCURRENT_HASHES) {
    running += 1;
  } else {
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

/// La normalisation NFC précède tout hachage Argon2id (ADR-018 §4) : les deux
/// compositions d'un « é » donnent le même hash.
export async function hashPassword(plain: string): Promise<string> {
  return withHashSlot(() =>
    argon2Hash(plain.normalize("NFC"), { type: argon2id, ...ARGON2_PARAMS }),
  );
}

async function verifyDecoy(plain: string): Promise<false> {
  await withHashSlot(() => argon2Verify(DECOY_HASH, plain.normalize("NFC")));
  return false;
}

/// Vérifie `plain` contre le hash stocké. Toute cause de refus (hash absent,
/// format inconnu, paramètres hors fourchette, mot de passe faux) coûte un
/// hachage aux paramètres courants et rend `false`, sans lever : l'appelant
/// n'a pas à distinguer « mauvais mot de passe » de « pas de mot de passe »,
/// distinction que l'anti-énumération interdit.
///
/// Une panne du calcul lui-même (module natif absent) rend aussi `false`, et
/// sur TOUS les chemins, leurre compris : sinon le refus d'un email inconnu
/// lèverait quand celui d'un compte existant ne lèverait pas, et l'écart de
/// réponse dirait l'existence du compte. La panne se journalise.
export async function verifyPassword(
  plain: string,
  stored: string | null | undefined,
): Promise<boolean> {
  try {
    if (!stored) return await verifyDecoy(plain);

    const parsed = parseStoredHash(stored);
    if (!isWithinBounds(parsed)) {
      // Un hash illisible ou démesuré en base est un incident d'exploitation.
      console.error(
        `[auth] hash de mot de passe refusé sans calcul : format ${parsed.algo} illisible ou hors fourchette`,
      );
      return await verifyDecoy(plain);
    }

    if (parsed.algo === "bcrypt") {
      // TELLE QUE SAISIE : un hash bcrypt date d'avant la normalisation, la
      // forme d'origine est la seule qui passe (ADR-018, Conséquences).
      return await withHashSlot(() => bcrypt.compare(plain, stored));
    }
    return await withHashSlot(() =>
      argon2Verify(stored, plain.normalize("NFC")),
    );
  } catch (error) {
    console.error("[auth] vérification de mot de passe impossible :", error);
    return false;
  }
}

/// Le hash doit-il être recalculé à la prochaine connexion réussie ? Oui pour
/// tout bcrypt, et pour un Argon2id dont un paramètre DIFFÈRE des courants :
/// « différent » et non « inférieur », seul critère qui fasse converger un
/// passage au repli (12 Mio, t=3), ni inférieur ni supérieur au réglage
/// courant (ADR-018 §3, lecture tranchée au plan de T-B1-04).
export function needsRehash(stored: string): boolean {
  const parsed = parseStoredHash(stored);
  switch (parsed.algo) {
    case "bcrypt":
      return true;
    case "argon2id":
      return (
        parsed.memoryCost !== ARGON2_PARAMS.memoryCost ||
        parsed.timeCost !== ARGON2_PARAMS.timeCost ||
        parsed.parallelism !== ARGON2_PARAMS.parallelism
      );
    case "unknown":
      return false;
    default: {
      const exhaustive: never = parsed;
      return exhaustive;
    }
  }
}
