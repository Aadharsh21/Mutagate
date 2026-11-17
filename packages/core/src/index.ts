/**
 * Public entry point of @mutagate/core.
 *
 * Phase 0 has no product code by design (see CLAUDE.md section 10): the pipeline
 * stages arrive in Phase 1. This module only carries the tool identity that every
 * report will embed, so the skeleton has something real to build and test.
 */

export const TOOL_NAME = "mutagate";

/** Kept in step with packages/core/package.json by a test. */
export const TOOL_VERSION = "0.0.0";

export type ToolInfo = { readonly name: string; readonly version: string };

export function toolInfo(): ToolInfo {
  return { name: TOOL_NAME, version: TOOL_VERSION };
}
