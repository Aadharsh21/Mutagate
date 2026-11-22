/**
 * The plain "changes" sentence on every gap (plan v3, section 6.7): what the planted
 * bug changes, in words a reviewer can judge. Templates per operator, never a model.
 */
import type { Mutant } from "../mutants/types.js";

const code = (s: string): string => `\`${s.replace(/\s+/g, " ").trim()}\``;

export function changes(m: Mutant): string {
  const from = code(m.original);
  const to = code(m.replacement);
  switch (m.mutatorName) {
    case "ConditionalBoundary":
      return `the comparison ${from} becomes ${to}, so the boundary value is treated the other way`;
    case "NegateConditional":
      return m.replacement.startsWith("!(")
        ? `the condition ${from} is inverted`
        : `the comparison ${from} becomes ${to}, the opposite result`;
    case "ArithmeticSwap":
      return `the arithmetic ${from} becomes ${to}`;
    case "LogicalSwap":
      return `${from} becomes ${to}, so the condition needs ${m.replacement === "&&" ? "both sides" : "only one side"} instead`;
    case "BooleanLiteral":
      return `${from} becomes ${to}`;
    case "ReturnValue":
      return `returns ${to} instead of ${from}`;
    case "RemoveStatement":
      return `the statement ${from} no longer runs`;
    case "NumericOffByOne":
      return `the number ${from} becomes ${to}`;
    case "RemoveAwait":
      return `${from} is no longer awaited, so the code goes on before it finishes`;
    case "OptionalChain":
      return `${from} becomes ${to}, so a missing value now throws instead of giving undefined`;
    default:
      return `${from} becomes ${to}`;
  }
}
