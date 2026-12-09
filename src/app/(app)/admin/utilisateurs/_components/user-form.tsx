"use client";

import { useAction } from "next-safe-action/hooks";
import Link from "next/link";
import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { ChampTexte } from "@/components/ui/form-field";
import { modifierUtilisateurAction } from "@/lib/actions/users/modifier-utilisateur";
import type { UtilisateurAdmin } from "@/lib/db/queries/users";
import { CHEMIN_ADMIN_UTILISATEURS } from "@/lib/routes";

import { RolesFieldset } from "./roles-fieldset";

const ID_AIDE_EMAIL = "email-aide";

/// Fiche d'un compte - `US-UTILISATEUR-MODIFIER` : rôles, prénom, nom,
/// téléphone. L'email s'affiche, il ne se modifie pas : le laisser à la main
/// de l'administrateur permettrait de rediriger un compte vers une autre
/// adresse sur simple appel (décision du 2026-11-09).
export function UserForm({ utilisateur }: { utilisateur: UtilisateurAdmin }) {
  const alertRef = useRef<HTMLParagraphElement>(null);
  const { execute, result, isPending } = useAction(modifierUtilisateurAction);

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
          id: utilisateur.id,
          version: utilisateur.version,
          firstname: String(data.get("firstname") ?? ""),
          lastname: String(data.get("lastname") ?? ""),
          phone: String(data.get("phone") ?? ""),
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

      <ChampTexte
        id="email"
        libelle="Email"
        name="email"
        type="email"
        defaultValue={utilisateur.email}
        readOnly
        erreurs={[]}
        idsDescription={[ID_AIDE_EMAIL]}
      />
      <p id={ID_AIDE_EMAIL} className="-mt-4 text-sm text-muted-foreground">
        Seul le titulaire du compte peut changer son email.
      </p>

      <div className="flex flex-col gap-4 sm:flex-row">
        <ChampTexte
          id="firstname"
          libelle="Prénom"
          name="firstname"
          autoComplete="off"
          defaultValue={utilisateur.firstname}
          required
          erreurs={erreursChamp("firstname")}
          className="flex-1"
        />
        <ChampTexte
          id="lastname"
          libelle="Nom"
          name="lastname"
          autoComplete="off"
          defaultValue={utilisateur.lastname}
          required
          erreurs={erreursChamp("lastname")}
          className="flex-1"
        />
      </div>

      <ChampTexte
        id="phone"
        libelle="Téléphone (facultatif)"
        name="phone"
        type="tel"
        autoComplete="off"
        defaultValue={utilisateur.phone ?? ""}
        erreurs={erreursChamp("phone")}
      />

      <RolesFieldset
        valeurs={utilisateur.roles}
        erreurs={erreursChamp("roles")}
      />

      <p className="text-sm text-muted-foreground">
        Un changement de rôle prend effet à la prochaine page que le compte
        ouvre.
      </p>

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={isPending}>
          {isPending ? "Enregistrement…" : "Enregistrer"}
        </Button>
        <Button asChild variant="ghost">
          <Link href={CHEMIN_ADMIN_UTILISATEURS}>Annuler</Link>
        </Button>
      </div>
    </form>
  );
}
