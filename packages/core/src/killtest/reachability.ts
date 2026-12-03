/**
 * Reachability (plan 6.7, before any kill-test call): can a short unit test reach this
 * survivor? Decided from the syntax tree and imports, never by a model. Phase 0 found most
 * real gaps out of reach of a short test, so asking a model there mostly burns budget.
 *
 * Narrower than the plan's first wording ("the module imports no UI renderer, database or
 * network client"): the check looks at what the enclosing declaration actually uses, so a
 * pure helper in a component file or a database module is still testable.
 */
import type { Node } from "@babel/types";
import type { SuspectedReason } from "../report/report.js";
import type { Target } from "../target/targeter.js";
import { walk } from "../target/walk.js";

export type Reachability =
  | { reachable: true; via: string[] }
  | {
      reachable: false;
      reason: Extract<SuspectedReason, "needs-ui-render" | "needs-external" | "internal-only">;
      detail: string;
    };

const UI_MODULES =
  /^(?:react|react-dom|preact|vue|svelte|solid-js|ink|@emotion\/|styled-components|@mui\/|@chakra-ui\/)/;
const EXTERNAL_MODULES =
  /^(?:node:)?(?:http|https|http2|net|tls|dgram)$|^(?:pg|mysql2?|mongodb|mongoose|@prisma\/client|redis|ioredis|sqlite3|better-sqlite3|knex|sequelize|typeorm|drizzle-orm|axios|node-fetch|got|undici|ky|superagent|@aws-sdk\/|@google-cloud\/|firebase|@supabase\/)/;

type Decl = {
  name: string;
  start: number;
  end: number;
  node: Node;
  refs: Set<string>;
  jsxOrHooks: boolean;
  fetches: boolean;
};

function memberPath(n: Node): string | null {
  if (n.type === "Identifier") return n.name;
  if (n.type === "MemberExpression" && !n.computed && n.property.type === "Identifier") {
    const left = memberPath(n.object);
    return left === null ? null : `${left}.${n.property.name}`;
  }
  return null;
}

function scan(node: Node): Pick<Decl, "refs" | "jsxOrHooks" | "fetches"> {
  const refs = new Set<string>();
  let jsxOrHooks = false;
  let fetches = false;
  walk(node, (n) => {
    if (n.type === "Identifier") refs.add(n.name);
    else if (n.type === "JSXElement" || n.type === "JSXFragment") jsxOrHooks = true;
    else if (n.type === "CallExpression") {
      const callee = memberPath(n.callee);
      if (callee !== null && /^(?:React\.)?use[A-Z]\w*$/.test(callee)) jsxOrHooks = true;
      if (callee === "fetch" || callee === "globalThis.fetch" || callee === "window.fetch")
        fetches = true;
    }
    return undefined;
  });
  return { refs, jsxOrHooks, fetches };
}

type Analysis = {
  decls: Decl[];
  exportedAs: Map<string, Set<string>>;
  uiBindings: Set<string>;
  externalBindings: Set<string>;
};

/** Top-level declarations, what each is exported as, and imported UI or external bindings. */
function analyze(target: Target): Analysis {
  const body = target.ast.program.body as Node[];
  const decls: Decl[] = [];
  const exportedAs = new Map<string, Set<string>>();
  const uiBindings = new Set<string>();
  const externalBindings = new Set<string>();

  const addDecl = (name: string, node: Node): void => {
    if (node.start == null || node.end == null) return;
    decls.push({ name, start: node.start, end: node.end, node, ...scan(node) });
  };
  const exportName = (local: string, as: string): void => {
    const set = exportedAs.get(local) ?? new Set<string>();
    set.add(as);
    exportedAs.set(local, set);
  };
  const bind = (source: string, local: string): void => {
    if (UI_MODULES.test(source)) uiBindings.add(local);
    if (EXTERNAL_MODULES.test(source)) externalBindings.add(local);
  };
  const declare = (node: Node, exported: boolean): void => {
    if ((node.type === "FunctionDeclaration" || node.type === "ClassDeclaration") && node.id) {
      addDecl(node.id.name, node);
      if (exported) exportName(node.id.name, node.id.name);
    } else if (node.type === "VariableDeclaration") {
      for (const d of node.declarations) {
        if (d.id.type === "Identifier") {
          addDecl(d.id.name, d);
          if (exported) exportName(d.id.name, d.id.name);
        }
        const init = d.init;
        if (init?.type === "CallExpression" && memberPath(init.callee) === "require") {
          const arg = init.arguments[0];
          if (arg?.type === "StringLiteral") {
            if (d.id.type === "Identifier") bind(arg.value, d.id.name);
            else if (d.id.type === "ObjectPattern")
              for (const p of d.id.properties)
                if (p.type === "ObjectProperty" && p.value.type === "Identifier")
                  bind(arg.value, p.value.name);
          }
        }
      }
    }
  };

  for (const s of body) {
    if (s.type === "ImportDeclaration") {
      for (const sp of s.specifiers) bind(s.source.value, sp.local.name);
    } else if (s.type === "ExportNamedDeclaration") {
      if (s.declaration) declare(s.declaration, true);
      if (!s.source)
        for (const sp of s.specifiers)
          if (sp.type === "ExportSpecifier" && sp.local.type === "Identifier") {
            const as = sp.exported.type === "Identifier" ? sp.exported.name : sp.exported.value;
            exportName(sp.local.name, as);
          }
    } else if (s.type === "ExportDefaultDeclaration") {
      const d = s.declaration as Node;
      if ((d.type === "FunctionDeclaration" || d.type === "ClassDeclaration") && d.id) {
        addDecl(d.id.name, d);
        exportName(d.id.name, "default");
      } else if (d.type === "Identifier") exportName(d.name, "default");
      else {
        addDecl("default", d);
        exportName("default", "default");
      }
    } else if (s.type === "ExpressionStatement" && s.expression.type === "AssignmentExpression") {
      const left = memberPath(s.expression.left);
      const right = s.expression.right;
      if (left === "module.exports") {
        if (right.type === "ObjectExpression") {
          for (const p of right.properties)
            if (p.type === "ObjectProperty" && p.key.type === "Identifier") {
              if (p.value.type === "Identifier") exportName(p.value.name, p.key.name);
              else {
                addDecl(p.key.name, p.value);
                exportName(p.key.name, p.key.name);
              }
            }
        } else if (right.type === "Identifier") exportName(right.name, "default");
        else {
          addDecl("default", right);
          exportName("default", "default");
        }
      } else if (left !== null && /^(?:module\.)?exports\.\w+$/.test(left)) {
        const name = left.slice(left.lastIndexOf(".") + 1);
        if (right.type === "Identifier") exportName(right.name, name);
        else {
          addDecl(name, right);
          exportName(name, name);
        }
      }
    } else declare(s, false);
  }

  return { decls, exportedAs, uiBindings, externalBindings };
}

/** Names a test can import from the file: named exports, plus "default" if there is one. */
export function exportsOf(target: Target): string[] {
  const names = new Set<string>();
  for (const as of analyze(target).exportedAs.values()) for (const n of as) names.add(n);
  return [...names].sort();
}

export function reachability(target: Target, offset: number): Reachability {
  const { decls, exportedAs, uiBindings, externalBindings } = analyze(target);
  const decl = decls
    .filter((d) => d.start <= offset && offset < d.end)
    .sort((a, b) => a.end - a.start - (b.end - b.start))[0];
  if (!decl)
    return {
      reachable: false,
      reason: "internal-only",
      detail: "module-level code outside any exported declaration",
    };

  const byName = new Map(decls.map((d) => [d.name, d]));
  /** Names of declarations reachable from `name` through references, `name` included. */
  const closure = (name: string): Set<string> => {
    const seen = new Set<string>();
    const todo = [name];
    for (let n = todo.pop(); n !== undefined; n = todo.pop()) {
      if (seen.has(n)) continue;
      seen.add(n);
      for (const r of byName.get(n)?.refs ?? []) if (byName.has(r)) todo.push(r);
    }
    return seen;
  };

  if (decl.jsxOrHooks || [...decl.refs].some((r) => uiBindings.has(r)))
    return {
      reachable: false,
      reason: "needs-ui-render",
      detail: `${decl.name} renders UI or calls hooks`,
    };
  const used = closure(decl.name);
  for (const n of used) {
    const d = byName.get(n);
    if (!d) continue;
    const ext = [...d.refs].find((r) => externalBindings.has(r));
    if (ext !== undefined || d.fetches)
      return {
        reachable: false,
        reason: "needs-external",
        detail: `${decl.name} uses ${ext ?? "fetch"}${n === decl.name ? "" : ` (through ${n})`}`,
      };
  }
  const direct = exportedAs.get(decl.name);
  if (direct) return { reachable: true, via: [...direct].sort() };
  const via = new Set<string>();
  for (const [local, names] of exportedAs)
    if (local !== decl.name && closure(local).has(decl.name)) for (const n of names) via.add(n);
  if (via.size > 0) return { reachable: true, via: [...via].sort() };
  return {
    reachable: false,
    reason: "internal-only",
    detail: `${decl.name} is not exported and no exported function uses it`,
  };
}
