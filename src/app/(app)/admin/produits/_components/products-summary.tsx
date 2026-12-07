import { CircleCheck, Shapes, TriangleAlert } from "lucide-react";

import { Card, CardContent } from "@/components/ui/card";
import type { SyntheseProduits } from "@/lib/db/queries/produits";
import { cn } from "@/lib/utils";

/// Trois des quatre compteurs de la maquette A4, « trouvaille Stitch à
/// conserver ». Le quatrième, « Panier moyen », n'est pas porté : aucune US ne
/// le demande ni ne le définit.
export function ProductsSummary({ synthese }: { synthese: SyntheseProduits }) {
  const pluriel = (n: number) => (n > 1 ? "s" : "");
  const cartes = [
    {
      cle: "actifs",
      Icone: CircleCheck,
      libelle: "Produits actifs",
      valeur: synthese.actifs,
      detail: "proposés à la vente",
      accent: true,
    },
    {
      cle: "rupture",
      Icone: TriangleAlert,
      libelle: "En rupture",
      valeur: synthese.enRupture,
      detail: `produit${pluriel(synthese.enRupture)} actif${pluriel(synthese.enRupture)} à stock nul`,
      accent: false,
    },
    {
      cle: "categories",
      Icone: Shapes,
      libelle: "Catégories",
      valeur: synthese.categories,
      detail: "posées par le référentiel",
      accent: false,
    },
  ];

  return (
    <ul className="grid gap-4 sm:grid-cols-3">
      {cartes.map(({ cle, Icone, libelle, valeur, detail, accent }) => (
        <li key={cle}>
          <Card
            className={cn(
              "h-full",
              accent && "bg-primary text-primary-foreground",
            )}
          >
            <CardContent className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">{libelle}</span>
                <Icone aria-hidden="true" className="size-5 opacity-70" />
              </div>
              <span className="font-heading text-3xl font-bold">
                {String(valeur)}
              </span>
              <span
                className={cn(
                  "text-xs",
                  accent ? "opacity-80" : "text-muted-foreground",
                )}
              >
                {detail}
              </span>
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
  );
}
