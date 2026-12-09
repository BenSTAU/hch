import Link from "next/link";

import { resetPasswordFormAction } from "@/lib/actions/auth/password-reset";
import {
  PASSWORD_RESET_LINK_MESSAGES,
  type PasswordResetLinkRefusal,
} from "@/lib/validations/auth";
import { AuthSidePanel } from "@/components/features/auth/auth-side-panel";
import { SetPasswordForm } from "@/components/features/auth/set-password-form";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

const RECOURS = {
  href: "/mot-de-passe-oublie",
  libelle: "Refaire une demande",
};

const LIEN = "font-medium text-primary underline underline-offset-4";

/// Écran partagé « Définir un mot de passe », variante de réinitialisation.
/// Aucune maquette ne le dessine : il reprend la coquille de la connexion
/// (`ConnexionView`), carte en premier, panneau vert à partir de `lg`.
///
/// L'état du lien est lu par la page SANS consommer le jeton, et l'action le
/// revérifie à la validation.
export function ResetPasswordView({
  etat,
  token,
}: {
  etat: "valid" | PasswordResetLinkRefusal;
  token?: string | undefined;
}) {
  const formulaire = etat === "valid" && token !== undefined;

  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <main className="flex flex-1 flex-col justify-center px-4 py-10 sm:px-8">
        <div className="mx-auto w-full max-w-lg">
          <p className="mb-8 font-heading text-2xl font-bold tracking-tight text-primary lg:hidden">
            HomeCycl&apos;Home
          </p>

          <Card className="[--card-spacing:--spacing(6)]">
            <CardHeader>
              <h1 className="font-heading text-2xl font-bold tracking-tight">
                Définir un mot de passe
              </h1>
              {formulaire ? (
                <p className="mt-1 text-sm text-muted-foreground">
                  Choisissez le nouveau mot de passe de votre compte. Vos
                  sessions ouvertes seront fermées.
                </p>
              ) : null}
            </CardHeader>

            <CardContent className="flex flex-col gap-6">
              {formulaire ? (
                <SetPasswordForm
                  action={resetPasswordFormAction}
                  token={token}
                  submitLabel="Enregistrer le mot de passe"
                  linkMessages={PASSWORD_RESET_LINK_MESSAGES}
                  recours={RECOURS}
                />
              ) : (
                <div className="flex flex-col gap-4">
                  <p
                    role="alert"
                    className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive"
                  >
                    {
                      PASSWORD_RESET_LINK_MESSAGES[
                        etat === "valid" ? "invalid" : etat
                      ]
                    }
                  </p>
                  <Link href={RECOURS.href} className={`text-sm ${LIEN}`}>
                    {RECOURS.libelle}
                  </Link>
                </div>
              )}
            </CardContent>
          </Card>

          <p className="mt-6 text-center text-sm text-muted-foreground">
            {etat === "already_used" ? (
              <Link href="/connexion" className={LIEN}>
                Se connecter
              </Link>
            ) : (
              <Link href="/connexion" className={LIEN}>
                Retour à la connexion
              </Link>
            )}
          </p>
        </div>
      </main>

      <AuthSidePanel />
    </div>
  );
}
