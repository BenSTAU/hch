import * as React from "react";

import { cn } from "@/lib/utils";

/// Liste déroulante NATIVE, habillée comme `Input` : même hauteur, même fond,
/// même bordure `border-input` (3,45:1, la garde RGAA de la primitive voisine).
///
/// Native plutôt que le `Select` de shadcn (Radix) : le contrôle du système est
/// étiqueté par `<label>`, soumis par le formulaire sans JavaScript, et ouvre le
/// sélecteur du téléphone sur mobile. Pour une poignée de valeurs, un
/// `combobox` à recâbler n'apporte rien. Écart au catalogue shadcn de
/// CLAUDE.md, déclaré en PR (T-B1-03).
function NativeSelect({ className, ...props }: React.ComponentProps<"select">) {
  return (
    <select
      data-slot="native-select"
      className={cn(
        "h-11 w-full min-w-0 rounded-none border border-input bg-secondary px-3 py-1 text-base transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm",
        className,
      )}
      {...props}
    />
  );
}

export { NativeSelect };
