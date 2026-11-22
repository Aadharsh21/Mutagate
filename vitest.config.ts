import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Tests use the source, never a stale build of another workspace package.
  resolve: {
    alias: {
      "@mutagate/core": fileURLToPath(new URL("./packages/core/src/index.ts", import.meta.url)),
    },
  },
  test: {
    include: ["packages/*/test/**/*.test.ts", "site/test/**/*.test.ts"],
    environment: "node",
    // Automated tests never call a real AI provider (plan section 22, rule 6).
    // Fail loudly if a test tries to reach the network through a provider key.
    env: { MUTAGATE_AI_PROVIDER: "fake" },
  },
});
