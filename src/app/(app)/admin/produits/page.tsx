import type { Metadata } from "next";
import { Plus } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { EtatVide } from "@/components/ui/empty-state";
import { MessageFlash } from "@/components/ui/flash-message";
import { Pagination } from "@/components/ui/pagination";
import { requireAdmin } from "@/lib/auth/permissions";
import {
  listCategoriesProduits,
  listProduitsAdmin,
  lireProduitAdmin,
  lireSyntheseProduits,
} from "@/lib/db/queries/produits";
import {
  CHEMIN_ADMIN_PRODUITS,
  CHEMIN_ADMIN_PRODUIT_NOUVEAU,
  PARAM_CATEGORIE,
  PARAM_PAGE,
  PARAM_RECHERCHE,
  PARAM_SENS,
  PARAM_TRI,
} from "@/lib/routes";
import { lireListeProduits } from "@/lib/validations/produits";

import { ProductsFilters } from "./_components/products-filters";
import { ProductsSummary } from "./_components/products-summary";
import { ProductsTable } from "./_components/products-table";

export const metadata: Metadata = {
  title: "Catalogue de produits - HomeCycl'Home",
};

/// Le message qui suit une action ayant redirigé. L'URL porte un identifiant,
/// le nom est relu en base : rien ne peut forger « Produit X ajouté ».
async function messageConfirmation(parametres: {
  ajoute?: string;
  modifie?: string;
  inchange?: string;
}): Promise<string> {
  if (parametres.inchange) return "Aucune modification";

  const ajout = parametres.ajoute !== undefined;
  const identifiant = Number(parametres.ajoute ?? parametres.modifie);
  if (!Number.isInteger(identifiant) || identifiant <= 0) return "";

  const produit = await lireProduitAdmin(identifiant);
  if (!produit) return "";

  return `Produit ${produit.label} ${ajout ? "ajouté" : "modifié"}`;
}

/// Catalogue des produits additionnels - `US-PRODUIT-LISTER`, écran **A4**.
/// `requireAdmin()` ici et dans chaque action : la page qui protège ne protège
/// pas l'action.
export default async function AdminProduitsPage({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string;
    tri?: string;
    sens?: string;
    categorie?: string;
    q?: string;
    ajoute?: string;
    modifie?: string;
    inchange?: string;
  }>;
}) {
  const [, parametres] = await Promise.all([requireAdmin(), searchParams]);
  const { tri, sens, page, categorie, recherche } =
    lireListeProduits(parametres);

  const [catalogue, synthese, categories, message] = await Promise.all([
    listProduitsAdmin({ page, tri, sens, categorie, recherche }),
    lireSyntheseProduits(),
    listCategoriesProduits(),
    messageConfirmation(parametres),
  ]);

  // Les filtres voyagent avec le tri et la pagination : changer de colonne ne
  // doit pas faire perdre la catégorie choisie.
  const filtres = {
    [PARAM_CATEGORIE]: categorie === null ? undefined : String(categorie),
    [PARAM_RECHERCHE]: recherche === "" ? undefined : recherche,
  };
  const filtre = categorie !== null || recherche !== "";

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-2">
          <h1 className="font-heading text-3xl font-bold">
            Catalogue de produits
          </h1>
          <p className="text-sm text-muted-foreground">
            Les produits additionnels vendus avec une intervention, dans le même
            panier.
          </p>
        </div>

        <Button asChild>
          <Link href={CHEMIN_ADMIN_PRODUIT_NOUVEAU}>
            <Plus aria-hidden="true" className="size-4" />
            Nouveau produit
          </Link>
        </Button>
      </div>

      <MessageFlash message={message} />

      <ProductsSummary synthese={synthese} />

      <ProductsFilters
        categories={categories}
        categorie={categorie}
        recherche={recherche}
        tri={tri}
        sens={sens}
      />

      {catalogue.total > 0 ? (
        <ProductsTable
          produits={catalogue.produits}
          tri={tri}
          sens={sens}
          filtres={filtres}
        />
      ) : filtre ? (
        <EtatVide
          titre="Aucun produit ne correspond"
          description="Aucun produit du catalogue ne répond à cette catégorie ou à cette recherche."
        >
          <Button asChild variant="outline">
            <Link href={CHEMIN_ADMIN_PRODUITS}>Effacer les filtres</Link>
          </Button>
        </EtatVide>
      ) : (
        <EtatVide
          titre="Aucun produit au catalogue"
          description="Tant que le catalogue est vide, aucun produit ne s'ajoute au panier d'une intervention."
        >
          <Button asChild>
            <Link href={CHEMIN_ADMIN_PRODUIT_NOUVEAU}>
              Ajouter un premier produit
            </Link>
          </Button>
        </EtatVide>
      )}

      <Pagination
        libelle="Pagination du catalogue de produits"
        page={catalogue.page}
        pages={catalogue.pages}
        base={CHEMIN_ADMIN_PRODUITS}
        cleParametrePage={PARAM_PAGE}
        parametres={{ [PARAM_TRI]: tri, [PARAM_SENS]: sens, ...filtres }}
      />
    </>
  );
}
