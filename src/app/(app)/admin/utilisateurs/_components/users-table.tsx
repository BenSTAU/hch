import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { UtilisateurAdmin } from "@/lib/db/queries/users";
import { cheminAdminUtilisateur } from "@/lib/routes";
import { cn } from "@/lib/utils";

import { LIBELLES_STATUT, libelleRole } from "./libelles-roles";

const VARIANTE_STATUT = {
  actif: "secondary",
  desactive: "outline",
  en_attente: "outline",
} as const;

/// Tableau de l'écran « Utilisateurs » - `US-UTILISATEUR-LISTER`. Chaque ligne
/// ouvre la fiche du compte. Les comptes inactifs restent visibles et grisés,
/// leur statut écrit en toutes lettres (RGAA 3.1).
export function UsersTable({
  utilisateurs,
}: {
  utilisateurs: UtilisateurAdmin[];
}) {
  return (
    <Table>
      <caption className="sr-only">
        Comptes de l&apos;application, avec leurs rôles et leur statut
      </caption>
      <TableHeader>
        <TableRow>
          <TableHead>Nom</TableHead>
          {/* L'email ne tient pas à 375 px à côté des rôles : sous `md`, il
              passe sous le nom (patron, pièce « Tableau »). */}
          <TableHead className="hidden md:table-cell">Email</TableHead>
          <TableHead>Rôles</TableHead>
          <TableHead>Statut</TableHead>
        </TableRow>
      </TableHeader>

      <TableBody>
        {utilisateurs.map((compte) => (
          <TableRow
            key={compte.id}
            className={cn(compte.statut !== "actif" && "text-muted-foreground")}
          >
            <TableCell>
              <Link
                href={cheminAdminUtilisateur(compte.id)}
                className="font-semibold hover:text-primary hover:underline"
              >
                {compte.firstname} {compte.lastname}
              </Link>
              <p className="mt-1 text-sm break-all text-muted-foreground md:hidden">
                {compte.email}
              </p>
            </TableCell>
            <TableCell className="hidden break-all md:table-cell">
              {compte.email}
            </TableCell>
            <TableCell>
              <ul className="flex flex-wrap gap-1">
                {compte.roles.map((role) => (
                  <li key={role}>
                    <Badge variant="secondary">{libelleRole(role)}</Badge>
                  </li>
                ))}
              </ul>
            </TableCell>
            <TableCell>
              <Badge variant={VARIANTE_STATUT[compte.statut]}>
                {LIBELLES_STATUT[compte.statut]}
              </Badge>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
