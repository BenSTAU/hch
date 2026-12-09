-- PLAN S2 §5.2 : le dernier administrateur actif ne perd ni son rôle ni son
-- accès. Second filet de la garde applicative de `src/lib/db/queries/users.ts`
-- (Constitution §4.2), pour tout ce qui n'y passe pas : script de maintenance,
-- migration hâtive, correctif en psql. T-B1-05.
--
-- Deux écarts au SQL de S2 §5.2, retenus au plan validé (point 6) :
--
-- 1. **Le compte se fait sous verrou.** Le SQL de S2 comptait sans verrou : en
--    READ COMMITTED, deux transactions qui retirent chacune l'un des deux
--    derniers administrateurs comptent l'autre comme encore actif (son UPDATE
--    n'est pas commité), passent toutes les deux, et il n'en reste aucun. Ici
--    le trigger verrouille d'abord les administrateurs actifs, triés par id,
--    puis compte : la seconde attend la première et compte son état commité
--    (une fonction VOLATILE prend un instantané neuf à chaque requête).
--    L'application prend le même verrou, dans le même ordre, avant d'écrire :
--    pas d'interblocage sur le chemin applicatif. Deux chemins hors
--    application peuvent s'interbloquer ; PostgreSQL en abandonne un,
--    l'invariant tient.
--
-- 2. **Seul un administrateur ACTIF qui cesse de l'être déclenche la garde.**
--    S2 la déclenchait sur tout administrateur dont la ligne finit inactive,
--    y compris déjà inactif, et sur un simple renommage d'un admin désactivé.
--    Le nombre d'administrateurs actifs ne change que dans le cas retenu ici.
CREATE OR REPLACE FUNCTION prevent_last_admin_removal()
RETURNS TRIGGER AS $$
DECLARE
  remaining_admins INTEGER;
BEGIN
  IF NOT ('ROLE_ADMIN' = ANY(OLD.roles)
          AND OLD.is_active
          AND OLD.deleted_at IS NULL) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- Imbriqué et non joint par AND : sous DELETE, NEW n'existe pas, et
  -- PL/pgSQL ne garantit pas l'évaluation paresseuse d'un AND.
  IF TG_OP = 'UPDATE' THEN
    IF 'ROLE_ADMIN' = ANY(NEW.roles)
       AND NEW.is_active
       AND NEW.deleted_at IS NULL THEN
      RETURN NEW;
    END IF;
  END IF;

  PERFORM 1
    FROM users
    WHERE 'ROLE_ADMIN' = ANY(roles)
      AND is_active
      AND deleted_at IS NULL
    ORDER BY id
    FOR UPDATE;

  SELECT COUNT(*) INTO remaining_admins
    FROM users
    WHERE id <> OLD.id
      AND 'ROLE_ADMIN' = ANY(roles)
      AND is_active
      AND deleted_at IS NULL;

  IF remaining_admins = 0 THEN
    RAISE EXCEPTION 'Cannot remove or deactivate the last administrator';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_prevent_last_admin_removal
  BEFORE UPDATE OR DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION prevent_last_admin_removal();
