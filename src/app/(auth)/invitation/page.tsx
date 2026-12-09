import type { Metadata } from "next";

import {
  hashVerificationToken,
  verificationTokenState,
} from "@/lib/auth/verification-token";
import { findInvitationToken } from "@/lib/db/queries/auth";
import { resetPasswordSchema } from "@/lib/validations/auth";

import { InvitationView } from "./_components/invitation-view";

export const metadata: Metadata = {
  title: "Définir un mot de passe - HomeCycl'Home",
};

/// Ouvre une invitation - `US-UTILISATEUR-AJOUTER` (T-B1-05). Lit l'état du
/// jeton en LECTURE SEULE : les webmails préchargent les liens qu'ils
/// reçoivent, seule la validation du formulaire consomme.
export default async function InvitationPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { token } = await searchParams;

  // Paramètre absent, répété ou malformé : aucune lecture en base.
  const forme = resetPasswordSchema.shape.token.safeParse(token);
  if (!forme.success) return <InvitationView etat="invalid" />;

  const stored = await findInvitationToken(hashVerificationToken(forme.data));
  if (!stored) return <InvitationView etat="invalid" />;

  // Même ordre que l'action : un lien consommé dit « connectez-vous », même
  // si le compte n'est plus un invité depuis.
  const etat = verificationTokenState(stored, new Date());
  if (etat === "already_used") return <InvitationView etat={etat} />;
  if (stored.account === null) return <InvitationView etat="invalid" />;

  return <InvitationView etat={etat} token={forme.data} />;
}
