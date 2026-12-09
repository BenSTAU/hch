"use client";

import { useAction } from "next-safe-action/hooks";
import Link from "next/link";
import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { ChampTexte } from "@/components/ui/form-field";
import { inviterUtilisateurAction } from "@/lib/actions/users/inviter-utilisateur";
import { CHEMIN_ADMIN_UTILISATEURS } from "@/lib/routes";

import { RolesFieldset } from "./roles-fieldset";

/// Invitation - `US-UTILISATEUR-AJOUTER`. Une page et non le panneau latéral
/// de la maquette A2 : la page `nouveau` du patron (plan validé, point 11).
export function InviteUserForm() {
  const alertRef = useRef<HTMLParagraphElement>(null);
  const { execute, result, isPending } = useAction(inviterUtilisateurAction);

  const erreursChamp = (champ: string): string[] => {
    const erreurs = result.validationErrors as
      Record<string, { _errors?: string[] } | undefined> | undefined;
    return erreurs?.[champ]?._errors ?? [];
  };

  const messageErreur =
    result.data?.error ??
    result.serverError ??
    (result.validationErrors
      ? "Vérifiez les champs du formulaire."
      : undefined);

  useEffect(() => {
    if (messageErreur) alertRef.current?.focus();
  }, [messageErreur]);

  return (
    <form
      className="flex max-w-xl flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        execute({
          firstname: String(data.get("firstname") ?? ""),
          lastname: String(data.get("lastname") ?? ""),
          email: String(data.get("email") ?? ""),
          roles: data.getAll("roles").map(String),
        });
      }}
    >
      <p
        ref={alertRef}
        role="alert"
        tabIndex={-1}
        className="text-sm text-destructive"
      >
        {messageErreur}
      </p>

      <div className="flex flex-col gap-4 sm:flex-row">
        <ChampTexte
          id="firstname"
          libelle="Prénom"
          name="firstname"
          autoComplete="off"
          required
          erreurs={erreursChamp("firstname")}
          className="flex-1"
        />
        <ChampTexte
          id="lastname"
          libelle="Nom"
          name="lastname"
          autoComplete="off"
          required
          erreurs={erreursChamp("lastname")}
          className="flex-1"
        />
      </div>

      <ChampTexte
        id="email"
        libelle="Email"
        name="email"
        type="email"
        autoComplete="off"
        required
        erreurs={erreursChamp("email")}
      />

      <RolesFieldset valeurs={[]} erreurs={erreursChamp("roles")} />

      <p className="text-sm text-muted-foreground">
        Le compte reste inactif tant que la personne n&apos;a pas choisi son mot
        de passe depuis le lien de l&apos;email, valable 24 heures.
      </p>

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={isPending}>
          {isPending ? "Envoi…" : "Envoyer l'invitation"}
        </Button>
        <Button asChild variant="ghost">
          <Link href={CHEMIN_ADMIN_UTILISATEURS}>Annuler</Link>
        </Button>
      </div>
    </form>
  );
}
