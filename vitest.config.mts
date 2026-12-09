import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // `import 'server-only'` est une garde de build : le paquet expose un
      // module vide sous la condition `react-server`, et un module qui LÈVE
      // partout ailleurs. Vitest n'est ni l'un ni l'autre, il tombe donc sur
      // la version qui lève, et tout module marqué server-only devient
      // intestable : DAL, session, requêtes Prisma, soit exactement le code
      // de sécurité qu'on doit couvrir.
      //
      // On neutralise la garde ICI, dans le runner, sans toucher aux modules.
      // La protection réelle reste entière : c'est `next build` qui refuse un
      // import server-only depuis un Client Component, pas Vitest.
      "server-only": fileURLToPath(
        new URL("./src/test/server-only.stub.ts", import.meta.url),
      ),
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    // Tests co-localisés à côté du module. `tests/` est réservé aux golden
    // paths Playwright, montés en T-J0-09 ; Vitest ne doit pas les ramasser.
    include: ["src/**/*.test.{ts,tsx}"],
    // L'étage « vraie base » (`*.db.test.ts`) a sa propre configuration et
    // sa commande, `pnpm test:db` : ici, sans base, il serait rouge partout.
    exclude: [...configDefaults.exclude, "src/**/*.db.test.ts"],
    // `pnpm test:coverage`. Cibles indicatives d'ADR-014 : ~70 % des lignes,
    // ~60 % des branches, sans seuil bloquant (cf. ADR-014 §Stack). Périmètre
    // identique à la mesure du 2026-08-16, pour que les chiffres se comparent.
    // Les composants serveur asynchrones y comptent à 0 : seul l'E2E les déroule.
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/mocks/**", "**/*.d.ts"],
      reporter: ["text-summary", "json-summary", "html"],
    },
  },
});
