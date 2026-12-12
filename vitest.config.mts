import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Next.js supplies this marker during app builds; tests run outside Next.js.
export default defineConfig({
  resolve: {
    alias: {
      "server-only": fileURLToPath(new URL("./node_modules/next/dist/compiled/server-only/empty.js", import.meta.url)),
    },
  },
});
