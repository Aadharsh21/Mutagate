import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCommand, scrubEnv, setPassEnv } from "../src/execute/process.js";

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

describe("runCommand", () => {
  it("returns exit code and output", async () => {
    const r = await runCommand("sh", ["-c", "echo out; echo err >&2; exit 3"], {
      cwd: tmpdir(),
      timeoutMs: 5000,
    });
    expect(r).toMatchObject({ exitCode: 3, timedOut: false, stdout: "out\n", stderr: "err\n" });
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
    const r = await runCommand("sh", ["-c", "echo $CI"], { cwd: tmpdir(), timeoutMs: 5000 });
    expect(r.stdout).toBe("true\n");
  });

  it("kills the whole process tree on timeout, including grandchildren", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mutagate-proc-"));
    dirs.push(dir);
    const pidFile = join(dir, "pid");
    const r = await runCommand("sh", ["-c", `sleep 30 & echo $! > ${pidFile}; wait`], {
      cwd: dir,
      timeoutMs: 500,
    });
    expect(r.timedOut).toBe(true);
    const grandchild = Number(readFileSync(pidFile, "utf8"));
    await new Promise((res) => setTimeout(res, 100));
    expect(alive(grandchild)).toBe(false);
  });

  it("kills workers left behind after a normal exit", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mutagate-proc-"));
    dirs.push(dir);
    const pidFile = join(dir, "pid");
    // The background sleep keeps stdout open, so close it explicitly to let "close" fire.
    const r = await runCommand(
      "sh",
      ["-c", `sleep 30 >/dev/null 2>&1 & echo $! > ${pidFile}; exit 0`],
      { cwd: dir, timeoutMs: 5000 },
    );
    expect(r.exitCode).toBe(0);
    const grandchild = Number(readFileSync(pidFile, "utf8"));
    await new Promise((res) => setTimeout(res, 100));
    expect(alive(grandchild)).toBe(false);
  });

  it("reports a missing command instead of throwing", async () => {
    const r = await runCommand("definitely-not-a-command-xyz", [], {
      cwd: tmpdir(),
      timeoutMs: 5000,
    });
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toMatch(/ENOENT/);
  });

  it("does not leave the test process's own group affected", () => {
    expect(execFileSync("sh", ["-c", "echo ok"], { encoding: "utf8" })).toBe("ok\n");
  });
});
