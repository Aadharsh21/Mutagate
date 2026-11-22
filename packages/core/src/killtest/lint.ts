/**
 * Check b and c of the kill-test loop (plan 6.7), before the test is ever run: no
 * network, no real clock, no unseeded randomness, no sleeping, and no mocking of the code
 * under test. Decided on the syntax tree of the proposed test, never on text matching.
 */
import { parse } from "@babel/parser";
import type { Node } from "@babel/types";
import { plugins } from "../target/targeter.js";
import { walk } from "../target/walk.js";

export type LintReason =
  | "does-not-parse"
  | "uses-network"
  | "uses-clock"
  | "uses-randomness"
  | "uses-sleep"
  | "mocks-code-under-test";

export type LintContext = {
  /** Path of the new test file, for the parser plugins. */
  path: string;
  /** How the test imports the code under test, e.g. "./cart.js". */
  sourceSpecifier: string;
  /** Names the code under test exports. */
  sourceExports: string[];
};

const NETWORK =
  /^(?:node:)?(?:http|https|http2|net|tls|dgram)$|^(?:axios|node-fetch|got|undici|ky|superagent|supertest)$/;
const CLOCK = new Set(["Date.now", "performance.now", "process.hrtime", "process.hrtime.bigint"]);
const RANDOM = new Set([
  "Math.random",
  "crypto.randomUUID",
  "crypto.getRandomValues",
  "crypto.randomBytes",
  "crypto.randomInt",
]);
const SLEEP = new Set([
  "setTimeout",
  "setInterval",
  "setImmediate",
  "globalThis.setTimeout",
  "sleep",
]);
const MOCKS = new Set([
  "vi.mock",
  "vi.doMock",
  "jest.mock",
  "jest.doMock",
  "jest.unstable_mockModule",
]);
const SPIES = new Set(["vi.spyOn", "jest.spyOn"]);

function path(n: Node): string | null {
  if (n.type === "Identifier") return n.name;
  if (n.type === "MemberExpression" && !n.computed && n.property.type === "Identifier") {
    const left = path(n.object);
    return left === null ? null : `${left}.${n.property.name}`;
  }
  return null;
}

const noExt = (s: string): string => s.replace(/\.[cm]?[jt]sx?$/, "");

export function lintTest(code: string, ctx: LintContext): LintReason | null {
  let ast;
  try {
    ast = parse(code, { sourceType: "unambiguous", plugins: plugins(ctx.path) });
  } catch {
    return "does-not-parse";
  }
  const exports = new Set(ctx.sourceExports);
  const isSource = (spec: string): boolean => noExt(spec) === noExt(ctx.sourceSpecifier);
  let found: LintReason | null = null;
  const flag = (r: LintReason): void => {
    found ??= r;
  };
  walk(ast.program, (n) => {
    if (n.type === "ImportDeclaration" && NETWORK.test(n.source.value)) flag("uses-network");
    if (n.type === "NewExpression" && path(n.callee) === "Date" && n.arguments.length === 0)
      flag("uses-clock");
    if (n.type !== "CallExpression") return undefined;
    const callee = path(n.callee);
    const first = n.arguments[0];
    const str = first?.type === "StringLiteral" ? first.value : null;
    if (callee === "require" && str !== null && NETWORK.test(str)) flag("uses-network");
    if (callee === "fetch" || callee === "globalThis.fetch") flag("uses-network");
    if (callee !== null && CLOCK.has(callee)) flag("uses-clock");
    if (callee !== null && RANDOM.has(callee)) flag("uses-randomness");
    if (callee !== null && SLEEP.has(callee)) flag("uses-sleep");
    if (callee !== null && MOCKS.has(callee) && str !== null && isSource(str))
      flag("mocks-code-under-test");
    const second = n.arguments[1];
    if (
      callee !== null &&
      SPIES.has(callee) &&
      second?.type === "StringLiteral" &&
      exports.has(second.value)
    )
      flag("mocks-code-under-test");
    return undefined;
  });
  return found;
}
