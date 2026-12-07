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
import { TriColonne } from "@/components/ui/sortable-header";
import type { ProduitAdmin } from "@/lib/db/queries/produits";
import { formatPrixEuros } from "@/lib/format";
import {
  CHEMIN_ADMIN_PRODUITS,
  cheminAdminProduit,
  PARAM_SENS,
  PARAM_TRI,
} from "@/lib/routes";
import type { SensTriProduits, TriProduits } from "@/lib/validations/produits";
import { cn } from "@/lib/utils";

const COLONNES_TRIABLES: { cle: TriProduits; libelle: string }[] = [
  { cle: "label", libelle: "Nom" },
  { cle: "price", libelle: "Prix" },
  { cle: "stock", libelle: "Stock" },
];

/// Tableau du catalogue - `US-PRODUIT-LISTER`. Un tableau là où la maquette
/// A4 dessine des cartes, même écart que les forfaits : `aria-sort` n'a pas
/// d'équivalent sur une grille de cartes.
///
/// Les inactifs restent visibles et grisés, là où le tunnel les masque.
export function ProductsTable({
  produits,
  tri,
  sens,
  filtres,
}: {
  produits: ProduitAdmin[];
  tri: TriProduits;
  sens: SensTriProduits;
  /// Filtres à conserver dans les liens de tri.
  filtres: Record<string, string | undefined>;
}) {
  const entete = (cle: TriProduits) => {
    const colonne = COLONNES_TRIABLES.find((candidat) => candidat.cle === cle);
    return (
      <TriColonne
        libelle={colonne?.libelle ?? cle}
        cle={cle}
        triCourant={tri}
        sensCourant={sens}
        base={CHEMIN_ADMIN_PRODUITS}
        cleParametreTri={PARAM_TRI}
        cleParametreSens={PARAM_SENS}
        parametres={filtres}
      />
    );
  };

  return (
    <Table>
      <caption className="sr-only">
        Catalogue des produits, triable par nom, prix et stock
      </caption>
      <TableHeader>
        <TableRow>
          {entete("label")}
          {/* Cinq colonnes ne tiennent pas à 375 px (394 px de contenu pour
              335, mesuré par `admin-produits.spec.ts`) : sous `md`, la
              catégorie passe sous le nom. */}
          <TableHead className="hidden md:table-cell">Catégorie</TableHead>
          {entete("price")}
          {entete("stock")}
          <TableHead>Statut</TableHead>
        </TableRow>
      </TableHeader>

      <TableBody>
        {produits.map((produit) => (
          <TableRow
            key={produit.id}
            className={cn(!produit.isActive && "text-muted-foreground")}
          >
            <TableCell>
              <Link
                href={cheminAdminProduit(produit.id)}
                className="font-semibold hover:text-primary hover:underline"
              >
                {produit.label}
              </Link>
              <p className="mt-1 text-sm text-muted-foreground md:hidden">
                {produit.categorie ?? "Sans catégorie"}
              </p>
              {produit.description ? (
                <p className="mt-1 max-w-prose text-sm text-muted-foreground">
                  {produit.description}
                </p>
              ) : null}
            </TableCell>
            <TableCell className="hidden md:table-cell">
              {produit.categorie ?? (
                <span className="text-muted-foreground">Sans catégorie</span>
              )}
            </TableCell>
            {/* Colonnes courtes : elles reposent le refus de retour à la
                ligne que `TableCell` ne porte plus (patron, PR #59). */}
            <TableCell className="whitespace-nowrap">
              {formatPrixEuros(produit.price)}
            </TableCell>
            <TableCell className="whitespace-nowrap">{produit.stock}</TableCell>
            <TableCell>
              {/* Le statut en toutes lettres, pas seulement le gris
                  (RGAA 3.1). Un produit désactivé n'est plus vendu : la
                  rupture ne le concerne pas. */}
              {!produit.isActive ? (
                <Badge variant="outline">Désactivé</Badge>
              ) : produit.stock === 0 ? (
                <Badge variant="destructive">Rupture</Badge>
              ) : (
                <Badge variant="secondary">Actif</Badge>
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
