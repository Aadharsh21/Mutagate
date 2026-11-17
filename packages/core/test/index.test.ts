import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TOOL_NAME, TOOL_VERSION, toolInfo } from "../src/index.js";

describe("toolInfo", () => {
  it("reports the tool name used in every report", () => {
    expect(toolInfo()).toEqual({ name: "mutagate", version: TOOL_VERSION });
    expect(TOOL_NAME).toBe("mutagate");
  });

  it("keeps TOOL_VERSION in step with the package version", () => {
    const pkgUrl = new URL("../package.json", import.meta.url);
    const pkg = JSON.parse(readFileSync(pkgUrl, "utf8")) as { version: string };
    expect(TOOL_VERSION).toBe(pkg.version);
  });
});
