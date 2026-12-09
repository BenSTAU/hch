"use client";

import { useAction } from "next-safe-action/hooks";
import Link from "next/link";
import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { ChampTexte } from "@/components/ui/form-field";
import { modifierClientAction } from "@/lib/actions/users/modifier-client";
import type { UtilisateurAdmin } from "@/lib/db/queries/users";
import { CHEMIN_ADMIN_UTILISATEURS, PARAM_ROLE } from "@/lib/routes";

const ID_AIDE_EMAIL = "email-aide";

/// Fiche client - `US-CLIENT-MODIFIER` (T-B1-06) : prénom, nom, téléphone.
/// Ni email ni rôles : l'email est l'identifiant de connexion, que seul le
/// client change (décision du 2026-11-09) ; les rôles se gèrent sur la fiche
/// du compte.
export function ClientForm({ client }: { client: UtilisateurAdmin }) {
  const alertRef = useRef<HTMLParagraphElement>(null);
  const { execute, result, isPending } = useAction(modifierClientAction);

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
          id: client.id,
          version: client.version,
          firstname: String(data.get("firstname") ?? ""),
          lastname: String(data.get("lastname") ?? ""),
          phone: String(data.get("phone") ?? ""),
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
        defaultValue={client.email}
        readOnly
        erreurs={[]}
        idsDescription={[ID_AIDE_EMAIL]}
      />
      <p id={ID_AIDE_EMAIL} className="-mt-4 text-sm text-muted-foreground">
        Seul le client peut changer son email.
      </p>

      <div className="flex flex-col gap-4 sm:flex-row">
        <ChampTexte
          id="firstname"
          libelle="Prénom"
          name="firstname"
          autoComplete="off"
          defaultValue={client.firstname}
          required
          erreurs={erreursChamp("firstname")}
          className="flex-1"
        />
        <ChampTexte
          id="lastname"
          libelle="Nom"
          name="lastname"
          autoComplete="off"
          defaultValue={client.lastname}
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
        defaultValue={client.phone ?? ""}
        erreurs={erreursChamp("phone")}
      />

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={isPending}>
          {isPending ? "Enregistrement…" : "Enregistrer"}
        </Button>
        <Button asChild variant="ghost">
          <Link href={`${CHEMIN_ADMIN_UTILISATEURS}?${PARAM_ROLE}=clients`}>
            Annuler
          </Link>
        </Button>
      </div>
    </form>
  );
}
