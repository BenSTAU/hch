import * as React from "react";

import { cn } from "@/lib/utils";

/// Champ de saisie aligné sur la maquette **C6** au portage T-V3-02 : bloc
/// PLEIN, `h-11`, **angles droits**. Le défaut shadcn (`h-8`, fond transparent,
/// `rounded-xl`) donnait un champ deux fois plus bas, sans matière et arrondi
/// comme un bouton. Les angles sont un DEFAULT depuis l'amendement ADR-012 §D4
/// du 2026-08-09 et la maquette fait foi : aucun écart à déclarer de ce côté.
///
/// **`border-input` sur les quatre côtés, et c'est la garde RGAA.** Le token
/// `--input` (#7a8a85) est calibré pour le 3:1 du critère RGAA 3.2 / WCAG
/// 1.4.11, mesuré 3,45:1 contre le fond de page. La primitive a porté
/// `border-transparent` du 2026-08-08 au 2026-11-10, en faveur de la maquette
/// et au prix d'une non-conformité déclarée ; arbitrage **renversé** à la revue
/// T-B1-02 sur retour d'usage, ADR-012 §D4 amendé le 2026-11-10.
///
/// ⚠️ Ne pas revenir à `transparent` sans toucher à `/accessibilite` : la
/// déclaration RGAA de T-V3-12 énumère les non-conformités du produit, et
/// `tests/e2e/pages-legales.spec.ts` lie désormais le contraste mesuré à ce
/// qu'elle publie, dans les deux sens.
///
/// La primitive est partagée : la connexion (T-J0-04) reprend la même forme,
/// c'est voulu, les deux vues appartiennent au même écran C6. `Textarea` porte
/// `border-input` depuis toujours, les deux sont désormais alignés.
function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "h-11 w-full min-w-0 rounded-none border border-input bg-secondary px-3 py-1 text-base transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
