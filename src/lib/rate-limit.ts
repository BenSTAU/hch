import "server-only";

import { isIP } from "node:net";

import type { Prisma } from "@prisma/client";

import { normalizeEmail } from "@/lib/auth/email";
import { db } from "@/lib/db/client";

/// Compteur anti-abus, PLAN S4 §11, table `rate_limits`. Deux régimes :
///
/// - **fenêtre glissante** pour les renvois d'activation et les demandes de
///   réinitialisation. Un plafond d'envois quotidien, où une tentative sortie
///   par le haut libère un jeton. `consumeRateLimit` sert ces deux usages.
/// - **blocage ferme** pour la connexion et la suppression de compte. Cinq
///   tentatives non effacées arment un verrou de 10 minutes, puis le compteur
///   repart de zéro. `consumeLockout` sert ces deux usages.
///
/// ⚠️ La table n'a **aucune clé étrangère**, et c'est le cœur de la décision :
/// un compteur porté par des colonnes de `users` n'existerait pas pour un email
/// inconnu, donc « trop de tentatives » ne s'afficherait que pour les comptes
/// existants - un oracle d'énumération. Ce module ne consulte jamais `users`,
/// il ne sait pas si la clé désigne un compte et ne doit pas le savoir.

export const ACTIVATION_RESEND_LIMIT = 3;
export const ACTIVATION_RESEND_WINDOW_MS = 24 * 60 * 60 * 1000;

/// `US-COMPTE-MOT-DE-PASSE-OUBLIE` : 3 demandes par 24 h et par email.
export const PASSWORD_RESET_LIMIT = 3;
export const PASSWORD_RESET_WINDOW_MS = 24 * 60 * 60 * 1000;

/// `US-COMPTE-CONNECTER` §Cas d'erreur, amendée le 2026-08-09 : « 5 tentatives
/// échouées » puis « **pendant 10 minutes fermes** puis compteur remis à zéro ».
/// Ce sont les ÉCHECS qui comptent : la tentative est réservée avant la
/// vérification, et le succès efface le compteur (`clearRateLimit`).
///
/// Le nom ne dit plus « fenêtre » : la durée ne glisse plus, elle expire. La
/// version glissante permettait de tenir le verrou indéfiniment sur le compte
/// d'un tiers à raison d'une requête toutes les 3 minutes (PLAN S4 §11.1,
/// encart du 2026-08-09).
export const LOGIN_FAILURE_LIMIT = 5;
export const LOGIN_LOCKOUT_MS = 10 * 60 * 1000;

/// La plus large des fenêtres. Purger sur la fenêtre de l'appelant effacerait
/// les lignes que les autres usages comptent encore.
const PURGE_MS = 24 * 60 * 60 * 1000;

/// Dépôt de photos : cinq mégaoctets par fichier, et rien ne ramasse les
/// orphelins d'un tunnel abandonné. Le quota des cinq photos ne mord qu'à la
/// validation ; celui-ci borne le DISQUE.
export const UPLOAD_LIMIT = 30;
export const UPLOAD_WINDOW_MS = 60 * 60 * 1000;

export function uploadRateLimitKey(userId: string): string {
  return `upload:${userId}`;
}

/// `US-COMPTE-SUPPRIMER`, T-B1-08 : même régime que la connexion. Sur
/// l'identifiant, que la session fournit et que le changement d'email ne
/// déplacera pas.
export function suppressionRateLimitKey(userId: string): string {
  return `suppression:${userId}`;
}

/// Les usages de compte - activation, réinitialisation, connexion, dépôt de
/// photos, suppression - sont keyés sur l'utilisateur ou son email (PLAN S4
/// §11.1). La seule surface publique sortante, le géocodage anonyme, l'est sur
/// l'IP (voie A de l'arbitrage du 2026-12-10, T-B1-08). Sans préfixe, un
/// échec de connexion consommerait le quota de renvoi d'activation du même
/// email.
export function activationRateLimitKey(email: string): string {
  return `activation:${email}`;
}

export function loginRateLimitKey(email: string): string {
  return `login:${email}`;
}

/// Forme canonique ici et pas seulement dans le schéma de l'appelant : chaque
/// variante de casse obtiendrait sinon ses trois demandes.
export function passwordResetRateLimitKey(email: string): string {
  return `reset:${normalizeEmail(email)}`;
}

/// `verifierAdresse` : seuil sans source, assumé et tracé (T-B1-08). Un
/// visiteur légitime en consomme une à trois par réservation.
export const GEOCODAGE_LIMIT = 30;
export const GEOCODAGE_WINDOW_MS = 10 * 60 * 1000;

/// Ramène une IPv6 à son /64 : un accès en reçoit en général un entier, et
/// les 64 bits bas changeraient à volonté.
function prefixeIpv6(ip: string): string {
  let adresse = ip.toLowerCase();
  const dernierSeparateur = adresse.lastIndexOf(":");
  const queue = adresse.slice(dernierSeparateur + 1);
  if (queue.includes(".")) {
    // Forme à queue IPv4 (`::1.2.3.4`) : deux groupes de 16 bits.
    const [a = 0, b = 0, c = 0, d = 0] = queue.split(".").map(Number);
    const haut = ((a << 8) | b).toString(16);
    const bas = ((c << 8) | d).toString(16);
    adresse = `${adresse.slice(0, dernierSeparateur + 1)}${haut}:${bas}`;
  }

  const [tete = "", reste] = adresse.split("::");
  const gauche = tete ? tete.split(":") : [];
  const droite = reste ? reste.split(":") : [];
  const groupes =
    reste === undefined
      ? gauche
      : [
          ...gauche,
          ...Array<string>(8 - gauche.length - droite.length).fill("0"),
          ...droite,
        ];

  const prefixe = groupes
    .slice(0, 4)
    .map((groupe) => parseInt(groupe, 16).toString(16))
    .join(":");
  return `${prefixe}::/64`;
}

/// Clé du géocodage anonyme. `ip` vient de `X-Real-IP`, que nginx écrase avec
/// `$remote_addr` ; jamais de `X-Forwarded-For`, dont le client écrit le
/// premier élément. Sans adresse exploitable (pas de nginx devant), une clé
/// partagée : plafonnée plutôt qu'ouverte.
export const GEOCODAGE_SANS_IP_KEY = "geocodage:sans-ip";

export function geocodageRateLimitKey(ip: string | null): string {
  const sansZone = (ip ?? "").trim().split("%")[0] ?? "";

  const ipv4Encapsulee = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(
    sansZone,
  )?.[1];
  if (ipv4Encapsulee && isIP(ipv4Encapsulee) === 4) {
    return `geocodage:${ipv4Encapsulee}`;
  }

  switch (isIP(sansZone)) {
    case 4:
      return `geocodage:${sansZone}`;
    case 6:
      return `geocodage:${prefixeIpv6(sansZone)}`;
    default:
      return GEOCODAGE_SANS_IP_KEY;
  }
}

export type RateLimitVerdict =
  { allowed: true } | { allowed: false; retryAfterMs: number };

/// Le client d'une transaction en cours.
type Client = Prisma.TransactionClient;

/// Purge opportuniste à la lecture, pas de tâche planifiée (PLAN S4 §11.2).
async function purgerLignesPerimees(now: Date): Promise<void> {
  await db.rateLimit.deleteMany({
    where: { attemptedAt: { lt: new Date(now.getTime() - PURGE_MS) } },
  });
}

/// Lecture d'une fenêtre glissante, **sans rien écrire** sur la clé.
///
/// Privée : depuis l'amendement du 2026-08-09, la connexion ne lit plus en
/// fenêtre glissante, et `consumeRateLimit` est le seul appelant qui reste. Un
/// lecteur exporté sans appelant serait une invitation à rouvrir le régime que
/// cet amendement ferme.
async function peekFenetreGlissante(
  client: Client,
  key: string,
  limit: number,
  windowMs: number,
  now: Date,
): Promise<RateLimitVerdict> {
  const dansLaFenetre = await client.rateLimit.findMany({
    where: { key, attemptedAt: { gte: new Date(now.getTime() - windowMs) } },
    orderBy: { attemptedAt: "asc" },
    take: limit,
    select: { attemptedAt: true },
  });

  if (dansLaFenetre.length >= limit) {
    // Le délai part de la tentative la PLUS ANCIENNE : c'est elle qui sortira de
    // la fenêtre la première, donc elle qui libère un jeton. Partir de la plus
    // récente ferait attendre une fenêtre entière à quelqu'un dont le quota se
    // libère dans une minute.
    const plusAncienne = dansLaFenetre[0]!.attemptedAt.getTime();
    return {
      allowed: false,
      retryAfterMs: plusAncienne + windowMs - now.getTime(),
    };
  }

  return { allowed: true };
}

/// Décompte une tentative en régime **ferme** (SPEC §298-300) : connexion et
/// suppression de compte. Réserve la tentative tant que le verrou n'est pas
/// armé, refuse sans rien écrire ensuite. Le succès de l'appelant efface le
/// compteur (`clearRateLimit`) : compter les tentatives revient alors à
/// compter les échecs.
///
/// **Réservée AVANT la vérification, sous le verrou de la clé** (T-B1-08).
/// Lire, vérifier le mot de passe puis inscrire l'échec laissait une rafale
/// simultanée lire toute entière un compteur sous le plafond.
///
/// ⚠️ Trois écarts avec la fenêtre glissante, tous nécessaires :
///
/// 1. aucune borne d'âge à la lecture, une ligne appartenant au cycle courant
///    tant que le verrou n'a pas expiré ;
/// 2. l'échéance est datée sur la **5e** tentative et non sur la première,
///    sinon insister la repousserait ;
/// 3. à l'expiration le compteur est **effacé** et pas seulement ignoré, sinon
///    la tentative suivante rearmerait le verrou toute seule.
///
/// Conséquence assumée : le compteur n'oublie pas au fil du temps. Un succès,
/// une réinitialisation de mot de passe ou la purge des 24 h l'effacent.
export async function consumeLockout(
  key: string,
  limit: number,
  lockoutMs: number,
  options: { now?: Date } = {},
): Promise<RateLimitVerdict> {
  const now = options.now ?? new Date();

  // Hors de la transaction, même motif que `consumeRateLimit`.
  await purgerLignesPerimees(now);

  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;

    const tentatives = await tx.rateLimit.findMany({
      where: { key },
      orderBy: { attemptedAt: "asc" },
      take: limit,
      select: { attemptedAt: true },
    });

    if (tentatives.length >= limit) {
      // La limit-ième plus ancienne : c'est la tentative qui a armé le verrou.
      const declencheur = tentatives[tentatives.length - 1]!.attemptedAt;
      const finDuBlocage = declencheur.getTime() + lockoutMs;

      if (now.getTime() < finDuBlocage) {
        // Rien n'est enregistré sur un refus : c'est la condition pour que le
        // verrou expire vraiment.
        return { allowed: false, retryAfterMs: finDuBlocage - now.getTime() };
      }

      // Remise à zéro, bornée aux lignes relues et non à la clé entière.
      await tx.rateLimit.deleteMany({
        where: { key, attemptedAt: { lte: declencheur } },
      });
    }

    await tx.rateLimit.create({ data: { key, attemptedAt: now } });
    return { allowed: true } as const;
  });
}

/// Efface le compteur d'une clé. Appelé après une connexion réussie : quatre
/// erreurs de frappe suivies du bon mot de passe ne doivent pas laisser quatre
/// tentatives armées pour la suite. Depuis T-B1-08, il efface aussi la
/// tentative réservée par `consumeLockout` pour ce succès même.
///
/// PLAN S4 §11 ne dit rien du sort du compteur après un succès. Le trou a été
/// **remonté avant écriture** et tranché par Benjamin le 2026-08-09, write-back
/// dû vers S4 §11.
///
/// Portée réelle : 1 à 5 tentatives. Au-delà, plus aucune tentative n'est
/// réservée, c'est le verrou qui gouverne.
export async function clearRateLimit(key: string): Promise<void> {
  await db.rateLimit.deleteMany({ where: { key } });
}

/// Décompte une tentative sur `key` en **fenêtre glissante**. Autorise et
/// enregistre tant que la fenêtre n'est pas pleine, refuse sans rien écrire
/// ensuite.
///
/// Rien n'est enregistré sur un refus, volontairement : sinon chaque tentative
/// refusée repousse l'échéance et le plafond devient un bannissement définitif.
///
/// Entrée des usages en fenêtre glissante : renvoi d'activation, dépôt de
/// photos, demande de réinitialisation. La connexion et la suppression de
/// compte suivent le régime ferme, `consumeLockout`.
///
/// **Sous verrou de transaction, par clé** (T-B1-04). Une transaction seule ne
/// suffit pas : en READ COMMITTED, deux appels qui comptent puis inscrivent
/// lisent tous deux un compteur sous le plafond, et inscrivent tous deux.
/// Mesuré contre PostgreSQL : vingt appels simultanés passaient tous un
/// plafond de 3 (`rate-limit.db.test.ts`). Le verrou consultatif sérialise les
/// seuls appels de la MÊME clé, et se libère au commit.
export async function consumeRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  options: { now?: Date } = {},
): Promise<RateLimitVerdict> {
  const now = options.now ?? new Date();

  // Purge HORS de la transaction : elle supprime des lignes de toutes les
  // clés, et ses verrous de ligne, tenus jusqu'au commit, feraient attendre
  // des appels sur d'autres clés que celle du verrou consultatif.
  await purgerLignesPerimees(now);

  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;

    const verdict = await peekFenetreGlissante(tx, key, limit, windowMs, now);
    if (!verdict.allowed) return verdict;

    await tx.rateLimit.create({ data: { key, attemptedAt: now } });
    return { allowed: true } as const;
  });
}
