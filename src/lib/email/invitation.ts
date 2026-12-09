import "server-only";

import { serverEnv } from "@/lib/env";

import { sendEmail } from "./transport";

/// Email d'invitation, `US-UTILISATEUR-AJOUTER` (ADR-017 §Périmètre,
/// « Invitation utilisateur »). Le lien porte le jeton EN CLAIR, son hash reste
/// en base ; il vaut 24 heures, comme l'activation dont il partage l'usage.
///
/// Il part aussi quand un renvoi d'activation vise un compte invité (plan
/// validé de T-B1-05, point 3) : ce n'est pas un dixième email.

const SUJET = "Votre compte HomeCycl'Home vous attend";

/// Route en français, comme `/activation` et `/reinitialiser-mot-de-passe`.
export function invitationUrl(token: string): string {
  const base = serverEnv().appUrl.replace(/\/+$/, "");
  return `${base}/invitation?token=${encodeURIComponent(token)}`;
}

/// Même échappement que les autres emails : le prénom est une saisie.
function echapper(valeur: string): string {
  return valeur
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function sendInvitationEmail(params: {
  to: string;
  firstname: string;
  token: string;
}): Promise<void> {
  const lien = invitationUrl(params.token);

  const text = [
    `Bonjour ${params.firstname},`,
    "",
    "Un compte HomeCycl'Home a été créé pour vous. Choisissez votre mot de",
    "passe pour l'activer, en ouvrant ce lien :",
    lien,
    "",
    "Ce lien est valable 24 heures. Passé ce délai, demandez-en un nouveau",
    "depuis la page de connexion.",
    "",
    "Si vous n'attendiez pas cette invitation, ignorez ce message.",
  ].join("\n");

  const html = [
    `<p>Bonjour ${echapper(params.firstname)},</p>`,
    `<p>Un compte HomeCycl'Home a été créé pour vous. Choisissez votre mot de passe pour l'activer :</p>`,
    `<p><a href="${lien}">Choisir mon mot de passe</a></p>`,
    `<p>Ce lien est valable 24 heures. Passé ce délai, demandez-en un nouveau depuis la page de connexion.</p>`,
    `<p>Si vous n'attendiez pas cette invitation, ignorez ce message.</p>`,
  ].join("\n");

  await sendEmail({ to: params.to, subject: SUJET, text, html });
}
