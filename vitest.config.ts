import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        // Fonctions pures partagées par le navigateur et le serveur.
        test: { name: "unit", include: ["tests/unit/**/*.test.ts"], environment: "node" },
      },
      {
        // L'API complète, exécutée dans le même moteur que Cloudflare en production.
        plugins: [
          cloudflareTest({
            wrangler: { configPath: "./wrangler.jsonc" },
            miniflare: { bindings: { SETUP_TOKEN: "jeton-de-test" } },
          }),
        ],
        test: { name: "api", include: ["tests/api/**/*.test.ts"] },
      },
    ],
  },
});
