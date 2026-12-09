import "server-only";

import { serverEnv } from "@/lib/env";

import { sendEmail } from "./transport";

/// Email de réinitialisation, `US-COMPTE-MOT-DE-PASSE-OUBLIE` (ADR-017
/// §Périmètre). Le lien porte le jeton EN CLAIR, son hash reste en base (SPEC
/// amendée le 2026-11-09). Il vaut une heure.

const SUJET = "Réinitialisez votre mot de passe HomeCycl'Home";

/// Route en français, comme `/activation` : la SPEC écrivait `/auth/reset`.
export function reinitialisationUrl(token: string): string {
  const base = serverEnv().appUrl.replace(/\/+$/, "");
  return `${base}/reinitialiser-mot-de-passe?token=${encodeURIComponent(token)}`;
}

/// Même échappement que l'email d'activation : le prénom vient d'un
/// formulaire public.
function echapper(valeur: string): string {
  return valeur
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function sendPasswordResetEmail(params: {
  to: string;
  firstname: string;
  token: string;
}): Promise<void> {
  const lien = reinitialisationUrl(params.token);

  const text = [
    `Bonjour ${params.firstname},`,
    "",
    "Pour choisir un nouveau mot de passe HomeCycl'Home, ouvrez ce lien :",
    lien,
    "",
    "Ce lien est valable 1 heure et ne sert qu'une fois. Passé ce délai,",
    "refaites une demande depuis la page de connexion.",
    "",
    "Si vous n'êtes pas à l'origine de cette demande, ignorez ce message :",
    "votre mot de passe actuel reste valable.",
  ].join("\n");

  const html = [
    `<p>Bonjour ${echapper(params.firstname)},</p>`,
    `<p>Pour choisir un nouveau mot de passe HomeCycl'Home :</p>`,
    `<p><a href="${lien}">Définir un nouveau mot de passe</a></p>`,
    `<p>Ce lien est valable 1 heure et ne sert qu'une fois. Passé ce délai, refaites une demande depuis la page de connexion.</p>`,
    `<p>Si vous n'êtes pas à l'origine de cette demande, ignorez ce message : votre mot de passe actuel reste valable.</p>`,
  ].join("\n");

  await sendEmail({ to: params.to, subject: SUJET, text, html });
}
