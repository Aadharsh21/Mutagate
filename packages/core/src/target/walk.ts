import { VISITOR_KEYS, type Node } from "@babel/types";

/**
 * Depth-first walk over a Babel AST. `enter` returning false skips that node's children.
 * Uses Babel's own visitor keys so new syntax is walked without changes here.
 */
export function walk(
  node: Node,
  enter: (node: Node, parent: Node | null) => boolean | undefined,
  parent: Node | null = null,
): void {
  if (enter(node, parent) === false) return;
  const keys = VISITOR_KEYS[node.type] ?? [];
  for (const key of keys) {
    const child = (node as unknown as Record<string, unknown>)[key];
    if (Array.isArray(child)) {
      for (const c of child) if (isNode(c)) walk(c, enter, node);
    } else if (isNode(child)) {
      walk(child, enter, node);
    }
  }
}

function isNode(x: unknown): x is Node {
  return typeof x === "object" && x !== null && typeof (x as { type?: unknown }).type === "string";
}
