/**
 * `mutagate init`: the config and the two workflows (plan Phase 5), from what the
 * repository already says: lockfile, Node version file, build script, test runner,
 * default branch. Never overwrites a file; says what it wrote, kept and guessed.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CONFIG_FILE, detectRunner } from "@mutagate/core";

/** The ref users pin; moved to each 0.x release. */
export const ACTION_REF = "Aadharsh21/Mutagate@v0";
export const COMMENT_ACTION_REF = "Aadharsh21/Mutagate/comment@v0";
export const WORKFLOW_FILE = ".github/workflows/mutagate.yml";
export const COMMENT_WORKFLOW_FILE = ".github/workflows/mutagate-comment.yml";

type Pkg = {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

export type Setup = {
  manager: "npm" | "pnpm" | "yarn";
  install: string;
  build: string | null;
  nodeVersionFile: string | null;
  runner: "vitest" | "jest" | null;
  base: string;
  /** Things the user should check, in plain words. */
  notes: string[];
};

function defaultBranch(root: string): string | null {
  const git = (...args: string[]): string | null => {
    try {
      return execFileSync("git", args, {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    } catch {
      return null;
    }
  };
  const head = git("symbolic-ref", "--short", "refs/remotes/origin/HEAD");
  if (head?.startsWith("origin/")) return head.slice("origin/".length);
  for (const b of ["main", "master"])
    if (git("rev-parse", "--verify", "--quiet", `refs/heads/${b}`) !== null) return b;
  return null;
}

export function detectSetup(root: string): Setup {
  const notes: string[] = [];
  const pkgFile = join(root, "package.json");
  const pkg: Pkg = existsSync(pkgFile) ? (JSON.parse(readFileSync(pkgFile, "utf8")) as Pkg) : {};
  if (!existsSync(pkgFile))
    notes.push("No package.json here: run init in the folder that holds it.");
  const has = (f: string): boolean => existsSync(join(root, f));
  let manager: Setup["manager"] = "npm";
  let install = has("package-lock.json") ? "npm ci" : "npm install";
  if (has("pnpm-lock.yaml")) {
    manager = "pnpm";
    install = "pnpm install --frozen-lockfile";
  } else if (has("yarn.lock")) {
    manager = "yarn";
    install = has(".yarnrc.yml") ? "yarn install --immutable" : "yarn install --frozen-lockfile";
  } else if (has("bun.lock") || has("bun.lockb")) {
    notes.push("bun is not set up by the workflow: replace the install step with your own.");
  } else if (!has("package-lock.json")) {
    notes.push("No lockfile found, so the workflow runs npm install.");
  }
  const build = pkg.scripts?.build ? `${manager} run build` : null;
  const nodeVersionFile = [".nvmrc", ".node-version"].find(has) ?? null;
  const kind = detectRunner(pkg);
  const runner = kind === "command" ? null : kind;
  if (!runner)
    notes.push(
      'No vitest or jest in package.json: set "runner" in mutagate.config.json (Mutagate runs Vitest and Jest).',
    );
  const branch = defaultBranch(root);
  if (!branch)
    notes.push('Could not tell the default branch: check "base" in mutagate.config.json.');
  return { manager, install, build, nodeVersionFile, runner, base: branch ?? "main", notes };
}

export function configFor(s: Setup): string {
  return (
    JSON.stringify({ base: s.base, ...(s.runner ? { runner: s.runner } : {}) }, null, 2) + "\n"
  );
}

/** The Mutagate step alone, for pasting into a job that already installs and builds. */
export function stepFor(): string {
  return `      - name: Mutagate
        uses: ${ACTION_REF}
        with:
          # Optional: AI-written bugs and generated tests. Rule mutants run without it.
          anthropic-api-key: \${{ secrets.ANTHROPIC_API_KEY }}
`;
}

export function workflowFor(s: Setup): string {
  const node = s.nodeVersionFile
    ? `          node-version-file: ${s.nodeVersionFile}`
    : "          node-version: 24";
  const cache = s.manager === "npm" ? "\n          cache: npm" : "";
  const corepack = s.manager === "npm" ? "" : "      - run: corepack enable\n";
  const build = s.build ? `      - run: ${s.build}\n` : "";
  return `name: Mutagate

# Plants small bugs in the lines a pull request changed and reports the ones the tests
# miss. pull_request, never pull_request_target: fork pull requests get no secrets, so
# they run rule mutants only. The comment is posted by ${COMMENT_WORKFLOW_FILE}.
# You can also move the Mutagate step into the job that already runs your tests.
on:
  pull_request:

permissions:
  contents: read

concurrency:
  group: mutagate-\${{ github.head_ref }}
  cancel-in-progress: true

jobs:
  mutagate:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v7
        with:
${node}${cache}
${corepack}      - run: ${s.install}
${build}${stepFor()}`;
}

export function commentWorkflow(): string {
  return `name: Mutagate comment

# Posts the Mutagate comment after the Mutagate workflow finishes. It never runs the pull
# request's code, so it may hold write permission, also for fork pull requests. GitHub
# starts it only once this file is on the default branch.
on:
  workflow_run:
    workflows: [Mutagate]
    types: [completed]

permissions:
  actions: read
  pull-requests: write

jobs:
  comment:
    # A run cancelled by a newer push uploaded no report; that push's own run will comment.
    if: >-
      github.event.workflow_run.event == 'pull_request' &&
      github.event.workflow_run.conclusion != 'cancelled' &&
      github.event.workflow_run.conclusion != 'skipped'
    runs-on: ubuntu-latest
    steps:
      - uses: ${COMMENT_ACTION_REF}
`;
}

export type InitResult = { written: string[]; kept: string[]; setup: Setup };

export function init(root: string): InitResult {
  const setup = detectSetup(root);
  const files: [string, string][] = [
    [CONFIG_FILE, configFor(setup)],
    [WORKFLOW_FILE, workflowFor(setup)],
    [COMMENT_WORKFLOW_FILE, commentWorkflow()],
  ];
  const written: string[] = [];
  const kept: string[] = [];
  for (const [rel, text] of files) {
    const file = join(root, rel);
    if (existsSync(file)) {
      kept.push(rel);
      continue;
    }
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    written.push(rel);
  }
  return { written, kept, setup };
}
