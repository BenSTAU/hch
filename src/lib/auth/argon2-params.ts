/// Paramètres Argon2id d'ADR-018 §1, minimum de référence d'OWASP. Repli
/// prévu si le VPS manque de mémoire : 12 Mio et 3 itérations.
///
/// Sans `server-only`, à dessein : le seed les importe, et il tourne hors de
/// Next. Ce module ne porte aucun secret.
export const ARGON2_PARAMS = {
  /// En Kio : 19 Mio.
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;
