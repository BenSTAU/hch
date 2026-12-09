"use client";

import { useActionState, useEffect, useRef } from "react";

import {
  requestPasswordResetFormAction,
  type ForgotPasswordFormState,
} from "@/lib/actions/auth/password-reset";
import { PASSWORD_RESET_ACKNOWLEDGED_MESSAGE } from "@/lib/validations/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const ETAT_INITIAL: ForgotPasswordFormState = {};

/// Formulaire de la vue 3 de C6, même facture que `LoginForm`.
export function ForgotPasswordForm() {
  const emailRef = useRef<HTMLInputElement>(null);
  const [state, formAction, isPending] = useActionState(
    requestPasswordResetFormAction,
    ETAT_INITIAL,
  );

  // WCAG 3.3.3 (AA) : le focus revient sur le champ après un refus. Dépendance
  // sur `state` : deux refus identiques doivent rejouer l'effet.
  useEffect(() => {
    if (state.error) emailRef.current?.focus();
  }, [state]);

  return (
    // `action={formAction}` : sans hydratation, le navigateur poste quand même,
    // au lieu d'un GET qui mettrait l'adresse en query string.
    <form action={formAction} className="flex flex-col gap-4">
      <p
        id="email-error"
        role="alert"
        className="text-sm text-destructive empty:hidden"
      >
        {state.error ?? ""}
      </p>

      <div className="flex flex-col gap-2">
        <Label htmlFor="email">Adresse email</Label>
        <Input
          ref={emailRef}
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          aria-invalid={state.error ? true : undefined}
          aria-describedby={state.error ? "email-error" : undefined}
          required
        />
      </div>

      <Button type="submit" disabled={isPending}>
        {isPending ? "Envoi…" : "Envoyer le lien"}
      </Button>

      {/* L'accusé est le même quoi qu'il advienne (Constitution §4.2) :
          `status` et non `alert`, ce n'est pas une erreur. */}
      <p
        role="status"
        className="rounded-xl bg-primary-fixed px-3 py-2 text-sm text-accent-foreground empty:hidden"
      >
        {state.sent
          ? `${PASSWORD_RESET_ACKNOWLEDGED_MESSAGE}. Le lien reste valable 1 heure.`
          : ""}
      </p>
    </form>
  );
}
