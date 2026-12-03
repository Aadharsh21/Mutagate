import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Prompt evaluation only (eval/*.eval.ts). Calls a real model, so it is never part of
// `npm test`; see eval/prompt.eval.ts.
export default defineConfig({
  resolve: {
    alias: {
      "@mutagate/core": fileURLToPath(new URL("./packages/core/src/index.ts", import.meta.url)),
    },
  },
  test: { include: ["eval/**/*.eval.ts"], environment: "node" },
});
