import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";

import { Badge } from "@/components/ui/badge";
import { requireAdmin } from "@/lib/auth/permissions";
import { lireUtilisateurAdmin } from "@/lib/db/queries/users";

import { LIBELLES_STATUT } from "../_components/libelles-roles";
import { UserActivity } from "../_components/user-activity";
import { UserForm } from "../_components/user-form";

export const metadata: Metadata = {
  title: "Fiche d'un compte - HomeCycl'Home",
};

/// Fiche d'un compte - `US-UTILISATEUR-MODIFIER` et `-SUPPRIMER`. La fiche
/// rendue porte le jeton de version que l'enregistrement devra présenter :
/// recharger, c'est en obtenir un neuf.
export default async function FicheUtilisateurPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [, { id }] = await Promise.all([requireAdmin(), params]);

  // Un identifiant qui n'est pas un UUID n'atteint pas la base : la colonne
  // est typée `uuid`, et Postgres lèverait au lieu de ne rien trouver.
  const identifiant = z.uuid().safeParse(id);
  if (!identifiant.success) notFound();

  const utilisateur = await lireUtilisateurAdmin(identifiant.data);
  if (!utilisateur) notFound();

  const nom = `${utilisateur.firstname} ${utilisateur.lastname}`;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-heading text-3xl font-bold">{nom}</h1>
        <Badge variant="outline">{LIBELLES_STATUT[utilisateur.statut]}</Badge>
      </div>

      <UserForm utilisateur={utilisateur} />

      {utilisateur.statut === "en_attente" ? (
        // Ni désactiver (déjà inactif) ni réactiver (ce serait ouvrir le
        // compte sans mot de passe) : plan validé, point 8.
        <p className="max-w-xl text-sm text-muted-foreground">
          Activation en attente : le compte s&apos;ouvrira quand son titulaire
          aura choisi son mot de passe depuis le lien reçu par email.
        </p>
      ) : (
        <UserActivity
          id={utilisateur.id}
          version={utilisateur.version}
          actif={utilisateur.statut === "actif"}
          nom={nom}
        />
      )}
    </>
  );
}
