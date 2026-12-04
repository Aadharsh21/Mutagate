import { expect, test } from "vitest";
import { addDays, businessDaysBetween, daysBetween, formatDuration, isOverdue } from "./dates.js";

test("adds days across a month", () => {
  expect(addDays("2026-01-30", 3)).toBe("2026-02-02");
});
test("days between", () => {
  expect(daysBetween("2026-01-01", "2026-01-11")).toBe(10);
});
test("overdue after the due date", () => {
  expect(isOverdue("2026-01-01", "2026-01-05")).toBe(true);
});
test("business days skip the weekend", () => {
  expect(businessDaysBetween("2026-11-27", "2026-12-02")).toBe(3);
});
test("formats durations", () => {
  expect(formatDuration(45)).toBe("45s");
  expect(formatDuration(3725)).toBe("1h 2m");
});
