"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";

import {
  PASSWORD_RULES_HINT,
  type SetPasswordField,
  type SetPasswordFormState,
  type SetPasswordLinkRefusal,
} from "@/lib/validations/auth";
import { BasculeMotDePasse } from "@/components/features/auth/bascule-mot-de-passe";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const ETAT_INITIAL: SetPasswordFormState = {};

const CHAMPS: readonly SetPasswordField[] = [
  "password",
  "passwordConfirmation",
];

function idErreur(champ: SetPasswordField): string {
  return `${champ}-error`;
}

/// `undefined` et non `""` quand il n'y a rien à décrire : un
/// `aria-describedby` vide est un IDREF invalide.
function decritPar(
  ...ids: Array<string | false | undefined>
): string | undefined {
  const retenus = ids.filter((id): id is string => typeof id === "string");
  return retenus.length > 0 ? retenus.join(" ") : undefined;
}

/// Formulaire partagé « Définir un mot de passe » : la réinitialisation
/// (T-V3-05) et l'invitation (T-B1-05) y aboutissent, chacune avec son action,
/// ses messages de lien et son recours. Monté ici à son second usage (règle
/// des deux usages). Sans maquette, il reprend la facture de `LoginForm`.
///
/// Le jeton voyage par un champ caché, seule voie qui survive à l'absence de
/// JavaScript.
export function SetPasswordForm({
  action,
  token,
  submitLabel,
  linkMessages,
  recours,
}: {
  action: (
    state: SetPasswordFormState,
    formData: FormData,
  ) => Promise<SetPasswordFormState>;
  token: string;
  submitLabel: string;
  /// Les trois refus du lien, dans les mots du parcours.
  linkMessages: Readonly<Record<SetPasswordLinkRefusal, string>>;
  /// Ce que la personne peut faire quand le lien ne sert plus.
  recours: { href: string; libelle: string };
}) {
  const [state, formAction, isPending] = useActionState(action, ETAT_INITIAL);
  const [visible, setVisible] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const passwordConfirmationRef = useRef<HTMLInputElement>(null);

  const erreurs = state.fieldErrors ?? {};

  // WCAG 3.3.3 (AA) : focus sur le PREMIER champ fautif, dans l'ordre du
  // formulaire. Dépendance sur `state`, neuf à chaque soumission.
  useEffect(() => {
    const champs: Record<SetPasswordField, HTMLInputElement | null> = {
      password: passwordRef.current,
      passwordConfirmation: passwordConfirmationRef.current,
    };
    const premier = CHAMPS.find((champ) => state.fieldErrors?.[champ]);
    if (premier) champs[premier]?.focus();
  }, [state]);

  // Le lien peut échoir entre l'ouverture de la page et la validation : il
  // n'y a alors plus rien à saisir, seulement le recours.
  if (state.outcome) {
    return (
      <div className="flex flex-col gap-4">
        <p role="alert" className="text-sm text-destructive">
          {linkMessages[state.outcome]}
        </p>
        <Link
          href={recours.href}
          className="text-sm font-medium text-primary underline underline-offset-4"
        >
          {recours.libelle}
        </Link>
      </div>
    );
  }

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />

      <p role="alert" className="text-sm text-destructive empty:hidden">
        {state.error ?? ""}
      </p>

      <div className="flex flex-col gap-2">
        <Label htmlFor="password">Mot de passe</Label>
        <div className="relative">
          <Input
            ref={passwordRef}
            id="password"
            name="password"
            type={visible ? "text" : "password"}
            // `new-password` : le gestionnaire propose un mot de passe fort au
            // lieu de remplir l'ancien (WCAG 1.3.5).
            autoComplete="new-password"
            className="pr-11"
            aria-invalid={erreurs.password ? true : undefined}
            aria-describedby={decritPar(
              "password-hint",
              erreurs.password && idErreur("password"),
            )}
            required
          />
          <BasculeMotDePasse
            visible={visible}
            onBascule={() => {
              setVisible((etat) => !etat);
            }}
            controle="password"
            className="rounded-xl"
          />
        </div>
        <p id="password-hint" className="text-sm text-muted-foreground">
          {PASSWORD_RULES_HINT}
        </p>
        <p
          id={idErreur("password")}
          className="text-sm text-destructive empty:hidden"
        >
          {erreurs.password ?? ""}
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="passwordConfirmation">Confirmer le mot de passe</Label>
        <Input
          ref={passwordConfirmationRef}
          id="passwordConfirmation"
          name="passwordConfirmation"
          type="password"
          autoComplete="new-password"
          aria-invalid={erreurs.passwordConfirmation ? true : undefined}
          aria-describedby={decritPar(
            erreurs.passwordConfirmation && idErreur("passwordConfirmation"),
          )}
          required
        />
        <p
          id={idErreur("passwordConfirmation")}
          className="text-sm text-destructive empty:hidden"
        >
          {erreurs.passwordConfirmation ?? ""}
        </p>
      </div>

      <Button type="submit" disabled={isPending}>
        {isPending ? "Enregistrement…" : submitLabel}
      </Button>
    </form>
  );
}
