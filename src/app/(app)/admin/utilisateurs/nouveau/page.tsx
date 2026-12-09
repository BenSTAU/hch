import type { Metadata } from "next";

import { requireAdmin } from "@/lib/auth/permissions";

import { InviteUserForm } from "../_components/invite-user-form";

export const metadata: Metadata = {
  title: "Ajouter un utilisateur - HomeCycl'Home",
};

/// Invitation d'un utilisateur - `US-UTILISATEUR-AJOUTER`, écran **A2**.
export default async function NouvelUtilisateurPage() {
  await requireAdmin();

  return (
    <>
      <h1 className="font-heading text-3xl font-bold">
        Ajouter un utilisateur
      </h1>
      <InviteUserForm />
    </>
  );
}
