## Prompt mutants-v4 with claude-haiku-5-5, all set (2026-12-04)

Valid 89%, compile 100%, survive 49%. 26 calls (0 failed), 40156 input and 42314 output tokens, about $0.0126 of a $1.00 cap. Batch mode: 1 batches over 2 rounds, half price. Witness check: 2 changed nothing, 0 bad witness, 0 unwitnessed.

Discarded AI edits by reason: over-cap 7. Rejected by checks: no-witness-difference 2.

| Fixture        | Functions | Proposed | Malformed | Rejected | Do not compile | Ran | Killed | Survived |
| -------------- | --------- | -------- | --------- | -------- | -------------- | --- | ------ | -------- |
| ts-pricing     | 4         | 13       | 0         | 0        | 0              | 11  | 8      | 5        |
| ts-text        | 5         | 17       | 2         | 0        | 0              | 15  | 6      | 9        |
| js-collections | 5         | 17       | 2         | 0        | 0              | 15  | 10     | 5        |
| ts-dates       | 7         | 16       | 1         | 2        | 0              | 13  | 9      | 4        |
| ts-heldout     | 5         | 17       | 2         | 0        | 0              | 14  | 5      | 10       |

| Fixture        | Where                 | Mutator                        | Replacement                                                                              | Status     |
| -------------- | --------------------- | ------------------------------ | ---------------------------------------------------------------------------------------- | ---------- |
| ts-pricing     | src/pricing.ts:4      | ai:off-by-one                  | `return items.slice(1).reduce((sum, item) => sum + item.price * item.qty, 0);`           | Killed     |
| ts-pricing     | src/pricing.ts:4      | ai:wrong-default               | `return items.reduce((sum, item) => sum + item.price * item.qty, 1);`                    | Killed     |
| ts-pricing     | src/pricing.ts:4      | ai:wrong-variable              | `return items.reduce((sum, item) => sum + item.price * item.price, 0);`                  | Killed     |
| ts-pricing     | src/pricing.ts:8      | ai:wrong-default               | `if (!code) return 0;`                                                                   | Killed     |
| ts-pricing     | src/pricing.ts:12     | ai:wrong-fallback              | `return Number.isFinite(off) ? Math.max(0, total - off) : 0;`                            | NoCoverage |
| ts-pricing     | src/pricing.ts:14     | ai:wrong-fallback              | `return 0;`                                                                              | NoCoverage |
| ts-pricing     | src/pricing.ts:20     | ai:wrong-rounding              | `return Math.floor(amount * RATES[region] * 100) / 100;`                                 | Killed     |
| ts-pricing     | src/pricing.ts:25     | ai:wrong-rounding-function     | `const cents = Math.floor(total * 100);`                                                 | Survived   |
| ts-pricing     | src/pricing.ts:26     | ai:wrong-rounding-direction    | `const base = Math.ceil(cents / people);`                                                | Killed     |
| ts-pricing     | src/pricing.ts:26     | ai:wrong-rounding-function     | `const base = Math.round(cents / people);`                                               | Survived   |
| ts-pricing     | src/pricing.ts:32     | ai:wrong-return-value          | `if (points >= 1000) return "silver";`                                                   | Killed     |
| ts-pricing     | src/pricing.ts:33     | ai:wrong-threshold-constant    | `if (points >= 1000) return "silver";`                                                   | Survived   |
| ts-pricing     | src/pricing.ts:34     | ai:wrong-default               | `return "silver";`                                                                       | Killed     |
| ts-text        | src/text.ts:4         | ai:wrong-case-transform        | `.toUpperCase()`                                                                         | Killed     |
| ts-text        | src/text.ts:5         | ai:regex-quantifier-dropped    | `.replace(/[^a-z0-9]/g, "-")`                                                            | Killed     |
| ts-text        | src/text.ts:6         | ai:regex-anchor-dropped        | `.replace(/^-+/g, "");`                                                                  | Killed     |
| ts-text        | src/text.ts:10        | ai:wrong-return-value          | `if (max < 1) return text;`                                                              | Survived   |
| ts-text        | src/text.ts:11        | ai:missing-trim                | `if (text.length <= max) return text.trim();`                                            | Survived   |
| ts-text        | src/text.ts:12        | ai:missing-suffix              | `return text.slice(0, max - 1);`                                                         | Killed     |
| ts-text        | src/text.ts:12        | ai:off-by-one                  | `return text.slice(0, max) + "…";`                                                       | Killed     |
| ts-text        | src/text.ts:18        | ai:wrong-delimiter             | `.split(/\s+/)`                                                                          | Survived   |
| ts-text        | src/text.ts:20        | ai:case-sensitive-lookup       | `i > 0 && small.has(word)`                                                               | Survived   |
| ts-text        | src/text.ts:21        | ai:missing-normalization       | `? word`                                                                                 | Survived   |
| ts-text        | src/text.ts:22        | ai:missing-normalization       | `: word.charAt(0).toUpperCase() + word.slice(1),`                                        | Survived   |
| ts-text        | src/text.ts:28        | ai:wrong-method                | `const at = email.lastIndexOf("@");`                                                     | Survived   |
| ts-text        | src/text.ts:31        | ai:wrong-branch-value          | `const shown = name.length <= 2 ? name : name.slice(0, 2);`                              | Survived   |
| ts-text        | src/text.ts:32        | ai:wrong-count                 | `return `${shown}${"*".repeat(name.length)}${email.slice(at)}`;`                         | Killed     |
| ts-text        | src/text.ts:53        | ai:missing-empty-check         | `if (field) out.push(field);`                                                            | Survived   |
| js-collections | src/collections.js:2  | ai:wrong-guard-condition       | `if (size < 1 && items.length > 0) throw new RangeError("size must be at least 1");`     | Survived   |
| js-collections | src/collections.js:4  | ai:off-by-one-slice-start      | `for (let i = 0; i < items.length; i += size) out.push(items.slice(i + 1, i + size));`   | Killed     |
| js-collections | src/collections.js:5  | ai:dropped-last-chunk          | `return out.slice(0, -1);`                                                               | Killed     |
| js-collections | src/collections.js:10 | ai:off-by-one                  | `return items.slice(1).filter((item) => {`                                               | Killed     |
| js-collections | src/collections.js:11 | ai:missing-type-coercion-check | `const k = String(key(item));`                                                           | Survived   |
| js-collections | src/collections.js:11 | ai:wrong-variable              | `const k = item;`                                                                        | Killed     |
| js-collections | src/collections.js:20 | ai:off-by-one                  | `for (const item of items.slice(1)) {`                                                   | Killed     |
| js-collections | src/collections.js:21 | ai:wrong-variable              | `const k = key(items[0]);`                                                               | Killed     |
| js-collections | src/collections.js:22 | ai:lost-accumulation           | `groups[k] = [item];`                                                                    | Killed     |
| js-collections | src/collections.js:28 | ai:wrong-default               | `const pages = Math.max(0, Math.ceil(items.length / perPage));`                          | Survived   |
| js-collections | src/collections.js:29 | ai:missing-clamp               | `const current = Math.max(1, page);`                                                     | Survived   |
| js-collections | src/collections.js:30 | ai:wrong-variable              | `const start = (page - 1) * perPage;`                                                    | Survived   |
| js-collections | src/collections.js:31 | ai:dropped-argument            | `return { items: items.slice(start), page: current, pages };`                            | Killed     |
| js-collections | src/collections.js:38 | ai:swapped-branches            | `while (i < a.length && j < b.length) out.push(a[i] <= b[j] ? b[j++] : a[i++]);`         | Killed     |
| js-collections | src/collections.js:39 | ai:wrong-variable              | `return out.concat(a.slice(i), b.slice(i));`                                             | Killed     |
| ts-dates       | src/dates.ts:4        | ai:wrong-variable              | `const [y, d, m] = iso.split("-").map(Number);`                                          | Killed     |
| ts-dates       | src/dates.ts:5        | ai:wrong-default               | `return Date.UTC(y ?? 1970, (m ?? 0) - 1, d ?? 1);`                                      | Survived   |
| ts-dates       | src/dates.ts:12       | ai:missing-unit-conversion     | `return format(parse(iso) + days);`                                                      | Killed     |
| ts-dates       | src/dates.ts:12       | ai:off-by-one                  | `return format(parse(iso) + (days - 1) * DAY);`                                          | Killed     |
| ts-dates       | src/dates.ts:16       | ai:swapped-arguments           | `return Math.round((parse(from) - parse(to)) / DAY);`                                    | Killed     |
| ts-dates       | src/dates.ts:20       | ai:dropped-parameter           | `return daysBetween(due, today) > 0;`                                                    | Survived   |
| ts-dates       | src/dates.ts:20       | ai:swapped-arguments           | `return daysBetween(today, due) > graceDays;`                                            | Killed     |
| ts-dates       | src/dates.ts:24       | ai:wrong-default               | `let count = 1;`                                                                         | Killed     |
| ts-dates       | src/dates.ts:25       | ai:skipped-iteration           | `for (let t = parse(from); t < parse(to); t += DAY * 2) {`                               | Killed     |
| ts-dates       | src/dates.ts:27       | ai:wrong-increment             | `if (day !== 0 && day !== 6) count += 2;`                                                | Killed     |
| ts-dates       | src/dates.ts:29       | ai:off-by-one                  | `return count - 1;`                                                                      | Killed     |
| ts-dates       | src/dates.ts:34       | ai:wrong-rounding              | `const minutes = Math.round(seconds / 60);`                                              | Survived   |
| ts-dates       | src/dates.ts:35       | ai:dropped-modulo              | `if (minutes < 60) return `${String(minutes)}m ${String(seconds)}s`;`                    | Survived   |
| ts-heldout     | src/held.ts:3         | ai:missing-trim-normalization  | `if (pw.trim().length < 12) problems.push("at least 12 characters");`                    | Survived   |
| ts-heldout     | src/held.ts:4         | ai:wrong-regex-flag            | `if (!/[A-Z]/i.test(pw)) problems.push("an uppercase letter");`                          | Survived   |
| ts-heldout     | src/held.ts:5         | ai:wrong-regex-quantifier      | `if (!/[0-9]{2}/.test(pw)) problems.push("a digit");`                                    | Killed     |
| ts-heldout     | src/held.ts:6         | ai:off-by-one-pattern          | `if (/(.)\1/.test(pw)) problems.push("no character three times in a row");`              | Killed     |
| ts-heldout     | src/held.ts:14        | ai:wrong-argument              | `const [k, v = ""] = part.split("=", 1);`                                                | Killed     |
| ts-heldout     | src/held.ts:15        | ai:dropped-global-flag         | `if (k) out[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/, " "));`          | Survived   |
| ts-heldout     | src/held.ts:15        | ai:missing-decode              | `if (k) out[k] = decodeURIComponent(v.replace(/\+/g, " "));`                             | Survived   |
| ts-heldout     | src/held.ts:21        | ai:lost-error-handling         | `if (min > max) return min;`                                                             | Survived   |
| ts-heldout     | src/held.ts:22        | ai:missing-lower-bound         | `return Math.min(max, n);`                                                               | Survived   |
| ts-heldout     | src/held.ts:22        | ai:swapped-arguments           | `return Math.min(min, Math.max(max, n));`                                                | Killed     |
| ts-heldout     | src/held.ts:27        | ai:missing-reset               | `if (part === "major") return `${String(major + 1)}.${String(minor)}.${String(patch)}`;` | Survived   |
| ts-heldout     | src/held.ts:28        | ai:wrong-variable              | `if (part === "minor") return `${String(major)}.${String(patch + 1)}.0`;`                | Killed     |
| ts-heldout     | src/held.ts:29        | ai:wrong-variable              | `return `${String(major)}.${String(minor)}.${String(minor + 1)}`;`                       | NoCoverage |
| ts-heldout     | src/held.ts:33        | ai:wrong-default               | `if (values.length === 0) return 0;`                                                     | Survived   |
| ts-heldout     | src/held.ts:34        | ai:missing-numeric-comparator  | `const sorted = [...values].sort();`                                                     | Survived   |

## Rates under the plan's definitions (computed from the counts above, 2026-12-04)

The table's Malformed column holds the 7 edits Haiku returned beyond the 3 asked for per call
(reason over-cap; no edit failed the schema). Plan 7.3 now counts valid and malformed against
the edits asked for:

| Set                                 | Asked for |     Valid | Malformed | Rejected (no-witness-difference) |
| ----------------------------------- | --------: | --------: | --------: | -------------------------------: |
| Tuning (4 fixtures)                 |        58 |  56 (97%) |    0 (0%) |                                2 |
| Held-out (ts-heldout)               |        15 | 15 (100%) |    0 (0%) |                                0 |
| Counting the extra edits as invalid |        80 |  71 (89%) |           |                                  |

Source: GitHub Actions run 47325141598 (branch eval/haiku-v4-allsets), Batch API, /bin/bash.0126.
