"use server";

import { headers } from "next/headers";

import { geocoderAdresse, type ResultatBan } from "@/lib/geo/ban";
import { trouverZoneCouvrante } from "@/lib/geo/postgis";
import {
  GEOCODAGE_LIMIT,
  GEOCODAGE_SANS_IP_KEY,
  GEOCODAGE_WINDOW_MS,
  consumeRateLimit,
  geocodageRateLimitKey,
} from "@/lib/rate-limit";
import { actionClient } from "@/lib/safe-action";
import { verifierAdresseSchema } from "@/lib/validations/adresses";

/// Vérification géographique d'une adresse - **ouverte au visiteur anonyme**.
///
/// Plafonnée par IP (T-B1-08, voie A de PLAN S4 §11.1 arbitrée le
/// 2026-12-10) : sans quota, n'importe qui s'en servirait de relais gratuit
/// vers la BAN, qui bloquerait l'IP du VPS et toute la géolocalisation avec.
///
/// `actionClient` et non `authActionClient` : `US-ADRESSE-SAISIR` s'exerce dans
/// le tunnel, où la réservation précède l'inscription (Constitution §3.2). Une
/// garde de session ici fermerait le tunnel au guest.
///
/// C'est le consommateur applicatif de `ST_Covers`, et le lieu où « les
/// `lon`/`lat` venus du client ne font jamais foi » devient exécutable.

/// Libellés de refus. Ils viennent de `US-ADRESSE-SAISIR` §Cas d'erreur, mot
/// pour mot, et distinguent deux situations que l'utilisateur répare
/// différemment : réessayer, ou corriger sa saisie.
const MESSAGE_INDISPONIBLE =
  "Service de géolocalisation temporairement indisponible. Réessayez.";
const MESSAGE_INTROUVABLE = "Adresse introuvable. Vérifiez les informations.";
const MESSAGE_HORS_ZONE = "Aucun service disponible à cette adresse.";
/// Libellé tranché au GO de T-B1-08 : l'US n'en prévoit pas.
const MESSAGE_TROP_DE_VERIFICATIONS =
  "Trop de vérifications d'adresse. Réessayez dans quelques minutes.";

function messageEchecBan(resultat: Extract<ResultatBan<never>, { ok: false }>) {
  switch (resultat.reason) {
    case "indisponible":
      return MESSAGE_INDISPONIBLE;
    case "introuvable":
      return MESSAGE_INTROUVABLE;
    default: {
      const exhaustive: never = resultat.reason;
      return String(exhaustive);
    }
  }
}

export const verifierAdresse = actionClient
  .inputSchema(verifierAdresseSchema)
  .action(async ({ parsedInput }) => {
    // AVANT l'appel sortant : c'est lui que le plafond protège. Une panne du
    // quota vaut refus, sous le message d'indisponibilité.
    const cle = geocodageRateLimitKey((await headers()).get("x-real-ip"));
    if (
      cle === GEOCODAGE_SANS_IP_KEY &&
      process.env.NODE_ENV === "production"
    ) {
      // En production, nginx pose toujours l'en-tête : son absence met tous
      // les visiteurs sous un seul plafond, à voir avant qu'il ne ferme
      // l'étape adresse.
      console.warn(
        "[geocodage] X-Real-IP absent ou inexploitable : plafond partagé",
      );
    }
    const quota = await consumeRateLimit(
      cle,
      GEOCODAGE_LIMIT,
      GEOCODAGE_WINDOW_MS,
    ).catch((error: unknown) => {
      console.error("[geocodage] quota illisible :", error);
      return null;
    });

    if (!quota?.allowed) {
      return {
        ok: false as const,
        message: quota ? MESSAGE_TROP_DE_VERIFICATIONS : MESSAGE_INDISPONIBLE,
        horsZone: false,
      };
    }

    // Le libellé est la SEULE donnée de la charge utile qui serve à décider.
    // `lon` et `lat` sont reçus, l'écran les a affichés, puis écartés : les
    // retenir permettrait de forger un point tombant dans une zone servie pour
    // une adresse qui n'y est pas.
    const geocodage = await geocoderAdresse(parsedInput.label);
    if (!geocodage.ok) {
      return {
        ok: false as const,
        message: messageEchecBan(geocodage),
        horsZone: false,
      };
    }

    const adresse = geocodage.data;
    const couverture = await trouverZoneCouvrante({
      lon: adresse.lon,
      lat: adresse.lat,
    });

    if (!couverture.ok) {
      // Pas de suggestion de repli, pas de « zone la plus proche » : hors zone
      // est un refus net (Constitution §2.2), et l'étape créneau reste bloquée.
      return { ok: false as const, message: MESSAGE_HORS_ZONE, horsZone: true };
    }

    return {
      ok: true as const,
      adresse,
      zoneId: couverture.zoneId,
      zoneName: couverture.zoneName,
    };
  });
