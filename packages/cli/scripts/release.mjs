// Builds the publishable mutagate-cli package in packages/cli/release: one ESM file with
// @mutagate/core inlined, the prompts beside it, and only the runtime dependencies that
// cannot be bundled (TypeScript reads its lib files from its own folder; esbuild ships a
// native binary). Run after `npm run build`. Publishing is a separate, manual step.
import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = join(dirname(fileURLToPath(import.meta.url)), "..");
const core = join(cli, "..", "core");
const root = join(cli, "..", "..");
const out = join(cli, "release");
const read = (f) => JSON.parse(readFileSync(f, "utf8"));
const cliPkg = read(join(cli, "package.json"));
const corePkg = read(join(core, "package.json"));

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({
  entryPoints: [join(cli, "dist", "main.js")],
  outfile: join(out, "dist", "main.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: Object.keys(corePkg.dependencies),
  legalComments: "none",
  logLevel: "warning",
});
cpSync(join(core, "prompts"), join(out, "prompts"), { recursive: true });
cpSync(join(root, "README.md"), join(out, "README.md"));
cpSync(join(root, "LICENSE.md"), join(out, "LICENSE.md"));
const rest = { ...cliPkg };
delete rest.private;
delete rest.dependencies;
writeFileSync(
  join(out, "package.json"),
  JSON.stringify(
    {
      ...rest,
      files: ["dist", "prompts"],
      repository: { type: "git", url: "git+https://github.com/Aadharsh21/Mutagate.git" },
      keywords: ["mutation-testing", "testing", "pull-request", "github-action", "ci"],
      dependencies: corePkg.dependencies,
    },
    null,
    2,
  ) + "\n",
);
console.log(`Built ${out} (mutagate-cli ${cliPkg.version})`);
