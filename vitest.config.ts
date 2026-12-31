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
    include: ["packages/*/test/**/*.test.ts", "site/test/**/*.test.{ts,tsx}"],
    environment: "node",
    // Automated tests never call a real AI provider (CLAUDE.md section 8). An empty key
    // turns the real provider off even on a machine that has ANTHROPIC_API_KEY set.
    env: { ANTHROPIC_API_KEY: "" },
    // Off by default so test runs stay fast; CI runs `npm run test:coverage` (plan Phase 5b G).
    coverage: {
      provider: "v8",
      include: ["packages/*/src/**/*.ts"],
      reporter: ["text-summary", "json-summary"],
      thresholds: {
        lines: 90,
        // The detectors decide what a report says about whole files, so they get their own floor.
        "packages/core/src/detect/**": { lines: 90 },
      },
    },
  },
});
