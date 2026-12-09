import Link from "next/link";

import { acceptInvitationFormAction } from "@/lib/actions/auth/invitation";
import {
  INVITATION_LINK_MESSAGES,
  type SetPasswordLinkRefusal,
} from "@/lib/validations/auth";
import { AuthSidePanel } from "@/components/features/auth/auth-side-panel";
import { SetPasswordForm } from "@/components/features/auth/set-password-form";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

const LIEN = "font-medium text-primary underline underline-offset-4";

/// Le renvoi d'activation, qui adresse à un compte invité une nouvelle
/// invitation (plan validé de T-B1-05, point 3).
const RECOURS = {
  href: "/activation?renvoi=1",
  libelle: "Recevoir un nouveau lien",
};

/// Écran partagé « Définir un mot de passe », variante d'invitation
/// (`US-UTILISATEUR-AJOUTER`, T-B1-05). Même coquille que la réinitialisation
/// (`ResetPasswordView`) ; l'état du lien est lu par la page SANS consommer le
/// jeton, et l'action le revérifie à la validation.
export function InvitationView({
  etat,
  token,
}: {
  etat: "valid" | SetPasswordLinkRefusal;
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
                  Un compte HomeCycl&apos;Home a été créé pour vous. Choisissez
                  son mot de passe : il sera activé dès l&apos;enregistrement.
                </p>
              ) : null}
            </CardHeader>

            <CardContent className="flex flex-col gap-6">
              {formulaire ? (
                <SetPasswordForm
                  action={acceptInvitationFormAction}
                  token={token}
                  submitLabel="Activer mon compte"
                  linkMessages={INVITATION_LINK_MESSAGES}
                  recours={RECOURS}
                />
              ) : (
                <div className="flex flex-col gap-4">
                  <p
                    role="alert"
                    className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive"
                  >
                    {
                      INVITATION_LINK_MESSAGES[
                        etat === "valid" ? "invalid" : etat
                      ]
                    }
                  </p>
                  {/* Un lien déjà utilisé a fait son office : le compte est
                      actif, il n'y a rien à redemander. */}
                  {etat === "already_used" ? null : (
                    <Link href={RECOURS.href} className={`text-sm ${LIEN}`}>
                      {RECOURS.libelle}
                    </Link>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          <p className="mt-6 text-center text-sm text-muted-foreground">
            <Link href="/connexion" className={LIEN}>
              {etat === "already_used"
                ? "Se connecter"
                : "Retour à la connexion"}
            </Link>
          </p>
        </div>
      </main>

      <AuthSidePanel />
    </div>
  );
}
