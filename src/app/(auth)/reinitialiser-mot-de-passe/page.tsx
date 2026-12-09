import type { Metadata } from "next";

import {
  hashVerificationToken,
  verificationTokenState,
} from "@/lib/auth/verification-token";
import { findPasswordResetToken } from "@/lib/db/queries/auth";
import { resetPasswordSchema } from "@/lib/validations/auth";

import { ResetPasswordView } from "./_components/reset-password-view";

export const metadata: Metadata = {
  title: "Définir un mot de passe - HomeCycl'Home",
};

/// Lit l'état du jeton à l'ouverture, en LECTURE SEULE : la SPEC décrit les
/// trois refus « When j'ouvre le lien », et les webmails préchargent les liens
/// qu'ils reçoivent. Seule la validation du formulaire consomme.
export default async function ReinitialiserMotDePassePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { token } = await searchParams;

  // Paramètre absent, répété ou malformé : aucune lecture en base.
  const forme = resetPasswordSchema.shape.token.safeParse(token);
  if (!forme.success) return <ResetPasswordView etat="invalid" />;

  const stored = await findPasswordResetToken(
    hashVerificationToken(forme.data),
  );
  if (!stored || stored.account === null) {
    return <ResetPasswordView etat="invalid" />;
  }

  return (
    <ResetPasswordView
      etat={verificationTokenState(stored, new Date())}
      token={forme.data}
    />
  );
}
