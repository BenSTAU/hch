import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";

import { Badge } from "@/components/ui/badge";
import { requireAdmin } from "@/lib/auth/permissions";
import { lireClientAdmin } from "@/lib/db/queries/users";
import { cheminAdminUtilisateur } from "@/lib/routes";

import { ClientForm } from "../../_components/client-form";
import { LIBELLES_STATUT } from "../../_components/libelles-roles";

export const metadata: Metadata = {
  title: "Fiche client - HomeCycl'Home",
};

/// Fiche client - `US-CLIENT-MODIFIER` (T-B1-06), ouverte depuis le filtre
/// « Clients ». Un compte qui ne porte pas `ROLE_CLIENT` n'en a pas : 404.
/// Les rôles et l'accès du compte restent sur sa fiche de compte, à un lien.
export default async function FicheClientPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [, { id }] = await Promise.all([requireAdmin(), params]);

  // Un identifiant qui n'est pas un UUID n'atteint pas la base.
  const identifiant = z.uuid().safeParse(id);
  if (!identifiant.success) notFound();

  const client = await lireClientAdmin(identifiant.data);
  if (!client) notFound();

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-heading text-3xl font-bold">
          {client.firstname} {client.lastname}
        </h1>
        <Badge variant="outline">{LIBELLES_STATUT[client.statut]}</Badge>
      </div>

      <ClientForm client={client} />

      <p className="text-sm">
        <Link
          href={cheminAdminUtilisateur(client.id)}
          className="font-medium text-primary underline underline-offset-2"
        >
          Rôles et accès du compte
        </Link>
      </p>
    </>
  );
}
