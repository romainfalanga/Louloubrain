import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig({
  plugins: [react(), cloudflare({ viteEnvironment: { name: "worker" } })],
  environments: {
    worker: { build: { sourcemap: true } },
  },
  build: {
    target: "es2022",
    // Aucun fichier n'est glissé dans le code sous forme de data: URI : la politique de sécurité du site peut rester stricte.
    assetsInlineLimit: 0,
  },
});
