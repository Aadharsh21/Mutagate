const nf = new Intl.NumberFormat("en-US");
export const n = (x: number): string => nf.format(x);
export const pct = (x: number): string => `${Math.round(x * 100)}%`;
export const dur = (s: number): string =>
  s < 60
    ? `${Math.round(s)}s`
    : `${Math.floor(s / 60)}m ${String(Math.round(s % 60)).padStart(2, "0")}s`;

/** Plain words for runner outcomes; the raw value stays in a title attribute. */
export const OUTCOME_TEXT: Record<string, string> = {
  analyzed: "Analyzed",
  "no-source-change": "No source change",
  "no-test-suite": "No test suite",
  "baseline-failing": "Tests already failing",
  "baseline-flaky": "Flaky tests",
  "install-failed": "Install failed",
  "too-large": "Too large for budget",
  "runner-error": "Runner error",
  "clone-failed": "Clone failed",
  "pr-ref-missing": "PR ref missing",
  "base-not-found": "Base not found",
  "stryker-install-failed": "Stryker install failed",
  "stryker-failed": "Stryker failed",
  "runner-crashed": "Runner crashed",
  "disk-full": "Workspace disk full",
  timeout: "Timed out",
  "repo-cap": "Repo cap reached",
};
