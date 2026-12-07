-- Unicite du nom d'un produit ACTIF - `US-PRODUIT-AJOUTER` §Cas d'erreur,
-- « Un produit actif portant ce nom existe deja », repris par
-- `US-PRODUIT-MODIFIER` (modification et reactivation).
--
-- Miroir de `services_label_active_key` (migration 20261109120000) : on ne
-- verrouille pas une ligne qui n'existe pas encore, deux creations
-- concurrentes du meme nom liraient toutes deux « aucun homonyme ». C'est la
-- base qui arbitre, la requete traduit la violation en refus lisible.
--
-- PARTIEL, et c'est la regle metier : un produit retire de la vente garde son
-- nom (Constitution §4.1), et ce nom doit pouvoir etre repris par un produit
-- actif.
--
-- Le dictionnaire §products ne porte aucune unicite : divergence remontee
-- avant ecriture, accordee par Benjamin le 2026-12-07 (plan de T-B1-03), le
-- MCD passe en v2.9 au writeback. Non exprimable dans le DSL Prisma, qui ne
-- connait pas les index partiels : `schema.prisma` le signale en commentaire.
CREATE UNIQUE INDEX "products_label_active_key"
    ON "products" ("label")
    WHERE "is_active";
