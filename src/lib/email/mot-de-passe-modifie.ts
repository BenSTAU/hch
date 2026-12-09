import "server-only";

import { lireContactSociete } from "@/lib/db/queries/parametres";

import { sendEmail } from "./transport";

/// Notification « Votre mot de passe a été modifié »,
/// `US-COMPTE-MOT-DE-PASSE-OUBLIE` §Cas nominal (ADR-017 §Périmètre).
///
/// Le contact est celui que l'administrateur tient à jour (`company.email`,
/// `company.phone`), pas une réponse à cet email : elle partirait vers
/// l'adresse d'envoi (`transport.ts`), que personne ne surveille à ce titre.
/// Les deux valeurs sont facultatives, l'email dit ce qui existe.

const SUJET = "Votre mot de passe a été modifié";

function echapper(valeur: string): string {
  return valeur
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function consigne(contact: {
  telephone: string | null;
  email: string | null;
}): string {
  const coordonnees = [
    contact.email === null ? null : `par email à ${contact.email}`,
    contact.telephone === null ? null : `par téléphone au ${contact.telephone}`,
  ].filter((ligne): ligne is string => ligne !== null);

  const base =
    "Si ce n'est pas vous, contactez immédiatement l'administrateur de HomeCycl'Home";
  return coordonnees.length === 0
    ? `${base}.`
    : `${base}, ${coordonnees.join(" ou ")}.`;
}

export async function sendPasswordChangedEmail(params: {
  to: string;
  firstname: string;
}): Promise<void> {
  const contact = await lireContactSociete();
  const alerte = consigne(contact);

  const text = [
    `Bonjour ${params.firstname},`,
    "",
    "Le mot de passe de votre compte HomeCycl'Home vient d'être modifié, et",
    "toutes les sessions ouvertes ont été fermées.",
    "",
    alerte,
  ].join("\n");

  const html = [
    `<p>Bonjour ${echapper(params.firstname)},</p>`,
    `<p>Le mot de passe de votre compte HomeCycl'Home vient d'être modifié, et toutes les sessions ouvertes ont été fermées.</p>`,
    `<p><strong>${echapper(alerte)}</strong></p>`,
  ].join("\n");

  await sendEmail({ to: params.to, subject: SUJET, text, html });
}
