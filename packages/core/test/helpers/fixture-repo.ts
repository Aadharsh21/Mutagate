import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@t",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@t",
  GIT_CONFIG_GLOBAL: devNull,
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
    execFileSync("git", args, { cwd: dir, env: ENV, stdio: "ignore" });
  };
  cpSync(join(root, name, "base"), dir, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir, env: ENV });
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
