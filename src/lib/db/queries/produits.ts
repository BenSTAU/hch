import "server-only";

import { Prisma } from "@prisma/client";
import { cache } from "react";

import { champsModifies, detailsAudit, diffChamps } from "@/lib/audit/diff";
import { writeAuditLog } from "@/lib/audit/log";
import { db } from "@/lib/db/client";
import { empreinteFiche } from "@/lib/db/empreinte";
import {
  PRISMA_FOREIGN_KEY_VIOLATION,
  PRISMA_UNIQUE_VIOLATION,
  isPrismaError,
} from "@/lib/db/prisma-error";
import type { SensTriProduits, TriProduits } from "@/lib/validations/produits";

/// Produits additionnels - helpers métier, pas Server Actions.
///
/// Aucun `revalidatePath`, aucun `redirect` : ils jettent hors contexte Next et
/// rendraient ces fonctions intestables en isolation.
///
/// Constitution §2.6 : service et vente forment un acte commercial unique. Il
/// n'y a donc pas de « commande produits » séparée - les lignes vivent sur
/// l'intervention, dans le même panier et sur la même facture.

/// Statut qui autorise la composition du panier après réservation.
///
/// Tranché en B7 Session 4 (Q2a) : ajout et retrait client sont bloqués **dès**
/// `IN_PROGRESS`. Le technicien qui vend sur place pendant l'exécution relève
/// d'une US v2 dédiée, pas d'un élargissement de celle-ci.
const STATUT_MODIFIABLE = "PLANNED";

/// Vue publique du catalogue.
export type ProduitVendable = {
  id: number;
  label: string;
  description: string | null;
  /// Chaîne à deux décimales, jamais un `number` : un DECIMAL(10,2) qui passe
  /// par un flottant binaire perd ses centimes. C'est cette chaîne qui sera
  /// figée en `unit_price_snapshot` à la vente (Constitution §4.1).
  price: string;
  /// Rendu au client pour que l'écran grise les ruptures et plafonne les
  /// quantités. Ce n'est **pas** une réservation : composer un panier ne retient
  /// rien, et le stock peut partir avant la validation.
  stock: number;
};

/// `cache()` de React : le tunnel et la vue de détail d'intervention lisent ce
/// catalogue dans le même rendu. Sans lui, deux requêtes identiques par visite,
/// sur une base jointe par tunnel SSH.
export const listProduitsVendables = cache(
  async (): Promise<ProduitVendable[]> => {
    const produits = await db.product.findMany({
      // La vue publique MASQUE l'inactif, là où la vue admin le grise
      // (`US-PRODUIT-LISTER`). Même partage que le catalogue des forfaits : le
      // filtre appartient à la requête, pas à la vue.
      where: { isActive: true },
      select: {
        id: true,
        label: true,
        description: true,
        price: true,
        stock: true,
      },
      // Alphabétique, et non par prix comme les forfaits : on ne compare pas
      // trois produits d'un catalogue qui grandira, on y cherche un article.
      // `id` départage deux libellés identiques et rend l'ordre stable d'un
      // seed rejoué à l'autre.
      orderBy: [{ label: "asc" }, { id: "asc" }],
    });

    return produits.map((produit) => ({
      ...produit,
      price: produit.price.toFixed(2),
    }));
  },
);

/// Une ligne de panier telle qu'elle voyage depuis l'écran : un produit, une
/// quantité. **Jamais un prix** - il est lu en base au moment de la vente.
export type LignePanier = {
  productId: number;
  quantity: number;
};

/// Échecs de vente, tous rattrapables par le client sans support.
export type EchecStock =
  | { reason: "produit_indisponible"; label: string }
  | { reason: "stock_insuffisant"; label: string; disponible: number };

type ProduitVerrouille = {
  id: number;
  label: string;
  price: Prisma.Decimal;
  stock: number;
  isActive: boolean;
};

/// Verrou pessimiste sur les produits d'un panier (PLAN S2 §5.4).
///
/// `SELECT … FOR UPDATE` sérialise les ventes concurrentes sur ces `product_id`
/// jusqu'au commit. Le `ORDER BY "id"` n'est pas cosmétique : deux paniers qui
/// se croisent sur les mêmes produits verrouillent dans le **même ordre**, et
/// ne peuvent donc pas s'interbloquer en se tenant chacun la ligne que l'autre
/// attend.
///
/// Le second filet est en base - `products_stock_non_negative`, migration 013.
/// Le verrou rend l'erreur intelligible, la contrainte rend l'état impossible.
async function verrouillerProduits(
  tx: Prisma.TransactionClient,
  identifiants: readonly number[],
): Promise<Map<number, ProduitVerrouille>> {
  const verrouilles = await tx.$queryRaw<ProduitVerrouille[]>`
    SELECT "id", "label", "price", "stock", "is_active" AS "isActive"
    FROM "products"
    WHERE "id" IN (${Prisma.join([...identifiants])})
    ORDER BY "id"
    FOR UPDATE
  `;

  return new Map(verrouilles.map((produit) => [produit.id, produit]));
}

/// Vend un panier : contrôle, décrément et écriture des lignes figées.
///
/// Appelée **dans** la transaction de l'appelant, jamais à côté. À T=0 c'est
/// celle de la réservation : si la contrainte anti-double-réservation rejette
/// l'intervention, le stock revient tout seul. Une vente qui commiterait
/// séparément laisserait du stock décrémenté pour un rendez-vous inexistant.
export async function vendreProduits(
  tx: Prisma.TransactionClient,
  params: { interventionId: number; panier: readonly LignePanier[] },
): Promise<{ ok: true; total: Prisma.Decimal } | ({ ok: false } & EchecStock)> {
  if (params.panier.length === 0) {
    return { ok: true, total: new Prisma.Decimal(0) };
  }

  const produits = await verrouillerProduits(
    tx,
    params.panier.map((ligne) => ligne.productId),
  );

  let total = new Prisma.Decimal(0);

  for (const ligne of params.panier) {
    const produit = produits.get(ligne.productId);

    // Produit disparu du catalogue ou dépublié pendant la composition du
    // panier. Les deux se disent pareil au client : il n'a rien à en faire de
    // différent, et la nuance ne lui apprendrait que l'état du catalogue.
    if (!produit || !produit.isActive) {
      return {
        ok: false,
        reason: "produit_indisponible",
        label: produit?.label ?? "Ce produit",
      };
    }

    if (produit.stock < ligne.quantity) {
      return {
        ok: false,
        reason: "stock_insuffisant",
        label: produit.label,
        disponible: produit.stock,
      };
    }

    await tx.product.update({
      where: { id: produit.id },
      data: { stock: { decrement: ligne.quantity } },
    });

    // `unit_price_snapshot` est lu EN BASE, jamais reçu de l'écran : un prix
    // qui vient du client est un prix que le client choisit.
    await tx.interventionProduct.create({
      data: {
        interventionId: params.interventionId,
        productId: produit.id,
        quantity: ligne.quantity,
        unitPriceSnapshot: produit.price,
      },
    });

    total = total.plus(produit.price.times(ligne.quantity));
  }

  return { ok: true, total };
}

/// Résultat des deux mutations T+n.
export type ResultatLigne =
  | { ok: true; total: string }
  /// Intervention inconnue **ou** appartenant à quelqu'un d'autre : la réponse
  /// est la même. `US-INTERVENTION-PRODUIT-AJOUTER` §Cas d'erreur écrit 403
  /// pour le non-propriétaire, mais un 403 distinct d'un 404 confirme
  /// l'existence de l'intervention d'un tiers à qui s'amuse à incrémenter. Le
  /// dépôt a déjà payé ce défaut une fois, sur les adresses (PR #26 note 4).
  | { ok: false; reason: "introuvable" }
  | { ok: false; reason: "verrouillee" }
  | { ok: false; reason: "ligne_absente" }
  | ({ ok: false } & EchecStock);

/// L'intervention **du client**, si elle accepte encore une modification de
/// panier. Lue dans la transaction, comme tout ce qui décide d'une écriture,
/// et **tenue jusqu'au commit** : le schéma de `demarrerInterventionDuTech`,
/// verrou de ligne puis relecture du statut sous le verrou.
async function chargerInterventionModifiable(
  tx: Prisma.TransactionClient,
  params: { interventionId: number; clientId: string },
): Promise<
  | { ok: true; priceSnapshot: Prisma.Decimal }
  | { ok: false; reason: "introuvable" | "verrouillee" }
> {
  const intervention = await tx.intervention.findFirst({
    where: { id: params.interventionId, clientId: params.clientId },
    select: { status: true, priceSnapshot: true },
  });

  if (!intervention) return { ok: false, reason: "introuvable" };
  if (intervention.status !== STATUT_MODIFIABLE) {
    return { ok: false, reason: "verrouillee" };
  }

  // Un démarrage commité entre la lecture ci-dessus et les écritures du panier
  // les ferait atterrir sur une `IN_PROGRESS`. `FOR SHARE` suffit, rien ici
  // n'écrit l'intervention : il bloque toute transition jusqu'au commit, et
  // s'il attend celle d'une voisine, la relecture voit son statut. Toujours
  // avant le verrou des produits, l'ordre de tous les chemins qui prennent les
  // deux.
  await tx.$queryRaw`
    SELECT "id" FROM "interventions"
    WHERE "id" = ${params.interventionId}
    FOR SHARE
  `;

  const sousVerrou = await tx.intervention.findUniqueOrThrow({
    where: { id: params.interventionId },
    select: { status: true },
  });
  if (sousVerrou.status !== STATUT_MODIFIABLE) {
    return { ok: false, reason: "verrouillee" };
  }

  return { ok: true, priceSnapshot: intervention.priceSnapshot };
}

/// Total affiché d'une intervention.
///
/// `price_snapshot` porte le **forfait seul**, et le total se recalcule à
/// l'affichage : les deux US produits écrivent la formule mot pour mot,
/// « `price_snapshot` forfait + Σ (`unit_price_snapshot` × quantity) ». Le
/// dictionnaire §interventions champ 7 dit « prix TOTAL figé » et se trompe -
/// un total stocké obligerait chaque ajout T+n à réécrire un instantané, et
/// romprait le miroir que `duration_snapshot` forme avec lui.
async function calculerTotal(
  tx: Prisma.TransactionClient,
  params: { interventionId: number; priceSnapshot: Prisma.Decimal },
): Promise<string> {
  const lignes = await tx.interventionProduct.findMany({
    where: { interventionId: params.interventionId },
    select: { quantity: true, unitPriceSnapshot: true },
  });

  return lignes
    .reduce(
      (total, ligne) =>
        total.plus(ligne.unitPriceSnapshot.times(ligne.quantity)),
      params.priceSnapshot,
    )
    .toFixed(2);
}

/// Ajout T+n - `US-INTERVENTION-PRODUIT-AJOUTER`.
///
/// `quantity` est un **delta**, pas une quantité cible, et le plafond de stock
/// porte sur lui : un client qui a déjà trois unités quand il en reste deux au
/// catalogue doit pouvoir en ajouter une quatrième. Le plafonner sur le total
/// refuserait un ajout légitime, et le refus serait muet.
export async function ajouterProduitIntervention(params: {
  interventionId: number;
  productId: number;
  quantity: number;
  clientId: string;
}): Promise<ResultatLigne> {
  return db.$transaction(async (tx) => {
    const intervention = await chargerInterventionModifiable(tx, params);
    if (!intervention.ok) return intervention;

    const produits = await verrouillerProduits(tx, [params.productId]);
    const produit = produits.get(params.productId);

    if (!produit || !produit.isActive) {
      return {
        ok: false as const,
        reason: "produit_indisponible" as const,
        label: produit?.label ?? "Ce produit",
      };
    }

    if (produit.stock < params.quantity) {
      return {
        ok: false as const,
        reason: "stock_insuffisant" as const,
        label: produit.label,
        disponible: produit.stock,
      };
    }

    await tx.product.update({
      where: { id: produit.id },
      data: { stock: { decrement: params.quantity } },
    });

    // La clé primaire est le couple `(intervention_id, product_id)` : le modèle
    // ne peut pas porter deux lignes du même produit, donc deux prix figés
    // différents. Un ré-ajout incrémente la quantité et **conserve le snapshot
    // d'origine** - le réactualiser réécrirait le prix d'unités déjà vendues,
    // ce que Constitution §4.1 interdit.
    await tx.interventionProduct.upsert({
      where: {
        interventionId_productId: {
          interventionId: params.interventionId,
          productId: produit.id,
        },
      },
      update: { quantity: { increment: params.quantity } },
      create: {
        interventionId: params.interventionId,
        productId: produit.id,
        quantity: params.quantity,
        unitPriceSnapshot: produit.price,
      },
    });

    return {
      ok: true as const,
      total: await calculerTotal(tx, {
        interventionId: params.interventionId,
        priceSnapshot: intervention.priceSnapshot,
      }),
    };
  });
}

/// Retrait T+n - `US-INTERVENTION-PRODUIT-SUPPRIMER`.
///
/// La ligne part **entière** : l'US décrit un bouton « Retirer » sur la ligne,
/// pas un décrément unité par unité. Le stock est restitué à hauteur de la
/// quantité retirée, sous le même verrou que le décrément - c'est cette
/// symétrie qui rend le stock conservatif, et c'est elle que le test « retrait
/// puis ré-ajout laissent le stock inchangé » exerce.
export async function retirerProduitIntervention(params: {
  interventionId: number;
  productId: number;
  clientId: string;
}): Promise<ResultatLigne> {
  return db.$transaction(async (tx) => {
    const intervention = await chargerInterventionModifiable(tx, params);
    if (!intervention.ok) return intervention;

    // Verrouillé AVANT la lecture de la ligne : deux retraits concurrents de la
    // même ligne restitueraient sinon le stock deux fois.
    await verrouillerProduits(tx, [params.productId]);

    const ligne = await tx.interventionProduct.findUnique({
      where: {
        interventionId_productId: {
          interventionId: params.interventionId,
          productId: params.productId,
        },
      },
      select: { quantity: true },
    });

    // Double-clic, ou onglet resté ouvert sur un état périmé.
    if (!ligne) return { ok: false as const, reason: "ligne_absente" as const };

    await tx.interventionProduct.delete({
      where: {
        interventionId_productId: {
          interventionId: params.interventionId,
          productId: params.productId,
        },
      },
    });

    await tx.product.update({
      where: { id: params.productId },
      data: { stock: { increment: ligne.quantity } },
    });

    return {
      ok: true as const,
      total: await calculerTotal(tx, {
        interventionId: params.interventionId,
        priceSnapshot: intervention.priceSnapshot,
      }),
    };
  });
}

// ─────────────────────────────────────────────────────────────────────────
// Vue d'administration - `US-PRODUIT-LISTER`, `-AJOUTER`, `-MODIFIER`, sur le
// patron des forfaits (`queries/forfaits.ts`).
// ─────────────────────────────────────────────────────────────────────────

/// DTO d'administration : `isActive`, que la vue publique masque, la
/// catégorie, et `version`, le jeton de la fiche ouverte.
export type ProduitAdmin = {
  id: number;
  label: string;
  description: string | null;
  /// Chaîne à deux décimales, même motif que `ProduitVendable`.
  price: string;
  stock: number;
  isActive: boolean;
  categoryId: number | null;
  /// Libellé de la catégorie, pour la liste. Hors du jeton : c'est
  /// `categoryId` qui décrit la fiche.
  categorie: string | null;
  /// Opaque. Voir `src/lib/db/empreinte.ts`.
  version: string;
};

/// Les champs qu'un administrateur saisit.
export type ChampsProduit = {
  label: string;
  description: string | null;
  price: string;
  stock: number;
  categoryId: number | null;
  isActive: boolean;
};

/// La disponibilité n'est pas saisie à la création : `US-PRODUIT-AJOUTER` la
/// pose en défaut.
export type ChampsCreationProduit = Omit<ChampsProduit, "isActive">;

const SELECTION_ADMIN = {
  id: true,
  label: true,
  description: true,
  price: true,
  stock: true,
  isActive: true,
  categoryId: true,
  category: { select: { label: true } },
} satisfies Prisma.ProductSelect;

type LigneProduit = Prisma.ProductGetPayload<{
  select: typeof SELECTION_ADMIN;
}>;

/// La **seule** fabrique du DTO admin : le jeton envoyé au formulaire et celui
/// recalculé à l'enregistrement portent sur les mêmes valeurs normalisées.
///
/// ⚠️ **Le stock est dans le jeton**, et c'est la règle de la SPEC : une vente
/// qui le décrémente depuis l'ouverture de la fiche la périme, et
/// l'enregistrement est refusé plutôt que d'écraser le stock vendu.
function versProduitAdmin(ligne: LigneProduit): ProduitAdmin {
  const price = ligne.price.toFixed(2);

  return {
    id: ligne.id,
    label: ligne.label,
    description: ligne.description,
    price,
    stock: ligne.stock,
    isActive: ligne.isActive,
    categoryId: ligne.categoryId,
    categorie: ligne.category?.label ?? null,
    version: empreinteFiche([
      ligne.label,
      ligne.description,
      price,
      ligne.stock,
      ligne.isActive,
      ligne.categoryId,
    ]),
  };
}

export const TAILLE_PAGE_PRODUITS = 10;

export type PageProduits = {
  produits: ProduitAdmin[];
  page: number;
  pages: number;
  total: number;
};

/// Liste paginée du back-office, **inactifs inclus**, filtrable par catégorie
/// et par nom (`US-PRODUIT-LISTER`).
export async function listProduitsAdmin(params: {
  page: number;
  tri: TriProduits;
  sens: SensTriProduits;
  categorie: number | null;
  recherche: string;
}): Promise<PageProduits> {
  const where: Prisma.ProductWhereInput = {};
  if (params.categorie !== null) where.categoryId = params.categorie;
  if (params.recherche !== "") {
    where.label = { contains: params.recherche, mode: "insensitive" };
  }

  // La pagination se compte sur la liste FILTRÉE : sinon la dernière page
  // d'un filtre étroit serait vide.
  const total = await db.product.count({ where });
  const pages = Math.max(1, Math.ceil(total / TAILLE_PAGE_PRODUITS));
  const page = Math.min(Math.max(1, params.page), pages);

  const lignes = await db.product.findMany({
    where,
    select: SELECTION_ADMIN,
    orderBy: [{ [params.tri]: params.sens }, { id: "asc" }],
    skip: (page - 1) * TAILLE_PAGE_PRODUITS,
    take: TAILLE_PAGE_PRODUITS,
  });

  return { produits: lignes.map(versProduitAdmin), page, pages, total };
}

export async function lireProduitAdmin(
  id: number,
): Promise<ProduitAdmin | null> {
  const ligne = await db.product.findUnique({
    where: { id },
    select: SELECTION_ADMIN,
  });

  return ligne ? versProduitAdmin(ligne) : null;
}

/// Compteurs de l'en-tête, maquette A4 (trois cartes sur quatre : le « panier
/// moyen » n'a ni US ni définition).
export type SyntheseProduits = {
  actifs: number;
  /// Actifs à stock nul : un produit désactivé n'est plus vendu, il n'est
  /// donc pas « en rupture ».
  enRupture: number;
  categories: number;
};

export async function lireSyntheseProduits(): Promise<SyntheseProduits> {
  const [actifs, enRupture, categories] = await Promise.all([
    db.product.count({ where: { isActive: true } }),
    db.product.count({ where: { isActive: true, stock: 0 } }),
    db.productCategory.count(),
  ]);

  return { actifs, enRupture, categories };
}

export type CategorieProduit = { id: number; label: string };

/// Les catégories posées par le seed : aucune US ne les gère, décision du
/// 2026-10-16 ([[module-4-produits]], US-PRODUIT-MODIFIER).
export async function listCategoriesProduits(): Promise<CategorieProduit[]> {
  return db.productCategory.findMany({
    select: { id: true, label: true },
    orderBy: { label: "asc" },
  });
}

type RefusEcriture = "nom_pris" | "categorie_invalide";

export type ResultatCreationProduit =
  | { ok: true; id: number; label: string }
  | { ok: false; reason: RefusEcriture };

export type ResultatModificationProduit =
  | { ok: true; label: string; changements: string[] }
  | { ok: false; reason: "introuvable" | "perime" | RefusEcriture };

class EchecEcritureProduit extends Error {
  constructor(readonly reason: RefusEcriture) {
    super(reason);
    this.name = "EchecEcritureProduit";
  }
}

/// Enveloppe la **seule** écriture sur `products`, pas la transaction : une
/// violation levée par `audit_logs` ne doit pas se lire « nom déjà pris ».
/// L'unicité du nom actif tient à l'index partiel `products_label_active_key`,
/// l'existence de la catégorie à la clé étrangère : la base arbitre, la
/// requête traduit.
async function ecritureProduit<T>(operation: Promise<T>): Promise<T> {
  try {
    return await operation;
  } catch (erreur) {
    if (isPrismaError(erreur, PRISMA_UNIQUE_VIOLATION)) {
      throw new EchecEcritureProduit("nom_pris");
    }
    if (isPrismaError(erreur, PRISMA_FOREIGN_KEY_VIOLATION)) {
      throw new EchecEcritureProduit("categorie_invalide");
    }
    throw erreur;
  }
}

function traduireRefus(erreur: unknown): { ok: false; reason: RefusEcriture } {
  if (erreur instanceof EchecEcritureProduit) {
    return { ok: false, reason: erreur.reason };
  }
  throw erreur;
}

/// Ajout - `US-PRODUIT-AJOUTER`.
export async function creerProduit(
  champs: ChampsCreationProduit,
  actorId: string,
): Promise<ResultatCreationProduit> {
  // `isActive` écrit explicitement : l'audit `CREATE` porte la valeur avec
  // laquelle la fiche est née, sans relire le DDL.
  const donnees = { ...champs, isActive: true };

  try {
    return await db.$transaction(async (tx) => {
      const produit = await ecritureProduit(
        tx.product.create({ data: donnees, select: { id: true, label: true } }),
      );

      await writeAuditLog(
        {
          entityType: "products",
          entityId: String(produit.id),
          action: "CREATE",
          actorId,
          details: detailsAudit({
            label: { before: null, after: donnees.label },
            description: { before: null, after: donnees.description },
            price: { before: null, after: donnees.price },
            stock: { before: null, after: donnees.stock },
            categoryId: { before: null, after: donnees.categoryId },
            isActive: { before: null, after: donnees.isActive },
          }),
        },
        tx,
      );

      return { ok: true as const, id: produit.id, label: produit.label };
    });
  } catch (erreur) {
    return traduireRefus(erreur);
  }
}

/// Modification - `US-PRODUIT-MODIFIER`, désactivation, réactivation et stock
/// compté compris. Le patron des forfaits (`modifierForfait`) : jeton contre
/// la fiche ouverte depuis des minutes, `WHERE` porteur des valeurs lues
/// contre la course des millisecondes, `count === 0` vaut refus.
///
/// Contre une vente concurrente, les deux étages tiennent : une vente
/// commitée depuis l'ouverture change le stock, donc le jeton ; une vente qui
/// commite pendant que cet `UPDATE` attend son verrou change le stock que le
/// `WHERE` relit. Dans l'autre sens, la vente relit sous son verrou le stock
/// que l'administrateur vient d'écrire.
export async function modifierProduit(
  entree: ChampsProduit & { id: number; version: string },
  actorId: string,
): Promise<ResultatModificationProduit> {
  try {
    return await db.$transaction(async (tx) => {
      const ligne = await tx.product.findUnique({
        where: { id: entree.id },
        select: SELECTION_ADMIN,
      });
      if (!ligne) return { ok: false as const, reason: "introuvable" as const };

      const avant = versProduitAdmin(ligne);
      if (avant.version !== entree.version) {
        return { ok: false as const, reason: "perime" as const };
      }

      const diff = diffChamps(
        {
          label: avant.label,
          description: avant.description,
          price: avant.price,
          stock: avant.stock,
          categoryId: avant.categoryId,
          isActive: avant.isActive,
        },
        {
          label: entree.label,
          description: entree.description,
          price: entree.price,
          stock: entree.stock,
          categoryId: entree.categoryId,
          isActive: entree.isActive,
        },
      );
      const changements = champsModifies(diff);

      if (changements.length === 0) {
        return { ok: true as const, label: avant.label, changements: [] };
      }

      // Les SEULS champs modifiés. Le stock est écrit tel que compté, jamais
      // en delta : c'est l'inventaire de l'administrateur qui fait foi.
      const data: Prisma.ProductUncheckedUpdateManyInput = {};
      if ("label" in diff) data.label = entree.label;
      if ("description" in diff) data.description = entree.description;
      if ("price" in diff) data.price = entree.price;
      if ("stock" in diff) data.stock = entree.stock;
      if ("categoryId" in diff) data.categoryId = entree.categoryId;
      if ("isActive" in diff) data.isActive = entree.isActive;

      const ecriture = await ecritureProduit(
        tx.product.updateMany({
          where: {
            id: ligne.id,
            label: ligne.label,
            description: ligne.description,
            price: ligne.price,
            stock: ligne.stock,
            isActive: ligne.isActive,
            categoryId: ligne.categoryId,
          },
          data,
        }),
      );
      if (ecriture.count === 0) {
        return { ok: false as const, reason: "perime" as const };
      }

      await writeAuditLog(
        {
          entityType: "products",
          entityId: String(ligne.id),
          action: "UPDATE",
          actorId,
          details: detailsAudit(diff),
        },
        tx,
      );

      return { ok: true as const, label: entree.label, changements };
    });
  } catch (erreur) {
    return traduireRefus(erreur);
  }
}
