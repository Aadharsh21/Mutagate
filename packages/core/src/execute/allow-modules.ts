/**
 * In a work directory node_modules is a link to the repository's own, so the real path of a
 * package is outside the folder Vite takes for the project. Vite up to 7 then refuses files
 * imported with `?raw`, `?url` or `?worker` in a browser-like test environment ("Denied ID"),
 * though the same test passes in the repository. This adds the folders the links lead to to
 * Vite's `server.fs.allow`, in every project of the run.
 *
 * It is a reporter because that is the one way to reach the running Vitest from its command line,
 * whatever config the repository has (`Reporter.onInit` in the types of `vitest/node`).
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const SOURCE = `import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";

const folders = [];
for (let d = process.cwd(); ; d = dirname(d)) {
  try {
    folders.push(dirname(realpathSync(join(d, "node_modules"))).replaceAll("\\\\", "/"));
  } catch {
    // no node_modules here
  }
  if (dirname(d) === d) break;
}

export default class {
  onInit(vitest) {
    for (const p of [vitest, ...(vitest.projects ?? [])])
      (p.vite ?? p.server)?.config?.server?.fs?.allow?.push(...folders);
  }
}
`;

/** Write the reporter into `dir` and return its path, with "/" as Vite wants it. */
export function allowModulesReporter(dir: string): string {
  const file = join(dir, "allow-modules.mjs");
  writeFileSync(file, SOURCE);
  return file.replaceAll("\\", "/");
}
