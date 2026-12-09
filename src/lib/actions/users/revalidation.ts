import { revalidatePath } from "next/cache";

import { CHEMIN_ADMIN_UTILISATEURS } from "@/lib/routes";

/// ⚠️ Hors des fichiers `"use server"`, qui n'exportent que des fonctions
/// asynchrones.
///
/// La liste et les fiches seulement : un changement de rôle ou d'activité
/// prend effet à la requête suivante du compte concerné parce que le compte
/// est relu en base à chaque requête (`src/lib/auth/dal.ts`), pas par une
/// invalidation de cache.
export function revalidationUtilisateurs(): void {
  revalidatePath(CHEMIN_ADMIN_UTILISATEURS, "layout");
}
