import Link from "next/link";
import { Info } from "lucide-react";

import { AuthSidePanel } from "@/components/features/auth/auth-side-panel";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

import { ForgotPasswordForm } from "./forgot-password-form";

/// Écran **C6**, vue 3 « Mot de passe oublié ? ». Même coquille que la
/// connexion (`ConnexionView`) : carte du formulaire en premier dans le
/// document, panneau vert qui passe à gauche à partir de `lg`.
export function ForgotPasswordView() {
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
                Mot de passe oublié ?
              </h1>
            </CardHeader>

            <CardContent className="flex flex-col gap-6">
              {/* L'encart de la maquette porte `role="alert"` alors qu'il est
                  là dès l'affichage : ce n'est pas une alerte, c'est une
                  consigne. Porté en texte simple. */}
              <div className="flex gap-3 rounded-xl bg-secondary p-4 text-sm text-muted-foreground">
                <Info
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-primary"
                />
                <p>
                  Si un compte existe pour l&apos;adresse saisie, vous recevrez
                  un email contenant un lien pour réinitialiser votre mot de
                  passe.
                </p>
              </div>

              <ForgotPasswordForm />
            </CardContent>
          </Card>

          <p className="mt-6 text-center text-sm text-muted-foreground">
            <Link
              href="/connexion"
              className="font-medium text-primary underline underline-offset-4"
            >
              Retour à la connexion
            </Link>
          </p>
        </div>
      </main>

      <AuthSidePanel />
    </div>
  );
}
