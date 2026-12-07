// @vitest-environment node
//
// Vente additionnelle : le verrou de stock, la symétrie du retrait, et les deux
// gardes qui décident qui peut encore toucher au panier.
//
// ⚠️ Ce que ces tests ne prouvent PAS : qu'un `SELECT … FOR UPDATE` sérialise
// réellement deux ventes concurrentes. Un `tx` simulé exécute les callbacks
// l'un après l'autre par construction, il rendrait vert un code sans aucun
// verrou. Ce qui se vérifie ici est la FORME de la requête et l'ordre des
// écritures.
//
// Le filet qui tient quand même, lui, se prouve sur un vrai PostgreSQL :
// `tests/e2e/produits-stock.spec.ts` montre que la contrainte
// `products_stock_non_negative` refuse le stock négatif **sans** le garde
// applicatif. C'est la seconde moitié du double filet, et la seule des deux
// qu'un chemin d'écriture futur ne pourra pas oublier.
import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const requetes: string[] = [];
const queryRaw = vi.fn();
const productUpdate = vi.fn();
const productFindMany = vi.fn();
const productFindUnique = vi.fn();
const productCount = vi.fn();
const productCreate = vi.fn();
const productUpdateMany = vi.fn();
const categoryFindMany = vi.fn();
const categoryCount = vi.fn();
const writeAuditLog = vi.fn();
const interventionProductCreate = vi.fn();
const interventionProductUpsert = vi.fn();
const interventionProductDelete = vi.fn();
const interventionProductFindUnique = vi.fn();
const interventionProductFindMany = vi.fn();
const interventionFindFirst = vi.fn();
const interventionFindUniqueOrThrow = vi.fn();

const tx = {
  $queryRaw: (strings: TemplateStringsArray, ...valeurs: unknown[]) => {
    requetes.push(strings.join(" ? "));
    return queryRaw(valeurs);
  },
  product: {
    update: productUpdate,
    findUnique: productFindUnique,
    create: productCreate,
    updateMany: productUpdateMany,
  },
  interventionProduct: {
    create: interventionProductCreate,
    upsert: interventionProductUpsert,
    delete: interventionProductDelete,
    findUnique: interventionProductFindUnique,
    findMany: interventionProductFindMany,
  },
  intervention: {
    findFirst: interventionFindFirst,
    findUniqueOrThrow: interventionFindUniqueOrThrow,
  },
};

vi.mock("@/lib/db/client", () => ({
  db: {
    $transaction: (rappel: (client: typeof tx) => unknown) => rappel(tx),
    // `findUnique` est partagé avec `tx` : la même lecture, hors transaction
    // pour ouvrir la fiche et dedans pour l'enregistrer.
    product: {
      findMany: productFindMany,
      findUnique: productFindUnique,
      count: productCount,
    },
    productCategory: { findMany: categoryFindMany, count: categoryCount },
  },
}));

vi.mock("@/lib/audit/log", () => ({
  writeAuditLog: (entry: unknown, client: unknown) =>
    writeAuditLog(entry, client),
}));

const {
  ajouterProduitIntervention,
  creerProduit,
  listCategoriesProduits,
  listProduitsAdmin,
  listProduitsVendables,
  lireProduitAdmin,
  lireSyntheseProduits,
  modifierProduit,
  retirerProduitIntervention,
  vendreProduits,
} = await import("./produits");

const ANTIVOL = {
  id: 2,
  label: "Antivol en U",
  price: new Prisma.Decimal("39.90"),
  stock: 5,
  isActive: true,
};

/// La ligne `products` telle que la lit la vue d'administration.
const LIGNE_ANTIVOL = {
  id: 2,
  label: "Antivol en U",
  description: null,
  price: new Prisma.Decimal("39.90"),
  stock: 5,
  isActive: true,
  categoryId: 4,
  category: { label: "Antivols" },
};

const SAISIE_FICHE = {
  label: "Antivol en U",
  description: null,
  price: "39.90",
  stock: 5,
  categoryId: 4,
  isActive: true,
};

async function ouvrirFiche() {
  const fiche = await lireProduitAdmin(2);
  if (!fiche) throw new Error("fiche absente du double");
  vi.clearAllMocks();
  productFindUnique.mockResolvedValue(LIGNE_ANTIVOL);
  productUpdateMany.mockResolvedValue({ count: 1 });
  return fiche;
}

const CLIENT = "3f1e0a5c-0b2d-4c6e-9a11-2b3c4d5e6f70";
const TIERS = "9c8b7a65-4321-4fed-8cba-0987654321fe";

beforeEach(() => {
  vi.clearAllMocks();
  requetes.length = 0;
  queryRaw.mockResolvedValue([ANTIVOL]);
  interventionFindFirst.mockResolvedValue({
    status: "PLANNED",
    priceSnapshot: new Prisma.Decimal("85.00"),
  });
  interventionProductFindMany.mockResolvedValue([]);
  interventionFindUniqueOrThrow.mockResolvedValue({ status: "PLANNED" });
  productFindMany.mockResolvedValue([]);
  productCount.mockResolvedValue(0);
  productFindUnique.mockResolvedValue(LIGNE_ANTIVOL);
  productCreate.mockResolvedValue({ id: 12, label: "Sonnette" });
  // L'écriture conditionnelle apparie par défaut ; les tests de concurrence
  // forcent `{ count: 0 }` pour simuler le commit d'une vente ou d'un
  // concurrent.
  productUpdateMany.mockResolvedValue({ count: 1 });
  categoryFindMany.mockResolvedValue([]);
  categoryCount.mockResolvedValue(0);
});

describe("vendreProduits - T=0, dans la transaction de réservation", () => {
  it("fige le prix du CATALOGUE, jamais celui reçu de l'écran", async () => {
    // Constitution §4.1. Un `unit_price_snapshot` qui viendrait de la charge
    // utile serait un prix choisi par l'acheteur.
    const resultat = await vendreProduits(tx as never, {
      interventionId: 42,
      panier: [{ productId: 2, quantity: 2 }],
    });

    expect(resultat.ok).toBe(true);
    expect(interventionProductCreate).toHaveBeenCalledWith({
      data: {
        interventionId: 42,
        productId: 2,
        quantity: 2,
        unitPriceSnapshot: ANTIVOL.price,
      },
    });
    expect(productUpdate).toHaveBeenCalledWith({
      where: { id: 2 },
      data: { stock: { decrement: 2 } },
    });
  });

  it("rend le total des lignes vendues", async () => {
    const resultat = await vendreProduits(tx as never, {
      interventionId: 42,
      panier: [{ productId: 2, quantity: 3 }],
    });

    expect(resultat.ok && resultat.total.toFixed(2)).toBe("119.70");
  });

  it("verrouille les lignes dans un ordre déterministe", async () => {
    // Deux paniers qui se croisent sur les mêmes produits doivent verrouiller
    // dans le MÊME ordre, sinon ils se tiennent chacun la ligne que l'autre
    // attend. C'est la seule protection contre l'interblocage, et elle est
    // invisible à la relecture du reste de la fonction.
    await vendreProduits(tx as never, {
      interventionId: 42,
      panier: [{ productId: 2, quantity: 1 }],
    });

    expect(requetes[0]).toContain("FOR UPDATE");
    expect(requetes[0]).toContain('ORDER BY "id"');
  });

  it("verrouille TOUT le panier en une fois, avant la première écriture", async () => {
    // ⚠️ Le test ci-dessus lit la forme de la requête sur un panier d'UN
    // produit : un refactor qui verrouillerait ligne par ligne dans la boucle
    // le laisserait vert en perdant la seule protection contre l'interblocage.
    // `ORDER BY "id"` ne trie que l'intérieur d'une requête.
    queryRaw.mockResolvedValue([
      ANTIVOL,
      {
        id: 1,
        label: "Chambre a air",
        price: new Prisma.Decimal("12.90"),
        stock: 40,
        isActive: true,
      },
    ]);

    await vendreProduits(tx as never, {
      interventionId: 42,
      panier: [
        { productId: 2, quantity: 1 },
        { productId: 1, quantity: 1 },
      ],
    });

    expect(requetes).toHaveLength(1);
    expect(queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      productUpdate.mock.invocationCallOrder[0] ?? 0,
    );
    expect(productUpdate).toHaveBeenCalledTimes(2);
  });

  it("n'écrit aucune ligne quand le stock ne suffit plus", async () => {
    queryRaw.mockResolvedValue([{ ...ANTIVOL, stock: 1 }]);

    const resultat = await vendreProduits(tx as never, {
      interventionId: 42,
      panier: [{ productId: 2, quantity: 3 }],
    });

    expect(resultat).toMatchObject({
      ok: false,
      reason: "stock_insuffisant",
      label: "Antivol en U",
      disponible: 1,
    });
    expect(interventionProductCreate).not.toHaveBeenCalled();
    expect(productUpdate).not.toHaveBeenCalled();
  });

  it("refuse un produit dépublié pendant la composition du panier", async () => {
    queryRaw.mockResolvedValue([{ ...ANTIVOL, isActive: false }]);

    const resultat = await vendreProduits(tx as never, {
      interventionId: 42,
      panier: [{ productId: 2, quantity: 1 }],
    });

    expect(resultat).toMatchObject({
      ok: false,
      reason: "produit_indisponible",
    });
  });

  it("ne touche pas la base pour un panier vide", async () => {
    const resultat = await vendreProduits(tx as never, {
      interventionId: 42,
      panier: [],
    });

    expect(resultat.ok && resultat.total.toFixed(2)).toBe("0.00");
    expect(requetes).toHaveLength(0);
  });
});

describe("ajouterProduitIntervention - T+n", () => {
  it("répond « introuvable » sur l'intervention d'un tiers", async () => {
    // Le filtre porte sur le COUPLE (id, client). Une réponse distincte de
    // « inconnue » confirmerait l'existence de l'intervention du voisin à qui
    // incrémente un entier - défaut déjà payé sur les adresses (PR #26 note 4).
    interventionFindFirst.mockResolvedValue(null);

    const resultat = await ajouterProduitIntervention({
      interventionId: 42,
      productId: 2,
      quantity: 1,
      clientId: TIERS,
    });

    expect(resultat).toEqual({ ok: false, reason: "introuvable" });
    expect(interventionFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 42, clientId: TIERS },
      }),
    );
  });

  it("refuse dès que l'intervention est démarrée", async () => {
    // Décision B7 Q2a : bloqué dès `IN_PROGRESS`, pas seulement une fois
    // terminée.
    interventionFindFirst.mockResolvedValue({
      status: "IN_PROGRESS",
      priceSnapshot: new Prisma.Decimal("85.00"),
    });

    const resultat = await ajouterProduitIntervention({
      interventionId: 42,
      productId: 2,
      quantity: 1,
      clientId: CLIENT,
    });

    expect(resultat).toEqual({ ok: false, reason: "verrouillee" });
    expect(productUpdate).not.toHaveBeenCalled();
  });

  it("plafonne sur le DELTA, pas sur la quantité déjà commandée", async () => {
    // Trois unités déjà sur l'intervention, deux au catalogue : en ajouter deux
    // est légitime. Plafonner sur le total (5 > 2) refuserait une vente
    // possible, et le refus serait muet - le client ne comprendrait pas
    // pourquoi deux exemplaires affichés « disponibles » lui sont refusés.
    queryRaw.mockResolvedValue([{ ...ANTIVOL, stock: 2 }]);

    const resultat = await ajouterProduitIntervention({
      interventionId: 42,
      productId: 2,
      quantity: 2,
      clientId: CLIENT,
    });

    expect(resultat.ok).toBe(true);
    expect(productUpdate).toHaveBeenCalledWith({
      where: { id: 2 },
      data: { stock: { decrement: 2 } },
    });
  });

  it("incrémente la quantité et CONSERVE le prix figé au premier achat", async () => {
    // La clé primaire est le couple `(intervention_id, product_id)` : le modèle
    // ne peut pas porter deux prix pour le même produit. Réactualiser le
    // snapshot réécrirait le prix d'unités déjà vendues (Constitution §4.1).
    await ajouterProduitIntervention({
      interventionId: 42,
      productId: 2,
      quantity: 1,
      clientId: CLIENT,
    });

    expect(interventionProductUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { quantity: { increment: 1 } },
      }),
    );
  });

  it("rend le total forfait + produits", async () => {
    interventionProductFindMany.mockResolvedValue([
      { quantity: 2, unitPriceSnapshot: new Prisma.Decimal("39.90") },
      { quantity: 1, unitPriceSnapshot: new Prisma.Decimal("12.90") },
    ]);

    const resultat = await ajouterProduitIntervention({
      interventionId: 42,
      productId: 2,
      quantity: 1,
      clientId: CLIENT,
    });

    // 85.00 + 79.80 + 12.90
    expect(resultat).toMatchObject({ ok: true, total: "177.70" });
  });
});

describe("symétrie du stock", () => {
  it("retrait puis ré-ajout laissent le stock INCHANGÉ", async () => {
    // La DoD de T-V3-09, mot pour mot : c'est cette égalité qui prouve la
    // symétrie. Un décrément sans restitution ne se voit pas à l'écran - il se
    // voit trois semaines plus tard, sur un catalogue vidé par des paniers
    // remaniés, et plus rien alors ne dit d'où vient le manque.
    //
    // Le faux `tx` TIENT ici un stock, au lieu d'enregistrer des appels : la
    // propriété porte sur la valeur finale, pas sur la forme des deux écritures
    // prises séparément.
    let stock = 5;
    productUpdate.mockImplementation(
      ({
        data,
      }: {
        data: { stock: { increment?: number; decrement?: number } };
      }) => {
        stock += (data.stock.increment ?? 0) - (data.stock.decrement ?? 0);
        return { stock };
      },
    );
    queryRaw.mockImplementation(() => [{ ...ANTIVOL, stock }]);
    interventionProductFindUnique.mockResolvedValue({ quantity: 2 });

    const depart = stock;

    await retirerProduitIntervention({
      interventionId: 42,
      productId: 2,
      clientId: CLIENT,
    });
    expect(stock).toBe(depart + 2);

    await ajouterProduitIntervention({
      interventionId: 42,
      productId: 2,
      quantity: 2,
      clientId: CLIENT,
    });

    expect(stock).toBe(depart);
  });
});

describe("retirerProduitIntervention - T+n", () => {
  it("restitue exactement la quantité retirée", async () => {
    // La symétrie du décrément. Sans elle, un catalogue se vide au fil des
    // paniers remaniés et rien ne le signale avant la rupture.
    interventionProductFindUnique.mockResolvedValue({ quantity: 3 });

    const resultat = await retirerProduitIntervention({
      interventionId: 42,
      productId: 2,
      clientId: CLIENT,
    });

    expect(resultat.ok).toBe(true);
    expect(productUpdate).toHaveBeenCalledWith({
      where: { id: 2 },
      data: { stock: { increment: 3 } },
    });
    expect(interventionProductDelete).toHaveBeenCalled();
  });

  it("verrouille le produit AVANT de lire la ligne", async () => {
    // Deux retraits concurrents de la même ligne restitueraient sinon le stock
    // deux fois : les deux liraient `quantity: 3` avant que l'un ait supprimé.
    interventionProductFindUnique.mockResolvedValue({ quantity: 1 });

    await retirerProduitIntervention({
      interventionId: 42,
      productId: 2,
      clientId: CLIENT,
    });

    // Cherché par son contenu et non à l'index 0 : le verrou de l'intervention
    // le précède depuis T-B1-03.
    const verrouProduits = requetes.findIndex(
      (requete) =>
        requete.includes('FROM "products"') && requete.includes("FOR UPDATE"),
    );
    expect(verrouProduits).toBeGreaterThanOrEqual(0);
    expect(
      queryRaw.mock.invocationCallOrder[verrouProduits] ?? Infinity,
    ).toBeLessThan(
      interventionProductFindUnique.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("ne restitue rien quand la ligne a déjà disparu", async () => {
    // Double-clic, ou onglet resté ouvert sur un état périmé.
    interventionProductFindUnique.mockResolvedValue(null);

    const resultat = await retirerProduitIntervention({
      interventionId: 42,
      productId: 2,
      clientId: CLIENT,
    });

    expect(resultat).toEqual({ ok: false, reason: "ligne_absente" });
    expect(productUpdate).not.toHaveBeenCalled();
  });

  it("refuse dès que l'intervention est démarrée", async () => {
    interventionFindFirst.mockResolvedValue({
      status: "IN_PROGRESS",
      priceSnapshot: new Prisma.Decimal("85.00"),
    });

    const resultat = await retirerProduitIntervention({
      interventionId: 42,
      productId: 2,
      clientId: CLIENT,
    });

    expect(resultat).toEqual({ ok: false, reason: "verrouillee" });
    expect(interventionProductDelete).not.toHaveBeenCalled();
  });
});

describe("panier T+n - le statut tenu jusqu'au commit", () => {
  // La course : le technicien démarre le rendez-vous pendant que le client
  // compose son panier. La première lecture voit encore `PLANNED` ; sans
  // verrou, l'ajout ou le retrait atterrirait sur une intervention
  // `IN_PROGRESS`, contre l'arbitrage B7 Q2a. Même schéma que
  // `demarrerInterventionDuTech` : verrou de ligne, puis relecture sous verrou.
  const demarreeEntreTemps = () => {
    interventionFindUniqueOrThrow.mockResolvedValue({ status: "IN_PROGRESS" });
  };

  it("refuse l'ajout quand l'intervention démarre entre la lecture et l'écriture", async () => {
    demarreeEntreTemps();

    const resultat = await ajouterProduitIntervention({
      interventionId: 42,
      productId: 2,
      quantity: 1,
      clientId: CLIENT,
    });

    expect(resultat).toEqual({ ok: false, reason: "verrouillee" });
    expect(productUpdate).not.toHaveBeenCalled();
    expect(interventionProductUpsert).not.toHaveBeenCalled();
  });

  it("refuse le retrait quand l'intervention démarre entre la lecture et l'écriture", async () => {
    demarreeEntreTemps();
    interventionProductFindUnique.mockResolvedValue({ quantity: 2 });

    const resultat = await retirerProduitIntervention({
      interventionId: 42,
      productId: 2,
      clientId: CLIENT,
    });

    expect(resultat).toEqual({ ok: false, reason: "verrouillee" });
    expect(interventionProductDelete).not.toHaveBeenCalled();
    expect(productUpdate).not.toHaveBeenCalled();
  });

  it("verrouille l'intervention en partage, avant les produits, puis relit son statut", async () => {
    // `FOR SHARE` suffit : rien ici n'écrit l'intervention, il faut seulement
    // qu'aucune transition ne la modifie avant le commit. L'ordre intervention
    // puis produits est celui de tous les chemins qui prennent les deux.
    await ajouterProduitIntervention({
      interventionId: 42,
      productId: 2,
      quantity: 1,
      clientId: CLIENT,
    });

    const verrouIntervention = requetes.findIndex(
      (requete) =>
        requete.includes('FROM "interventions"') &&
        requete.includes("FOR SHARE"),
    );
    const verrouProduits = requetes.findIndex(
      (requete) =>
        requete.includes('FROM "products"') && requete.includes("FOR UPDATE"),
    );
    expect(verrouIntervention).toBeGreaterThanOrEqual(0);
    expect(verrouIntervention).toBeLessThan(verrouProduits);
    expect(queryRaw.mock.calls[verrouIntervention]?.[0]).toEqual([42]);
    expect(
      queryRaw.mock.invocationCallOrder[verrouIntervention] ?? Infinity,
    ).toBeLessThan(
      interventionFindUniqueOrThrow.mock.invocationCallOrder[0] ?? 0,
    );
  });
});

describe("listProduitsVendables - le tunnel et l'ajout T+n", () => {
  it("ne propose que les produits actifs", async () => {
    // Un produit désactivé par l'administrateur sort du tunnel ET de l'ajout
    // T+n : les deux surfaces lisent cette même requête.
    await listProduitsVendables();

    expect(productFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { isActive: true } }),
    );
  });
});

describe("lireProduitAdmin - la fiche et son jeton", () => {
  it("rend le prix en chaîne, la catégorie et un jeton opaque", async () => {
    const fiche = await lireProduitAdmin(2);

    expect(fiche).toMatchObject({
      id: 2,
      price: "39.90",
      stock: 5,
      categoryId: 4,
      categorie: "Antivols",
      isActive: true,
    });
    expect(fiche?.version).toMatch(/^[\w-]{22}$/);
  });

  it("fait entrer le STOCK dans le jeton : une vente périme la fiche", async () => {
    const avant = await lireProduitAdmin(2);
    productFindUnique.mockResolvedValue({ ...LIGNE_ANTIVOL, stock: 4 });
    const apres = await lireProduitAdmin(2);

    expect(apres?.version).not.toBe(avant?.version);
  });

  it("fait entrer la catégorie dans le jeton", async () => {
    const avant = await lireProduitAdmin(2);
    productFindUnique.mockResolvedValue({
      ...LIGNE_ANTIVOL,
      categoryId: null,
      category: null,
    });
    const apres = await lireProduitAdmin(2);

    expect(apres?.version).not.toBe(avant?.version);
    expect(apres?.categorie).toBeNull();
  });
});

describe("listProduitsAdmin - US-PRODUIT-LISTER", () => {
  const PARAMS = {
    page: 1,
    tri: "label" as const,
    sens: "asc" as const,
    categorie: null,
    recherche: "",
  };

  it("n'exclut pas les inactifs quand aucun filtre n'est posé", async () => {
    await listProduitsAdmin(PARAMS);

    expect(productFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: {} }),
    );
  });

  it("trie sur la colonne demandée, `id` départageant", async () => {
    await listProduitsAdmin({ ...PARAMS, tri: "stock", sens: "desc" });

    expect(productFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: [{ stock: "desc" }, { id: "asc" }] }),
    );
  });

  it("filtre par catégorie et cherche dans le nom, sans tenir compte de la casse", async () => {
    await listProduitsAdmin({ ...PARAMS, categorie: 4, recherche: "chambre" });

    const filtre = {
      categoryId: 4,
      label: { contains: "chambre", mode: "insensitive" },
    };
    expect(productCount).toHaveBeenCalledWith({ where: filtre });
    expect(productFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: filtre }),
    );
  });

  it("compte la pagination sur la liste FILTRÉE, et ramène une page hors bornes", async () => {
    productCount.mockResolvedValue(11);

    const resultat = await listProduitsAdmin({ ...PARAMS, page: 99 });

    expect(resultat).toMatchObject({ page: 2, pages: 2, total: 11 });
    expect(productFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 10, take: 10 }),
    );
  });
});

describe("lireSyntheseProduits et listCategoriesProduits", () => {
  it("compte les actifs, les actifs en rupture et les catégories", async () => {
    productCount.mockResolvedValueOnce(7).mockResolvedValueOnce(2);
    categoryCount.mockResolvedValue(6);

    await expect(lireSyntheseProduits()).resolves.toEqual({
      actifs: 7,
      enRupture: 2,
      categories: 6,
    });
    // Un produit désactivé n'est pas « en rupture » : il n'est plus vendu.
    expect(productCount).toHaveBeenCalledWith({
      where: { isActive: true, stock: 0 },
    });
  });

  it("liste les catégories par ordre alphabétique", async () => {
    categoryFindMany.mockResolvedValue([{ id: 4, label: "Antivols" }]);

    await expect(listCategoriesProduits()).resolves.toEqual([
      { id: 4, label: "Antivols" },
    ]);
    expect(categoryFindMany).toHaveBeenCalledWith({
      select: { id: true, label: true },
      orderBy: { label: "asc" },
    });
  });
});

describe("creerProduit - US-PRODUIT-AJOUTER", () => {
  const SAISIE_CREATION = {
    label: "Sonnette",
    description: null,
    price: "12.00",
    stock: 30,
    categoryId: 5,
  };

  it("écrit `isActive: true` explicitement, et l'audit `CREATE` dans la transaction", async () => {
    await creerProduit(SAISIE_CREATION, "admin-1");

    expect(productCreate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { ...SAISIE_CREATION, isActive: true } }),
    );
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: "products",
        entityId: "12",
        action: "CREATE",
        actorId: "admin-1",
        details: expect.objectContaining({
          stock: { before: null, after: 30 },
          isActive: { before: null, after: true },
        }) as unknown,
      }),
      tx,
    );
  });

  it("traduit l'unicité du nom actif et la catégorie inexistante en refus métier", async () => {
    productCreate.mockRejectedValueOnce({ code: "P2002" });
    await expect(creerProduit(SAISIE_CREATION, "admin-1")).resolves.toEqual({
      ok: false,
      reason: "nom_pris",
    });

    productCreate.mockRejectedValueOnce({ code: "P2003" });
    await expect(creerProduit(SAISIE_CREATION, "admin-1")).resolves.toEqual({
      ok: false,
      reason: "categorie_invalide",
    });
  });

  it("laisse remonter une panne qui n'est pas un refus métier", async () => {
    productCreate.mockRejectedValue(new Error("connexion perdue"));

    await expect(creerProduit(SAISIE_CREATION, "admin-1")).rejects.toThrow(
      "connexion perdue",
    );
  });
});

describe("modifierProduit - le stock compté face aux ventes", () => {
  it("refuse la saisie quand une vente a fait bouger le stock depuis l'ouverture", async () => {
    // La vente intercalée : l'administrateur a ouvert la fiche à 5, un client
    // en a acheté une, il enregistre le stock qu'il a compté.
    const fiche = await ouvrirFiche();
    productFindUnique.mockResolvedValue({ ...LIGNE_ANTIVOL, stock: 4 });

    const resultat = await modifierProduit(
      { ...SAISIE_FICHE, id: 2, version: fiche.version, stock: 8 },
      "admin-1",
    );

    expect(resultat).toEqual({ ok: false, reason: "perime" });
    expect(productUpdateMany).not.toHaveBeenCalled();
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it("refuse aussi une modification du prix seul : la SPEC refuse toute fiche périmée", async () => {
    const fiche = await ouvrirFiche();
    productFindUnique.mockResolvedValue({ ...LIGNE_ANTIVOL, stock: 4 });

    const resultat = await modifierProduit(
      { ...SAISIE_FICHE, id: 2, version: fiche.version, price: "42.00" },
      "admin-1",
    );

    expect(resultat).toEqual({ ok: false, reason: "perime" });
  });

  it("refuse quand une vente commite entre la relecture et l'écriture", async () => {
    // La fenêtre des millisecondes : le jeton était bon, la vente commite
    // pendant que l'`UPDATE` attend son verrou, PostgreSQL réévalue le
    // `WHERE` sur le nouveau stock et n'apparie plus rien.
    const fiche = await ouvrirFiche();
    productUpdateMany.mockResolvedValue({ count: 0 });

    const resultat = await modifierProduit(
      { ...SAISIE_FICHE, id: 2, version: fiche.version, stock: 8 },
      "admin-1",
    );

    expect(resultat).toEqual({ ok: false, reason: "perime" });
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it("fait porter le prédicat sur les valeurs LUES, stock et catégorie compris", async () => {
    const fiche = await ouvrirFiche();

    await modifierProduit(
      { ...SAISIE_FICHE, id: 2, version: fiche.version, stock: 8 },
      "admin-1",
    );

    expect(productUpdateMany).toHaveBeenCalledWith({
      where: {
        id: 2,
        label: "Antivol en U",
        description: null,
        price: LIGNE_ANTIVOL.price,
        stock: 5,
        isActive: true,
        categoryId: 4,
      },
      // Le stock compté est écrit tel quel : ce n'est pas un delta.
      data: { stock: 8 },
    });
  });

  it("trace l'avant et l'après des seuls champs modifiés", async () => {
    const fiche = await ouvrirFiche();

    await modifierProduit(
      {
        ...SAISIE_FICHE,
        id: 2,
        version: fiche.version,
        stock: 8,
        price: "42.00",
        categoryId: null,
      },
      "admin-1",
    );

    expect(writeAuditLog).toHaveBeenCalledWith(
      {
        entityType: "products",
        entityId: "2",
        action: "UPDATE",
        actorId: "admin-1",
        details: {
          price: { before: "39.90", after: "42.00" },
          stock: { before: 5, after: 8 },
          categoryId: { before: 4, after: null },
        },
      },
      tx,
    );
  });

  it("n'écrit rien quand rien n'a changé", async () => {
    const fiche = await ouvrirFiche();

    const resultat = await modifierProduit(
      { ...SAISIE_FICHE, id: 2, version: fiche.version },
      "admin-1",
    );

    expect(resultat).toEqual({
      ok: true,
      label: "Antivol en U",
      changements: [],
    });
    expect(productUpdateMany).not.toHaveBeenCalled();
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it("refuse un produit introuvable", async () => {
    productFindUnique.mockResolvedValue(null);

    await expect(
      modifierProduit(
        { ...SAISIE_FICHE, id: 404, version: "peu-importe" },
        "admin-1",
      ),
    ).resolves.toEqual({ ok: false, reason: "introuvable" });
  });

  it("refuse la réactivation quand un homonyme actif existe, et une catégorie inexistante", async () => {
    productFindUnique.mockResolvedValue({ ...LIGNE_ANTIVOL, isActive: false });
    const fiche = await lireProduitAdmin(2);
    if (!fiche) throw new Error("fiche absente du double");
    productFindUnique.mockResolvedValue({ ...LIGNE_ANTIVOL, isActive: false });

    productUpdateMany.mockRejectedValueOnce({ code: "P2002" });
    await expect(
      modifierProduit(
        { ...SAISIE_FICHE, id: 2, version: fiche.version, isActive: true },
        "admin-1",
      ),
    ).resolves.toEqual({ ok: false, reason: "nom_pris" });

    productUpdateMany.mockRejectedValueOnce({ code: "P2003" });
    await expect(
      modifierProduit(
        {
          ...SAISIE_FICHE,
          id: 2,
          version: fiche.version,
          isActive: false,
          categoryId: 999,
        },
        "admin-1",
      ),
    ).resolves.toEqual({ ok: false, reason: "categorie_invalide" });
  });

  it("désactive sans toucher aux lignes déjà vendues", async () => {
    // Les ventes passées gardent leur produit et leur prix figé : la
    // désactivation n'écrit que `products.is_active`.
    const fiche = await ouvrirFiche();

    await modifierProduit(
      { ...SAISIE_FICHE, id: 2, version: fiche.version, isActive: false },
      "admin-1",
    );

    expect(productUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { isActive: false } }),
    );
    expect(interventionProductUpsert).not.toHaveBeenCalled();
    expect(interventionProductDelete).not.toHaveBeenCalled();
    expect(productUpdate).not.toHaveBeenCalled();
  });
});
