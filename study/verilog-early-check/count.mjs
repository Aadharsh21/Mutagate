// Prints how many bugs can be planted on the changed lines. Runs no testbench.
import { join } from "node:path";
import { mutantsOf, readFileSync } from "./lib.mjs";
const { root, lines } = JSON.parse(readFileSync(process.argv[2], "utf8"));
let n = 0;
for (const [f, r] of Object.entries(lines)) n += mutantsOf(join(root, f), readFileSync(join(root, f), "utf8"), r).ms.length;
console.log(n);
