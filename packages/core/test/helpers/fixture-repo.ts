import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
/**
 * An empty global git config, so the developer's own settings never change a fixture. A
 * real empty file, because Git for Windows cannot open the null device as a config file.
 */
export const EMPTY_GIT_CONFIG = join(mkdtempSync(join(tmpdir(), "mutagate-gitcfg-")), "config");
writeFileSync(EMPTY_GIT_CONFIG, "");

/** Environment for git in tests: fixed identity, no global or system config. */
export const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@t",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@t",
  GIT_CONFIG_GLOBAL: EMPTY_GIT_CONFIG,
  GIT_CONFIG_NOSYSTEM: "1",
};

/** Build a git repository from fixtures/<name>: base commit on main, head commit on feat. */
export function fixtureRepo(
  name: string,
  root: string = join(ROOT, "fixtures"),
): { dir: string; dispose: () => void } {
  const parent = mkdtempSync(join(tmpdir(), `mutagate-fx-${name}-`));
  const dir = join(parent, "repo");
  const git = (...args: string[]): void => {
    execFileSync("git", args, { cwd: dir, env: GIT_ENV, stdio: "ignore" });
  };
  cpSync(join(root, name, "base"), dir, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir, env: GIT_ENV });
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  git("checkout", "-q", "-b", "feat");
  cpSync(join(root, name, "head"), dir, { recursive: true });
  git("add", "-A");
  git("commit", "-q", "-m", "head");
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "junction");
  return {
    dir,
    dispose: () => {
      rmSync(parent, { recursive: true, force: true });
    },
  };
}
