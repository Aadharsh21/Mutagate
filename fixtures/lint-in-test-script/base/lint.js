// A stand-in linter that rejects ">=" anywhere in src. Mutagate runs vitest directly, so a
// mutant that only upsets this "linter" must never be reported as Killed.
import { readFileSync, readdirSync } from "node:fs";
for (const f of readdirSync("src")) if (readFileSync(`src/${f}`, "utf8").includes(">=")) process.exit(1);
