import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { TriColonne } from "@/components/ui/sortable-header";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ClientAdmin } from "@/lib/db/queries/users";
import { formatDateJour } from "@/lib/format";
import {
  CHEMIN_ADMIN_UTILISATEURS,
  cheminAdminClient,
  PARAM_SENS,
  PARAM_TRI,
} from "@/lib/routes";
import { cn } from "@/lib/utils";
import type { SensTriClients, TriClients } from "@/lib/validations/users";

import { LIBELLES_STATUT, VARIANTE_STATUT } from "./libelles-roles";

const SANS_TELEPHONE = "Non renseigné";

function libelleInterventions(nombre: number): string {
  return `${String(nombre)} ${nombre > 1 ? "interventions" : "intervention"}`;
}

/// Tableau du filtre « Clients » - `US-CLIENT-LISTER` (T-B1-06). Chaque ligne
/// ouvre la fiche CLIENT, pas la fiche du compte. Tri par nom ou par date
/// d'inscription, par l'URL, en gardant le filtre et la recherche.
export function ClientsTable({
  clients,
  tri,
  sens,
  filtres,
}: {
  clients: ClientAdmin[];
  tri: TriClients;
  sens: SensTriClients;
  /// Paramètres que le tri conserve : le rôle et la recherche.
  filtres: Record<string, string | undefined>;
}) {
  const colonneTriable = (libelle: string, cle: TriClients) => (
    <TriColonne
      libelle={libelle}
      cle={cle}
      triCourant={tri}
      sensCourant={sens}
      base={CHEMIN_ADMIN_UTILISATEURS}
      cleParametreTri={PARAM_TRI}
      cleParametreSens={PARAM_SENS}
      parametres={filtres}
    />
  );

  return (
    <Table>
      <caption className="sr-only">
        Clients, avec leur inscription et leur nombre d&apos;interventions
      </caption>
      <TableHeader>
        <TableRow>
          {colonneTriable("Nom", "nom")}
          {/* Email, téléphone et nombre d'interventions ne tiennent pas à
              375 px : sous `md`, ils passent sous le nom (patron, pièce
              « Tableau »). */}
          <TableHead className="hidden md:table-cell">Email</TableHead>
          <TableHead className="hidden md:table-cell">Téléphone</TableHead>
          {colonneTriable("Inscription", "inscription")}
          <TableHead className="hidden md:table-cell">Interventions</TableHead>
          <TableHead>Statut</TableHead>
        </TableRow>
      </TableHeader>

      <TableBody>
        {clients.map((client) => {
          const telephone = client.phone ?? SANS_TELEPHONE;
          return (
            <TableRow
              key={client.id}
              className={cn(
                client.statut !== "actif" && "text-muted-foreground",
              )}
            >
              <TableCell>
                <Link
                  href={cheminAdminClient(client.id)}
                  className="font-semibold hover:text-primary hover:underline"
                >
                  {client.firstname} {client.lastname}
                </Link>
                <div className="mt-1 text-sm text-muted-foreground md:hidden">
                  <p className="break-all">{client.email}</p>
                  <p>{telephone}</p>
                  <p>{libelleInterventions(client.nombreInterventions)}</p>
                </div>
              </TableCell>
              <TableCell className="hidden break-all md:table-cell">
                {client.email}
              </TableCell>
              <TableCell className="hidden whitespace-nowrap md:table-cell">
                {telephone}
              </TableCell>
              <TableCell>{formatDateJour(client.inscritLe)}</TableCell>
              <TableCell className="hidden tabular-nums md:table-cell">
                {client.nombreInterventions}
              </TableCell>
              <TableCell>
                {/* « Activation en attente » sur une ligne déborderait à
                    375 px : le badge peut passer à la ligne. */}
                <Badge
                  variant={VARIANTE_STATUT[client.statut]}
                  className="h-auto whitespace-normal"
                >
                  {LIBELLES_STATUT[client.statut]}
                </Badge>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
