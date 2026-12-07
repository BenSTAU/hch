import * as React from "react";
import { cn } from "@/lib/utils";

/// ⚠️ **Écart assumé avec la primitive shadcn** : le conteneur reçoit
/// `tabIndex={0}` et `role="group"`. Sans eux, un tableau qui déborde en
/// largeur n'est pas défilable au clavier seul (WCAG 2.1.1, niveau A), et le
/// dépôt vise RGAA A sur toute l'application. Relevé par l'agent testeur sur
/// T-B1-01 (A1).
function Table({ className, ...props }: React.ComponentProps<"table">) {
  return (
    <div
      data-slot="table-container"
      className="relative w-full overflow-x-auto focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      tabIndex={0}
      // `group` et non `region` : `region` exige un nom accessible, que ce
      // conteneur n'a pas à porter puisque le `<caption>` du tableau nomme
      // déjà le contenu.
      role="group"
    >
      <table
        data-slot="table"
        className={cn("w-full caption-bottom text-sm", className)}
        {...props}
      />
    </div>
  );
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("[&_tr]:border-b", className)}
      {...props}
    />
  );
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  );
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "border-t bg-muted/50 font-medium [&>tr]:last:border-b-0",
        className,
      )}
      {...props}
    />
  );
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
        className,
      )}
      {...props}
    />
  );
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-10 px-2 text-left align-middle font-medium whitespace-nowrap text-foreground [&:has([role=checkbox])]:pr-0",
        className,
      )}
      {...props}
    />
  );
}

/// ⚠️ **Écart assumé avec la primitive shadcn** : pas de `whitespace-nowrap`
/// ici. `white-space` est héritée, donc le posé sur la cellule gagnait contre
/// la largeur maximale d'un paragraphe placé dedans, et une cellule de texte
/// long étirait le tableau en poussant ses voisines. Les colonnes courtes
/// (durée, prix, montant) reposent le refus au cas par cas ; `TableHead` le
/// garde, le libellé de tri ne se casse jamais. Arbitré à la revue T-B1-02.
function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "p-2 align-middle [&:has([role=checkbox])]:pr-0",
        className,
      )}
      {...props}
    />
  );
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-4 text-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
};
