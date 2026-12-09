-- ADR-018 §8 : date de révocation des sessions. Tout jeton émis avant cet
-- instant est refusé à la lecture du compte. NULL par défaut, aucune reprise :
-- aucune session existante n'est révoquée par cette migration.
--
-- TIMESTAMPTZ et non TIMESTAMP, comme l'écrit le dictionnaire v2.7 : la
-- comparaison se fait contre l'`iat` du jeton, un instant UTC.
ALTER TABLE "users" ADD COLUMN "sessions_revoked_at" TIMESTAMPTZ(6);
