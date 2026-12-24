/**
 * Public entry point of @mutagate/core.
 *
 * Stages are added here as Phase 1 builds them (plan section 5).
 */

import { TOOL_NAME, TOOL_VERSION } from "./tool.js";

export { TOOL_NAME, TOOL_VERSION };

export type ToolInfo = { readonly name: string; readonly version: string };

export function toolInfo(): ToolInfo {
  return { name: TOOL_NAME, version: TOOL_VERSION };
}

export {
  parseUnifiedDiff,
  unquoteGitPath,
  DiffParseError,
  type ChangedFile,
  type LineSpan,
} from "./diff/parse.js";
export { readDiff, readBaseFile, GitDiffError, DIFF_ARGS } from "./diff/git.js";
export { unchangedLogicLines } from "./target/rename.js";
export {
  targetFile,
  classifyPath,
  isGenerated,
  isFileSkip,
  ARID_OBJECTS,
  type Target,
  type FileSkip,
  type FileSkipReason,
  type LineSkipReason,
} from "./target/targeter.js";
export { ruleMutants, positionOf, type OperatorName } from "./mutants/rule.js";
export { applyMutant, mutantId, type Mutant, type Position } from "./mutants/types.js";
export {
  validate,
  type RejectReason,
  type ValidationResult,
  type ValidatorOptions,
} from "./validate/validator.js";
export {
  baseline,
  execute,
  classify,
  BaselineError,
  OVER_MUTANT_CAP,
  TIME_BUDGET_REACHED,
  type MutantResult,
  type MutantStatus,
  type Baseline,
  type ExecOptions,
} from "./execute/executor.js";
export { WorkDir } from "./execute/workdir.js";
export { runCommand, type RunResult } from "./execute/process.js";
export {
  detectRunner,
  invocation,
  readJsonReport,
  type RunnerKind,
  type TestOutcome,
} from "./execute/runners.js";
export {
  addIgnore,
  CONFIG_FILE,
  loadConfig,
  ConfigSchema,
  ConfigError,
  globToRegExp,
  type Config,
} from "./config.js";
export { explainMutant, findMutant } from "./report/explain-mutant.js";
export { plan, branchingFunctions, type Plan } from "./plan/planner.js";
export { changes } from "./report/explain.js";
export {
  score,
  totalsOf,
  gapsOf,
  killTestPatch,
  toSchemaReport,
  terminalSummary,
  STATUSES,
  type Report,
  type Gap,
  type GapKind,
  type SuspectedReason,
} from "./report/report.js";
export {
  COMMENT_LIMIT,
  DigestSchema,
  digestOf,
  evaluateGate,
  fenced,
  inlineCode,
  isFixedLineComment,
  lineCommentId,
  plainText,
  previousGapIds,
  renderComment,
  renderFixedLineComment,
  renderLineComment,
  renderSummary,
  richText,
  STICKY_MARKER,
  stoppedDigest,
  type StopKind,
  type CommentOptions,
  type Digest,
  type Finding,
  type GatePolicy,
  type GateResult,
} from "./report/markdown.js";
export { runPipeline, type RunResultBundle, type PipelineDeps } from "./pipeline.js";
export {
  FakeProvider,
  ProviderError,
  type Provider,
  type Completion,
  type CompletionRequest,
} from "./ai/provider.js";
export { AnthropicProvider, ANTHROPIC_VERSION } from "./ai/anthropic.js";
export { providerFor } from "./ai/factory.js";
export { AiCache } from "./ai/cache.js";
export { Spend, type Prices } from "./ai/spend.js";
export {
  RecordingProvider,
  runBatched,
  submitBatch,
  worstCaseUsd,
  type BatchedRun,
} from "./ai/batch.js";
export {
  aiMutants,
  parseReply,
  renderPrompt,
  PROMPT_VERSION,
  RESPONSE_SCHEMA,
  type AiStats,
} from "./ai/mutants.js";
export { aiUnits, type AiUnit } from "./ai/units.js";
export { TypeChecker } from "./validate/typecheck.js";
export { killTests, type KillTest, type KillStats, type GapInfo } from "./killtest/loop.js";
export { reachability, type Reachability } from "./killtest/reachability.js";
export {
  planTest,
  parseKillTest,
  renderKillTestPrompt,
  KILLTEST_PROMPT_VERSION,
} from "./killtest/generate.js";
export { lintTest } from "./killtest/lint.js";
export { prove } from "./killtest/proof.js";
