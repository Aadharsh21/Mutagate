import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GIT_ENV } from "../../core/test/helpers/fixture-repo.js";
import { main } from "../src/cli.js";
import {
  COMMENT_WORKFLOW_FILE,
  configFor,
  detectSetup,
  type Setup,
  workflowFor,
  WORKFLOW_FILE,
} from "../src/init.js";

let dirs: string[] = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

function repo(files: Record<string, string>, branch = "main"): string {
  const dir = mkdtempSync(join(tmpdir(), "mutagate-init-"));
  dirs.push(dir);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  execFileSync("git", ["init", "-q", "-b", branch], { cwd: dir, env: GIT_ENV });
  execFileSync("git", ["commit", "-q", "--allow-empty", "-m", "x"], { cwd: dir, env: GIT_ENV });
  return dir;
}

async function run(dir: string): Promise<{ code: number; out: string }> {
  const out: string[] = [];
  const code = await main(["init", "--cwd", dir], {
    out: (s) => {
      out.push(s);
    },
    err: (s) => {
      out.push(s);
    },
  });
  return { code, out: out.join("\n") };
}

const pkg = (o: object): string => JSON.stringify(o);

describe("mutagate init", () => {
  it("writes config and both workflows from what the repository says", async () => {
    const dir = repo({
      "package.json": pkg({
        scripts: { build: "tsc", test: "vitest" },
        devDependencies: { vitest: "^4" },
      }),
      "package-lock.json": "{}",
      ".nvmrc": "24\n",
    });
    const r = await run(dir);
    expect(r.code).toBe(0);
    expect(r.out).toContain(`Wrote ${WORKFLOW_FILE}`);
    expect(JSON.parse(readFileSync(join(dir, "mutagate.config.json"), "utf8"))).toEqual({
      base: "main",
      runner: "vitest",
    });
    const wf = readFileSync(join(dir, WORKFLOW_FILE), "utf8");
    expect(wf).toContain("fetch-depth: 0");
    expect(wf).toContain("node-version-file: .nvmrc");
    expect(wf).toContain("cache: npm");
    expect(wf).toContain("- run: npm ci\n      - run: npm run build\n      - name: Mutagate");
    expect(wf).not.toMatch(/^\s*pull_request_target\s*:/m); // only named in a comment
    const cw = readFileSync(join(dir, COMMENT_WORKFLOW_FILE), "utf8");
    expect(cw).toContain("workflow_run");
    expect(cw).toContain("pull-requests: write");
    // A run cancelled by a newer push uploads no report: posting would fail, so skip it.
    expect(cw).toContain("github.event.workflow_run.conclusion != 'cancelled'");
    expect(cw).toContain("github.event.workflow_run.conclusion != 'skipped'");
    expect(r.out).toContain("paste this step");
    expect(r.out).toContain('build with "npm run build"');
    expect(r.out).not.toContain("no build script");
    expect(wf).toContain("uses: Aadharsh21/Mutagate@v0\n");
    expect(cw).toContain("uses: Aadharsh21/Mutagate/comment@v0\n");
  });

  it("says when there is no build script, and defaults to Node 24", async () => {
    const dir = repo({ "package.json": pkg({ devDependencies: { vitest: "1" } }) });
    const r = await run(dir);
    expect(r.out).toContain(", no build script,");
    expect(r.out).not.toContain("build with");
    const wf = readFileSync(join(dir, WORKFLOW_FILE), "utf8");
    expect(wf).toContain("node-version: 24\n");
    expect(wf).not.toContain("run build");
  });

  it("writes the config with two-space indents and one final newline", () => {
    const base: Omit<Setup, "runner" | "base"> = {
      manager: "npm",
      install: "npm ci",
      build: null,
      nodeVersionFile: null,
      notes: [],
    };
    expect(configFor({ ...base, runner: "jest", base: "dev" })).toBe(
      '{\n  "base": "dev",\n  "runner": "jest"\n}\n',
    );
    expect(configFor({ ...base, runner: null, base: "main" })).toBe('{\n  "base": "main"\n}\n');
    expect(workflowFor({ ...base, runner: null, base: "main" })).not.toContain("corepack");
  });

  it("takes the base from origin's HEAD when the default branch is not main", () => {
    const upstream = repo({ "package.json": pkg({ devDependencies: { vitest: "1" } }) }, "develop");
    const clone = mkdtempSync(join(tmpdir(), "mutagate-init-clone-"));
    dirs.push(clone);
    execFileSync("git", ["clone", "-q", upstream, clone], { env: GIT_ENV });
    expect(detectSetup(clone).base).toBe("develop");
  });

  it("tells a bun user to replace the install step", () => {
    const s = detectSetup(
      repo({ "package.json": pkg({ devDependencies: { vitest: "1" } }), "bun.lock": "" }),
    );
    expect(s.notes.join(" ")).toContain("bun is not set up by the workflow");
    expect(s.manager).toBe("npm");
  });

  it("never overwrites, and says which files it kept", async () => {
    const dir = repo({
      "package.json": pkg({ devDependencies: { jest: "^30" } }),
      "mutagate.config.json": '{"base":"develop"}\n',
    });
    const r = await run(dir);
    expect(r.out).toContain("Kept mutagate.config.json");
    expect(readFileSync(join(dir, "mutagate.config.json"), "utf8")).toBe('{"base":"develop"}\n');
    const again = await run(dir);
    expect(again.out).not.toContain("Wrote");
  });

  it("detects pnpm and yarn, the master branch, and says what it could not tell", () => {
    const p = detectSetup(repo({ "package.json": pkg({}), "pnpm-lock.yaml": "" }, "master"));
    expect(p).toMatchObject({
      manager: "pnpm",
      install: "pnpm install --frozen-lockfile",
      base: "master",
      runner: null,
      build: null,
    });
    expect(p.notes.join(" ")).toContain('set "runner"');
    const y = detectSetup(
      repo({
        "package.json": pkg({ devDependencies: { jest: "1" } }),
        "yarn.lock": "",
        ".yarnrc.yml": "",
      }),
    );
    expect(y).toMatchObject({
      manager: "yarn",
      install: "yarn install --immutable",
      runner: "jest",
    });
    const none = detectSetup(repo({ "package.json": pkg({ devDependencies: { vitest: "1" } }) }));
    expect(none.install).toBe("npm install");
    expect(none.notes.join(" ")).toContain("No lockfile");
  });

  it("the pnpm workflow enables corepack before installing", async () => {
    const dir = repo({
      "package.json": pkg({ devDependencies: { vitest: "1" } }),
      "pnpm-lock.yaml": "",
    });
    await run(dir);
    const wf = readFileSync(join(dir, WORKFLOW_FILE), "utf8");
    expect(wf).toContain("- run: corepack enable\n      - run: pnpm install --frozen-lockfile");
    expect(wf).not.toContain("cache: npm");
  });

  // actionlint checks workflow syntax and expressions; CI installs it, laptops may not.
  const actionlint = spawnSync("actionlint", ["-version"]).status === 0;
  it.skipIf(!actionlint)("the written workflows pass actionlint", async () => {
    const dir = repo({
      "package.json": pkg({ scripts: { build: "tsc" }, devDependencies: { vitest: "1" } }),
      "pnpm-lock.yaml": "",
    });
    await run(dir);
    const r = spawnSync("actionlint", [WORKFLOW_FILE, COMMENT_WORKFLOW_FILE], {
      cwd: dir,
      encoding: "utf8",
    });
    expect(r.stdout + r.stderr).toBe("");
    expect(r.status).toBe(0);
  });
});
