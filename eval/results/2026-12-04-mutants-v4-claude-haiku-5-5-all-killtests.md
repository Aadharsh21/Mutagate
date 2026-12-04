## Prompt mutants-v4 with claude-haiku-5-5, all set (2026-12-04)

Valid 90% of the edits asked for (83% counting 6 extra edits cut at the cap), malformed 0%, compile 100%, survive 47%. 24 calls (0 failed), 156029 input and 86788 output tokens, about $0.0295 of a $1.00 cap. Batch mode: 2 batches over 3 rounds, half price. Witness check: 7 changed nothing, 0 bad witness, 1 unwitnessed.

Discarded AI edits by reason: over-cap 6. Rejected by checks: no-witness-difference 7.

| Fixture        | Functions | Proposed | Over cap | Malformed | Rejected | Do not compile | Ran | Killed | Survived |
| -------------- | --------- | -------- | -------- | --------- | -------- | -------------- | --- | ------ | -------- |
| ts-pricing     | 4         | 12       | 0        | 0         | 0        | 0              | 10  | 7      | 5        |
| ts-text        | 5         | 18       | 3        | 0         | 3        | 0              | 12  | 7      | 5        |
| js-collections | 5         | 15       | 0        | 0         | 0        | 0              | 15  | 11     | 4        |
| ts-dates       | 7         | 15       | 0        | 0         | 3        | 0              | 12  | 8      | 4        |
| ts-heldout     | 5         | 18       | 3        | 0         | 1        | 0              | 13  | 3      | 11       |

Rejection reasons over all attempts: passes-on-mutant 4.

Sample for passes-on-mutant:

```
src/maskEmail.test.ts: import { expect, test } from "vitest";
import { maskEmail } from "./text.js";

test("email without a local part is returned unchanged", () => {
  expect(maskEmail("@example.com")).toBe("@example.com");
});

```

Kill tests: 48 attempted, 46 accepted (96%), 46 confirmed by re-running (100%).

| Fixture        | Attempted | Accepted | Confirmed |
| -------------- | --------- | -------- | --------- |
| ts-pricing     | 10        | 10       | 10        |
| ts-text        | 10        | 8        | 8         |
| js-collections | 8         | 8        | 8         |
| ts-dates       | 10        | 10       | 10        |
| ts-heldout     | 10        | 10       | 10        |

| Fixture                             | Where                 | Mutator                     | Replacement                                                                                | Status     |
| ----------------------------------- | --------------------- | --------------------------- | ------------------------------------------------------------------------------------------ | ---------- |
| ts-pricing                          | src/pricing.ts:4      | ai:wrong-default            | `return items.reduce((sum, item) => sum + item.price * item.qty, 1);`                      | Killed     |
| ts-pricing                          | src/pricing.ts:4      | ai:wrong-variable           | `return items.reduce((sum, item) => sum + item.price * item.price, 0);`                    | Killed     |
| ts-pricing                          | src/pricing.ts:9      | ai:case-sensitivity         | `if (code.toUpperCase() === "SAVE10") return total * 0.9;`                                 | Survived   |
| ts-pricing                          | src/pricing.ts:11     | ai:off-by-one               | `const off = Number(code.slice(5));`                                                       | NoCoverage |
| ts-pricing                          | src/pricing.ts:12     | ai:missing-clamp            | `return Number.isFinite(off) ? total - off : total;`                                       | NoCoverage |
| ts-pricing                          | src/pricing.ts:20     | ai:wrong-rounding           | `return Math.floor(amount * RATES[region] * 100) / 100;`                                   | Killed     |
| ts-pricing                          | src/pricing.ts:25     | ai:wrong-rounding           | `const cents = Math.floor(total * 100);`                                                   | Survived   |
| ts-pricing                          | src/pricing.ts:26     | ai:wrong-rounding-direction | `const base = Math.ceil(cents / people);`                                                  | Killed     |
| ts-pricing                          | src/pricing.ts:28     | ai:off-by-one               | `return Array.from({ length: people - 1 }, (_, i) => (base + (i < extra ? 1 : 0)) / 100);` | Killed     |
| ts-pricing                          | src/pricing.ts:32     | ai:wrong-condition-order    | `if (points >= 300) return "silver";                                                       |
| if (points >= 1000) return "gold";` | Killed                |
| ts-pricing                          | src/pricing.ts:33     | ai:wrong-return-value       | `if (points >= 300) return "bronze";`                                                      | Survived   |
| ts-pricing                          | src/pricing.ts:34     | ai:wrong-default            | `return "silver";`                                                                         | Killed     |
| ts-text                             | src/text.ts:5         | ai:dropped-quantifier       | `.replace(/[^a-z0-9]/g, "-")`                                                              | Killed     |
| ts-text                             | src/text.ts:6         | ai:incomplete-cleanup       | `.replace(/^-+/g, "");`                                                                    | Killed     |
| ts-text                             | src/text.ts:10        | ai:wrong-return-value       | `if (max < 1) return text;`                                                                | Survived   |
| ts-text                             | src/text.ts:11        | ai:extra-transformation     | `if (text.length <= max) return text.trim();`                                              | Survived   |
| ts-text                             | src/text.ts:12        | ai:dropped-ellipsis         | `return text.slice(0, max);`                                                               | Killed     |
| ts-text                             | src/text.ts:12        | ai:wrong-ellipsis           | `return text.slice(0, max - 1) + "...";`                                                   | Killed     |
| ts-text                             | src/text.ts:16        | ai:wrong-stopword-list      | `const small = new Set(["a", "an", "and", "of"]);`                                         | Killed     |
| ts-text                             | src/text.ts:21        | ai:dropped-normalization    | `? word`                                                                                   | Survived   |
| ts-text                             | src/text.ts:22        | ai:dropped-normalization    | `: word.charAt(0).toUpperCase() + word.slice(1),`                                          | Survived   |
| ts-text                             | src/text.ts:24        | ai:wrong-separator          | `.join("");`                                                                               | Killed     |
| ts-text                             | src/text.ts:31        | ai:off-by-one               | `const shown = name.length <= 2 ? name.charAt(0) : name.slice(0, 1);`                      | Killed     |
| ts-text                             | src/text.ts:51        | ai:wrong-variable           | `} else field = ch;`                                                                       | Survived   |
| js-collections                      | src/collections.js:1  | ai:wrong-default            | `export function chunk(items, size = 1) {`                                                 | Survived   |
| js-collections                      | src/collections.js:4  | ai:off-by-one-slice-end     | `for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size - 1));`     | Killed     |
| js-collections                      | src/collections.js:4  | ai:wrong-step               | `for (let i = 0; i < items.length; i += 1) out.push(items.slice(i, i + size));`            | Killed     |
| js-collections                      | src/collections.js:9  | ai:wrong-initial-state      | `const seen = new Set(items);`                                                             | Survived   |
| js-collections                      | src/collections.js:11 | ai:ignored-key-function     | `const k = item;`                                                                          | Killed     |
| js-collections                      | src/collections.js:12 | ai:wrong-variable           | `if (seen.has(item)) return false;`                                                        | Killed     |
| js-collections                      | src/collections.js:13 | ai:wrong-variable           | `seen.add(item);`                                                                          | Killed     |
| js-collections                      | src/collections.js:19 | ai:wrong-default            | `const groups = [];`                                                                       | Killed     |
| js-collections                      | src/collections.js:20 | ai:off-by-one               | `for (const item of items.slice(1)) {`                                                     | Killed     |
| js-collections                      | src/collections.js:21 | ai:wrong-variable           | `const k = key(items);`                                                                    | Killed     |
| js-collections                      | src/collections.js:22 | ai:lost-accumulation        | `groups[k] = [item];`                                                                      | Killed     |
| js-collections                      | src/collections.js:28 | ai:wrong-boundary           | `const pages = Math.max(0, Math.ceil(items.length / perPage));`                            | Survived   |
| js-collections                      | src/collections.js:29 | ai:missing-clamp            | `const current = Math.max(1, page);`                                                       | Survived   |
| js-collections                      | src/collections.js:30 | ai:off-by-one               | `const start = current * perPage;`                                                         | Killed     |
| js-collections                      | src/collections.js:31 | ai:missing-limit            | `return { items: items.slice(start), page: current, pages };`                              | Killed     |
| ts-dates                            | src/dates.ts:4        | ai:wrong-argument           | `const [y, m, d] = iso.split("-", 2).map(Number);`                                         | Killed     |
| ts-dates                            | src/dates.ts:5        | ai:wrong-default            | `return Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 0);`                                        | Survived   |
| ts-dates                            | src/dates.ts:16       | ai:off-by-one               | `return Math.round((parse(to) - parse(from)) / DAY) + 1;`                                  | Killed     |
| ts-dates                            | src/dates.ts:16       | ai:swapped-arguments        | `return Math.round((parse(from) - parse(to)) / DAY);`                                      | Killed     |
| ts-dates                            | src/dates.ts:16       | ai:wrong-variable           | `return Math.round((parse(from) - parse(from)) / DAY);`                                    | Killed     |
| ts-dates                            | src/dates.ts:20       | ai:ignored-grace-period     | `return daysBetween(due, today) > 0;`                                                      | Survived   |
| ts-dates                            | src/dates.ts:20       | ai:negative-grace-clamp     | `return daysBetween(due, today) > Math.max(graceDays, 0);`                                 | Survived   |
| ts-dates                            | src/dates.ts:20       | ai:swapped-arguments        | `return daysBetween(today, due) > graceDays;`                                              | Killed     |
| ts-dates                            | src/dates.ts:24       | ai:wrong-initial-value      | `let count = 1;`                                                                           | Killed     |
| ts-dates                            | src/dates.ts:25       | ai:wrong-step               | `for (let t = parse(from); t < parse(to); t += DAY * 2) {`                                 | Killed     |
| ts-dates                            | src/dates.ts:26       | ai:wrong-offset             | `const day = new Date(t + DAY).getUTCDay();`                                               | Survived   |
| ts-dates                            | src/dates.ts:29       | ai:off-by-one               | `return count - 1;`                                                                        | Killed     |
| ts-heldout                          | src/held.ts:4         | ai:wrong-regex-class        | `if (!/[a-z]/.test(pw)) problems.push("an uppercase letter");`                             | Survived   |
| ts-heldout                          | src/held.ts:5         | ai:off-by-one-range         | `if (!/[0-8]/.test(pw)) problems.push("a digit");`                                         | Killed     |
| ts-heldout                          | src/held.ts:12        | ai:wrong-regex-anchor       | `for (const part of query.replace(/\?/, "").split("&")) {`                                 | Survived   |
| ts-heldout                          | src/held.ts:14        | ai:wrong-default            | `const [k, v = k] = part.split("=");`                                                      | Survived   |
| ts-heldout                          | src/held.ts:15        | ai:dropped-plus-decoding    | `if (k) out[decodeURIComponent(k)] = decodeURIComponent(v);`                               | Killed     |
| ts-heldout                          | src/held.ts:15        | ai:missing-decoding         | `if (k) out[k] = decodeURIComponent(v.replace(/\+/g, " "));`                               | Survived   |
| ts-heldout                          | src/held.ts:21        | ai:lost-error-handling      | `if (min > max) return n;`                                                                 | Survived   |
| ts-heldout                          | src/held.ts:22        | ai:dropped-bound            | `return Math.min(max, n);`                                                                 | Survived   |
| ts-heldout                          | src/held.ts:22        | ai:wrong-variable           | `return Math.min(max, Math.max(max, n));`                                                  | Survived   |
| ts-heldout                          | src/held.ts:26        | ai:wrong-default            | `const [major = 0, minor = 0, patch = minor] = version.split(".").map(Number);`            | Survived   |
| ts-heldout                          | src/held.ts:27        | ai:missing-reset            | `if (part === "major") return `${String(major + 1)}.${String(minor)}.0`;`                  | Survived   |
| ts-heldout                          | src/held.ts:28        | ai:missing-reset            | `if (part === "minor") return `${String(major)}.${String(minor + 1)}.${String(patch)}`;`   | Killed     |
| ts-heldout                          | src/held.ts:29        | ai:wrong-variable           | `return `${String(major)}.${String(minor)}.${String(minor + 1)}`;`                         | NoCoverage |
| ts-heldout                          | src/held.ts:33        | ai:wrong-default            | `if (values.length === 0) return 0;`                                                       | Survived   |

## Notes (2026-12-04)

Source: GitHub Actions run 47326925884 (branch eval/haiku-v4-killtests-allsets), Batch API,
$0.0295. Same prompt as run 47325141598, fresh cache: the API has no sampling settings, so
replies differ between runs. Per set, from the counts above:

| Set                   | Asked for |    Valid | Rejected: no-witness-difference |
| --------------------- | --------: | -------: | ------------------------------: |
| Tuning (4 fixtures)   |        57 | 51 (89%) |                               6 |
| Held-out (ts-heldout) |        15 | 14 (93%) |                               1 |

Every rejected edit was an equivalent mutant the witness check caught: the model claimed a
difference that the two runs did not show. Across the two v4 runs the tuning set gave 97% and
89% valid, so the 95% target is not reliably met yet.
