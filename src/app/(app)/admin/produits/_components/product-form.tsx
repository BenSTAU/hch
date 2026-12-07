"use client";

import { useAction } from "next-safe-action/hooks";
import Link from "next/link";
import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import {
  ChampSelection,
  ChampTexte,
  ChampZoneTexte,
} from "@/components/ui/form-field";
import { Label } from "@/components/ui/label";
import { ajouterProduitCatalogue } from "@/lib/actions/produits/ajouter-produit-catalogue";
import { modifierProduitAction } from "@/lib/actions/produits/modifier-produit";
import type { CategorieProduit, ProduitAdmin } from "@/lib/db/queries/produits";
import { CHEMIN_ADMIN_PRODUITS } from "@/lib/routes";

const ID_AIDE_STOCK = "stock-aide";

/// Formulaire de produit, **un seul pour l'ajout et la fiche**, comme celui des
/// forfaits. Une page et non le panneau latéral de la maquette A4 : le refus
/// de concurrence demande de recharger la fiche.
export function ProductForm({
  produit,
  categories,
}: {
  produit?: ProduitAdmin;
  categories: readonly CategorieProduit[];
}) {
  const alertRef = useRef<HTMLParagraphElement>(null);
  const ajout = useAction(ajouterProduitCatalogue);
  const modification = useAction(modifierProduitAction);

  const { result, isPending } = produit ? modification : ajout;

  const erreursChamp = (champ: string): string[] => {
    const erreurs = result.validationErrors as
      Record<string, { _errors?: string[] } | undefined> | undefined;
    return erreurs?.[champ]?._errors ?? [];
  };

  const messageErreur =
    result.data?.error ??
    result.serverError ??
    (result.validationErrors
      ? "Vérifiez les champs du formulaire."
      : undefined);

  useEffect(() => {
    if (messageErreur) alertRef.current?.focus();
  }, [messageErreur]);

  const options = [
    { valeur: "", libelle: "Aucune catégorie" },
    ...categories.map((categorie) => ({
      valeur: String(categorie.id),
      libelle: categorie.label,
    })),
  ];

  return (
    <form
      className="flex max-w-xl flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const champs = {
          label: String(data.get("label") ?? ""),
          description: String(data.get("description") ?? ""),
          price: String(data.get("price") ?? ""),
          stock: String(data.get("stock") ?? ""),
          categoryId: String(data.get("categoryId") ?? ""),
        };

        if (produit) {
          modification.execute({
            ...champs,
            isActive: data.get("isActive") === "on",
            id: produit.id,
            version: produit.version,
          });
          return;
        }

        ajout.execute(champs);
      }}
    >
      <p
        ref={alertRef}
        role="alert"
        tabIndex={-1}
        className="text-sm text-destructive"
      >
        {messageErreur}
      </p>

      <ChampTexte
        id="label"
        libelle="Nom du produit"
        name="label"
        defaultValue={produit?.label ?? ""}
        required
        erreurs={erreursChamp("label")}
      />

      <ChampZoneTexte
        id="description"
        libelle="Description"
        name="description"
        rows={3}
        defaultValue={produit?.description ?? ""}
        erreurs={erreursChamp("description")}
      />

      <ChampSelection
        id="categoryId"
        libelle="Catégorie"
        name="categoryId"
        options={options}
        defaultValue={
          produit?.categoryId === null || produit === undefined
            ? ""
            : String(produit.categoryId)
        }
        erreurs={erreursChamp("categoryId")}
      />

      <div className="flex gap-4">
        <ChampTexte
          id="price"
          libelle="Prix TTC (€)"
          name="price"
          inputMode="decimal"
          defaultValue={produit?.price ?? ""}
          required
          erreurs={erreursChamp("price")}
          className="flex-1"
        />

        <ChampTexte
          id="stock"
          libelle={produit ? "Stock" : "Stock initial"}
          name="stock"
          inputMode="numeric"
          defaultValue={produit ? String(produit.stock) : ""}
          required
          erreurs={erreursChamp("stock")}
          idsDescription={produit ? [ID_AIDE_STOCK] : []}
          className="flex-1"
        />
      </div>

      {produit ? (
        <>
          {/* Le stock saisi remplace celui de la base : la SPEC le veut compté,
              et une vente passée depuis l'ouverture fait refuser la fiche. */}
          <p id={ID_AIDE_STOCK} className="-mt-4 text-sm text-muted-foreground">
            Saisissez le stock que vous avez compté. Si une vente a lieu avant
            l&apos;enregistrement, la fiche sera à recharger.
          </p>

          {/* Absente de l'ajout : `US-PRODUIT-AJOUTER` pose `is_active` en
              défaut, un produit ne naît pas désactivé. */}
          <div className="flex items-center gap-3">
            <input
              id="isActive"
              name="isActive"
              type="checkbox"
              defaultChecked={produit.isActive}
              className="size-4 accent-primary"
            />
            <Label htmlFor="isActive">Proposé à la vente</Label>
          </div>

          <input type="hidden" name="version" value={produit.version} />
          <p className="text-sm text-muted-foreground">
            Les ventes passées gardent leur prix.
          </p>
        </>
      ) : null}

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={isPending}>
          {isPending
            ? "Enregistrement…"
            : produit
              ? "Enregistrer"
              : "Ajouter au catalogue"}
        </Button>
        <Button asChild variant="ghost">
          <Link href={CHEMIN_ADMIN_PRODUITS}>Annuler</Link>
        </Button>
      </div>
    </form>
  );
}
