/**
 * Run one command with a hard timeout that kills the whole process tree. Test runners
 * spawn workers, so killing only the parent leaves them running (CLAUDE.md section 7).
 * The child gets its own process group; on timeout, and after every run, the group is
 * killed. Input is never interactive.
 *
 * Children never see secrets (plan 6.8): pull request code runs in them, so API keys,
 * tokens and the GitHub OIDC request variables are removed from their environment. A team
 * that needs one, such as a private registry token for its setup command, lists it in
 * `passEnv`.
 */
import { spawn } from "node:child_process";

const SECRET_NAME =
  /^(?:ANTHROPIC_|OPENAI_|AWS_|AZURE_|GOOGLE_|GCP_|ACTIONS_ID_TOKEN_REQUEST_)|^(?:GITHUB_TOKEN|GH_TOKEN|NPM_TOKEN|NODE_AUTH_TOKEN|ACTIONS_RUNTIME_TOKEN)$|(?:SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIALS?|_KEY|APIKEY|PRIVATE_KEY)$/i;

let passEnv = new Set<string>();

/** Names to keep despite looking secret (config `passEnv`). Set once per run. */
export function setPassEnv(names: readonly string[]): void {
  passEnv = new Set(names);
}

/** A copy of `env` without secret-looking variables, except those listed in `passEnv`. */
export function scrubEnv(
  env: NodeJS.ProcessEnv,
  keep: ReadonlySet<string> = passEnv,
): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (keep.has(k) || !SECRET_NAME.test(k)) out[k] = v;
  return out;
}

export type RunResult = {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  durationMs: number;
};

export type RunOptions = {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs: number;
  maxOutput?: number;
};

function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // group already gone
  }
}

export function runCommand(command: string, args: string[], opts: RunOptions): Promise<RunResult> {
  const max = opts.maxOutput ?? 2 * 1024 * 1024;
  const started = performance.now();
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: opts.cwd,
      env: { ...scrubEnv(process.env), ...opts.env, CI: "true" },
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let spawnError: Error | null = null;
    child.stdout.on("data", (d: Buffer) => {
      if (stdout.length < max) stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d: Buffer) => {
      if (stderr.length < max) stderr += d.toString("utf8");
    });
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child.pid);
    }, opts.timeoutMs);
    child.on("error", (e) => {
      spawnError = e;
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      killGroup(child.pid); // leftover workers
      const err = spawnError;
      resolve({
        exitCode: code,
        signal,
        timedOut,
        stdout,
        stderr: err ? `${stderr}${err.message}` : stderr,
        durationMs: Math.round(performance.now() - started),
      });
    });
  });
}
