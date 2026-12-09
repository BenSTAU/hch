import type { Metadata } from "next";
import { UserPlus } from "lucide-react";
import Link from "next/link";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { EtatVide } from "@/components/ui/empty-state";
import { MessageFlash } from "@/components/ui/flash-message";
import { Pagination } from "@/components/ui/pagination";
import { requireAdmin } from "@/lib/auth/permissions";
import {
  listClientsAdmin,
  listUtilisateursAdmin,
  lireUtilisateurAdmin,
} from "@/lib/db/queries/users";
import {
  CHEMIN_ADMIN_UTILISATEURS,
  CHEMIN_ADMIN_UTILISATEUR_NOUVEAU,
  PARAM_PAGE,
  PARAM_RECHERCHE,
  PARAM_ROLE,
  PARAM_SENS,
  PARAM_TRI,
} from "@/lib/routes";
import { lireListeUtilisateurs, lireTriClients } from "@/lib/validations/users";

import { ClientsTable } from "./_components/clients-table";
import { UsersFilters } from "./_components/users-filters";
import { UsersTable } from "./_components/users-table";

export const metadata: Metadata = {
  title: "Utilisateurs - HomeCycl'Home",
};

type Marqueurs = {
  invite?: string;
  modifie?: string;
  desactive?: string;
  reactive?: string;
  /// Retour de la fiche client (T-B1-06).
  client?: string;
  inchange?: string;
};

/// Le message qui suit une action ayant redirigé. L'URL porte un identifiant,
/// le nom et l'email sont relus en base : rien ne peut forger « Invitation
/// envoyée à X ». Un identifiant qui n'est pas un UUID n'atteint pas la base.
async function messageConfirmation(parametres: Marqueurs): Promise<string> {
  if (parametres.inchange) return "Aucune modification";

  const [cle, valeur] =
    Object.entries({
      invite: parametres.invite,
      modifie: parametres.modifie,
      desactive: parametres.desactive,
      reactive: parametres.reactive,
      client: parametres.client,
    }).find(([, candidat]) => candidat !== undefined) ?? [];
  const identifiant = z.uuid().safeParse(valeur);
  if (cle === undefined || !identifiant.success) return "";

  const compte = await lireUtilisateurAdmin(identifiant.data);
  if (!compte) return "";

  const nom = `${compte.firstname} ${compte.lastname}`;
  switch (cle) {
    case "invite":
      return `Invitation envoyée à ${compte.email}`;
    case "desactive":
      return `Compte de ${nom} désactivé`;
    case "reactive":
      return `Compte de ${nom} réactivé`;
    case "client":
      // `US-CLIENT-MODIFIER` §Cas nominal.
      return `Fiche de ${nom} modifiée`;
    default:
      return `Compte de ${nom} modifié`;
  }
}

/// Écran « Utilisateurs » - `US-UTILISATEUR-LISTER`, maquette **A2**. Un seul
/// écran pour les quatre US de gestion des comptes, filtrable par rôle
/// (décision du 2026-11-09). `requireAdmin()` ici et dans chaque action.
///
/// Le filtre « Clients » (`US-CLIENT-LISTER`, T-B1-06) a sa propre liste : ses
/// colonnes, son tri par nom ou par inscription, et ses lignes qui ouvrent la
/// fiche client.
export default async function AdminUtilisateursPage({
  searchParams,
}: {
  searchParams: Promise<
    Marqueurs & {
      page?: string;
      role?: string;
      q?: string;
      tri?: string;
      sens?: string;
    }
  >;
}) {
  const [, parametres] = await Promise.all([requireAdmin(), searchParams]);
  const { role, page, recherche } = lireListeUtilisateurs(parametres);
  const clients = role === "clients";
  const tri = lireTriClients(parametres);

  const [liste, message] = await Promise.all([
    clients
      ? listClientsAdmin({ page, recherche, ...tri })
      : listUtilisateursAdmin({ page, role, recherche }),
    messageConfirmation(parametres),
  ]);

  const filtres = {
    [PARAM_ROLE]: role === "tous" ? undefined : role,
    [PARAM_RECHERCHE]: recherche === "" ? undefined : recherche,
  };
  const filtre = role !== "tous" || recherche !== "";

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-2">
          <h1 className="font-heading text-3xl font-bold">Utilisateurs</h1>
          <p className="text-sm text-muted-foreground">
            Les comptes de l&apos;équipe et des clients, leurs rôles et leur
            accès.
          </p>
        </div>

        <Button asChild>
          <Link href={CHEMIN_ADMIN_UTILISATEUR_NOUVEAU}>
            <UserPlus aria-hidden="true" className="size-4" />
            Ajouter un utilisateur
          </Link>
        </Button>
      </div>

      <MessageFlash message={message} />

      <UsersFilters
        role={role}
        recherche={recherche}
        tri={clients ? tri : undefined}
      />

      {liste.total > 0 ? (
        "clients" in liste ? (
          <ClientsTable
            clients={liste.clients}
            tri={tri.tri}
            sens={tri.sens}
            filtres={filtres}
          />
        ) : (
          <UsersTable utilisateurs={liste.utilisateurs} />
        )
      ) : filtre ? (
        <EtatVide
          titre="Aucun compte ne correspond"
          description="Aucun compte ne répond à ce rôle ou à cette recherche."
        >
          <Button asChild variant="outline">
            <Link href={CHEMIN_ADMIN_UTILISATEURS}>Effacer les filtres</Link>
          </Button>
        </EtatVide>
      ) : (
        <EtatVide
          titre="Aucun compte"
          description="Invitez un premier membre de l'équipe pour qu'il choisisse son mot de passe."
        >
          <Button asChild>
            <Link href={CHEMIN_ADMIN_UTILISATEUR_NOUVEAU}>
              Ajouter un utilisateur
            </Link>
          </Button>
        </EtatVide>
      )}

      <Pagination
        libelle="Pagination des utilisateurs"
        page={liste.page}
        pages={liste.pages}
        base={CHEMIN_ADMIN_UTILISATEURS}
        cleParametrePage={PARAM_PAGE}
        parametres={
          clients
            ? { [PARAM_TRI]: tri.tri, [PARAM_SENS]: tri.sens, ...filtres }
            : filtres
        }
      />
    </>
  );
}
