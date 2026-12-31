/** Shape of study/ai-prs/report.json, written by the study's report script from the raw runs. */
export interface Row {
  repo: string;
  side: "ai" | "human";
  pr: number;
  title: string;
  caught: number;
  missed: number;
}
export interface Finding {
  repo: string;
  pr: number;
  side: "ai" | "human";
  file: string;
  line: number;
  title: string;
  before: string;
  after: string;
  why: string;
  test: string;
}
export interface SideTotals {
  planted: number;
  missed: number;
  noticeable: number;
  harmless: number;
  lowValue: number;
  unclear: number;
  drawn: number;
  falseAlarms: number;
}
export interface ReportData {
  projects: number;
  marked: number;
  usable: number;
  aiMean: number;
  humanMean: number;
  difference: number;
  low: number;
  high: number;
  shown: boolean;
  ai: SideTotals;
  human: SideTotals;
  suiteChecked: number;
  suiteCaught: number;
  rows: Row[];
  notMeasured: { outcome: string; count: number }[];
  findings: Finding[];
}
