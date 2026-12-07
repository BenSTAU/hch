import type { ReactNode } from "react";

import { CoquilleEspaceAdmin } from "@/components/layouts/admin-shell";

/// Segment du catalogue des produits - écran **A4**. La coquille ici, la garde
/// dans chaque page et chaque action : le Partial Rendering ne rejoue pas un
/// layout partagé (CLAUDE.md §Authentication).
export default function AdminProduitsLayout({
  children,
}: {
  children: ReactNode;
}) {
  return <CoquilleEspaceAdmin actif="produits">{children}</CoquilleEspaceAdmin>;
}
