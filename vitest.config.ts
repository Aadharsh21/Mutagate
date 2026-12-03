import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "site/test/**/*.test.ts"],
    environment: "node",
    // Automated tests never call a real AI provider (plan section 22, rule 6).
    // Fail loudly if a test tries to reach the network through a provider key.
    env: { MUTAGATE_AI_PROVIDER: "fake" },
  },
});
