import type { ReactNode } from "react";

import { CoquilleEspaceAdmin } from "@/components/layouts/admin-shell";

/// Segment de l'écran « Utilisateurs » - maquette **A2**. La coquille ici, la
/// garde dans chaque page et chaque action : le Partial Rendering ne rejoue pas
/// un layout partagé (CLAUDE.md §Authentication).
export default function AdminUtilisateursLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <CoquilleEspaceAdmin actif="utilisateurs">{children}</CoquilleEspaceAdmin>
  );
}
