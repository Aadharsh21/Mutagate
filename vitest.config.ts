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
    // Automated tests never call a real AI provider (CLAUDE.md section 8). An empty key
    // turns the real provider off even on a machine that has ANTHROPIC_API_KEY set.
    env: { ANTHROPIC_API_KEY: "" },
  },
});
