import { fileURLToPath } from "node:url";
import { config as loadEnvFile } from "dotenv";
import { defineConfig } from "vitest/config";

// Étage « vraie base » d'ADR-014 (`*.db.test.ts`) : ce que Prisma mocké ne
// prouve pas, le SQL réel et la concurrence. Hors de `pnpm test`, qui tourne
// sans base au pre-push et dans le job `test` ; lancé par `pnpm test:db`, en
// local contre la base de dev par le tunnel, en CI contre la base jetable du
// job `e2e`.
//
// `.env.local` est lu comme par `playwright.config.ts`. Une variable déjà
// posée (CI) n'est pas écrasée.
loadEnvFile({ path: ".env.local", quiet: true });
loadEnvFile({ path: ".env", quiet: true });

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // Même neutralisation de la garde de build que `vitest.config.mts`.
      "server-only": fileURLToPath(
        new URL("./src/test/server-only.stub.ts", import.meta.url),
      ),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.db.test.ts", "prisma/**/*.db.test.ts"],
    // Une seule base, partagée : les fichiers passent l'un après l'autre.
    fileParallelism: false,
  },
});
