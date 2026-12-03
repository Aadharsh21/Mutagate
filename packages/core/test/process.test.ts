import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCommand, runShell, scrubEnv, setPassEnv } from "../src/execute/process.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A killed process can linger as a zombie until its new parent reaps it; that is not alive. */
function alive(pid: number): boolean {
  try {
    const state = readFileSync(`/proc/${String(pid)}/stat`, "utf8").split(" ")[2];
    return state !== "Z" && state !== "X";
  } catch {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }
}

const NODE = process.execPath;
/** A Node script that starts a 30-second grandchild, writes its pid, then runs `then`. */
const spawner = (pidFile: string, then: string): string =>
  `const c = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(c.pid));
${then}`;

describe("runCommand", () => {
  it("returns exit code and output", async () => {
    const r = await runCommand(
      NODE,
      ["-e", 'process.stdout.write("out\\n"); process.stderr.write("err\\n"); process.exit(3)'],
      { cwd: tmpdir(), timeoutMs: 5000 },
    );
    expect(r).toMatchObject({ exitCode: 3, timedOut: false, stdout: "out\n", stderr: "err\n" });
  });

  it("runs a command line through the platform shell", async () => {
    const r = await runShell('node -e "console.log(1 + 1)"', { cwd: tmpdir(), timeoutMs: 10_000 });
    expect(r.exitCode).toBe(0);
    expect(r.stdout.trim()).toBe("2");
  });

  it("never passes secrets to the child, unless listed in passEnv", async () => {
    const fake = {
      ANTHROPIC_API_KEY: "sk-ant-fake",
      GITHUB_TOKEN: "ghs_fake",
      ACTIONS_ID_TOKEN_REQUEST_URL: "https://oidc",
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: "x",
      NPM_TOKEN: "npm_fake",
      STRIPE_SECRET: "s",
      MY_SERVICE_API_KEY: "k",
      DB_PASSWORD: "p",
    };
    Object.assign(process.env, fake);
    try {
      const show = "process.stdout.write(JSON.stringify(Object.keys(process.env).sort()))";
      const r = await runCommand(process.execPath, ["-e", show], {
        cwd: tmpdir(),
        timeoutMs: 10_000,
      });
      const seen = JSON.parse(r.stdout) as string[];
      for (const k of Object.keys(fake)) expect(seen).not.toContain(k);
      expect(seen).toContain("PATH");
      setPassEnv(["NPM_TOKEN"]);
      const r2 = await runCommand(process.execPath, ["-e", show], {
        cwd: tmpdir(),
        timeoutMs: 10_000,
      });
      expect(JSON.parse(r2.stdout)).toContain("NPM_TOKEN");
    } finally {
      setPassEnv([]);
      for (const k of Object.keys(fake)) Reflect.deleteProperty(process.env, k);
    }
  });

  it("keeps ordinary variables", () => {
    expect(
      scrubEnv({ PATH: "/bin", HOME: "/h", NODE_ENV: "test", KEYBOARD: "us", TOKENIZER: "x" }),
    ).toEqual({
      PATH: "/bin",
      HOME: "/h",
      NODE_ENV: "test",
      KEYBOARD: "us",
      TOKENIZER: "x",
    });
  });

  it("sets CI=true so runners never start watch mode", async () => {
    const r = await runCommand(NODE, ["-e", "process.stdout.write(String(process.env.CI))"], {
      cwd: tmpdir(),
      timeoutMs: 5000,
    });
    expect(r.stdout).toBe("true");
  });

  it("kills the whole process tree on timeout, including grandchildren", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mutagate-proc-"));
    dirs.push(dir);
    const pidFile = join(dir, "pid");
    const r = await runCommand(NODE, ["-e", spawner(pidFile, "setInterval(() => {}, 1000);")], {
      cwd: dir,
      timeoutMs: 1500,
    });
    expect(r.timedOut).toBe(true);
    const grandchild = Number(readFileSync(pidFile, "utf8"));
    await new Promise((res) => setTimeout(res, 100));
    expect(alive(grandchild)).toBe(false);
  });

  // POSIX only: the child leads a process group that outlives it. Windows has no groups, and
  // taskkill cannot walk the tree of a parent that has already exited (docs/research-log.md).
  it.skipIf(process.platform === "win32")(
    "kills workers left behind after a normal exit",
    async () => {
      const dir = mkdtempSync(join(tmpdir(), "mutagate-proc-"));
      dirs.push(dir);
      const pidFile = join(dir, "pid");
      // The grandchild's stdio is ignored, so the parent's pipes close when it exits.
      const r = await runCommand(NODE, ["-e", spawner(pidFile, "process.exit(0);")], {
        cwd: dir,
        timeoutMs: 5000,
      });
      expect(r.exitCode).toBe(0);
      const grandchild = Number(readFileSync(pidFile, "utf8"));
      await new Promise((res) => setTimeout(res, 100));
      expect(alive(grandchild)).toBe(false);
    },
  );

  it("reports a missing command instead of throwing", async () => {
    const r = await runCommand("definitely-not-a-command-xyz", [], {
      cwd: tmpdir(),
      timeoutMs: 5000,
    });
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toMatch(/ENOENT/);
  });

  it("does not leave the test process's own group affected", () => {
    expect(execFileSync(NODE, ["-e", "process.stdout.write('ok')"], { encoding: "utf8" })).toBe(
      "ok",
    );
  });
});
