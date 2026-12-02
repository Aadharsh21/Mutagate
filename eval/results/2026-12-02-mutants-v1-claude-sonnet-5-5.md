Source: GitHub Actions run 46952238545 (workflow "Prompt eval", branch `eval/mutants-v1-sonnet`,
commit c3cd484). Copied from the job log, since the artifact host is not reachable from the
build environment. Builder's review of each survivor at the end.

## Prompt mutants-v1 with claude-sonnet-5-5 (2026-12-02)

Valid 90%, compile 100%, survive 56%. 7 calls (0 failed), 6592 input and 3075 output tokens, about $0.0439.

| Fixture             | Functions | Proposed | Malformed | Rejected | Do not compile | Ran | Killed | Survived |
| ------------------- | --------- | -------- | --------- | -------- | -------------- | --- | ------ | -------- |
| js-simple           | 2         | 4        | 0         | 0        | 0              | 4   | 1      | 3        |
| twenty-lines        | 1         | 4        | 0         | 1        | 0              | 3   | 2      | 1        |
| ai-mutants          | 1         | 10       | 0         | 0        | 0              | 10  | 8      | 2        |
| asserts-a-copy      | 1         | 4        | 0         | 0        | 0              | 4   | 0      | 4        |
| uncollected-test    | 1         | 4        | 0         | 2        | 0              | 2   | 0      | 2        |
| lint-in-test-script | 1         | 4        | 0         | 0        | 0              | 4   | 1      | 3        |

| Fixture             | Where              | Mutator                  | Replacement                                                               | Status   |
| ------------------- | ------------------ | ------------------------ | ------------------------------------------------------------------------- | -------- |
| js-simple           | src/cart.js:2      | ai:missing-null-check    | `if (limit && total > limit) {`                                           | Survived |
| js-simple           | src/cart.js:2      | ai:off-by-one            | `if (total > limit - 1) {`                                                | Survived |
| js-simple           | src/cart.js:2      | ai:wrong-rounding        | `if (Math.floor(total) > limit) {`                                        | Survived |
| js-simple           | src/cart.js:4      | ai:wrong-return-value    | `return null;`                                                            | Killed   |
| twenty-lines        | src/shipping.js:2  | ai:wrong-boundary        | `if (!weightKg) {`                                                        | Survived |
| twenty-lines        | src/shipping.js:7  | ai:wrong-variable        | `cost += weightKg * 1.5;`                                                 | Killed   |
| twenty-lines        | src/shipping.js:12 | ai:wrong-calculation     | `cost = Math.max(cost - 2, 0) + 2;`                                       | Killed   |
| ai-mutants          | src/discount.ts:2  | ai:wrong-boundary        | `if (total < 1) {`                                                        | Killed   |
| ai-mutants          | src/discount.ts:2  | ai:wrong-boundary        | `if (total < 100) {`                                                      | Killed   |
| ai-mutants          | src/discount.ts:2  | ai:wrong-condition       | `if (total < 10 \|\| !isMember) {`                                        | Survived |
| ai-mutants          | src/discount.ts:3  | ai:wrong-return-value    | `return 0;`                                                               | Killed   |
| ai-mutants          | src/discount.ts:6  | ai:wrong-constant        | `const rate = isMember ? 10 : 0;`                                         | Killed   |
| ai-mutants          | src/discount.ts:6  | ai:wrong-constant        | `const rate = isMember ? 0.01 : 0;`                                       | Killed   |
| ai-mutants          | src/discount.ts:6  | ai:wrong-default         | `const rate = isMember ? 0.1 : 0.1;`                                      | Killed   |
| ai-mutants          | src/discount.ts:7  | ai:rounding-error        | `return Math.floor(total - total * rate); // member price`                | Survived |
| ai-mutants          | src/discount.ts:7  | ai:wrong-calculation     | `return total - total * rate - rate; // member price`                     | Killed   |
| ai-mutants          | src/discount.ts:7  | ai:wrong-calculation     | `return total * rate; // member price`                                    | Killed   |
| asserts-a-copy      | src/header.js:2    | ai:missing-normalization | `const name = user.name;`                                                 | Survived |
| asserts-a-copy      | src/header.js:2    | ai:wrong-method          | `const name = user.name.trimEnd();`                                       | Survived |
| asserts-a-copy      | src/header.js:3    | ai:dropped-operand       | `const greeting = user.isAdmin ? "Admin " + name : "Hi ";`                | Survived |
| asserts-a-copy      | src/header.js:3    | ai:wrong-variable        | `const greeting = user.isAdmin ? "Admin " + name : "Hi " + user.name;`    | Survived |
| uncollected-test    | src/half.ts:2      | ai:wrong-default         | `return n > 0 ? n / 2 : n;`                                               | Survived |
| uncollected-test    | src/half.ts:2      | ai:wrong-rounding        | `return n > 0 ? Math.floor(n / 2) : 0;`                                   | Survived |
| lint-in-test-script | src/size.js:1      | ai:extra-condition       | `export const isBig = (n) => n != null && n > 10 && Number.isInteger(n);` | Survived |
| lint-in-test-script | src/size.js:1      | ai:off-by-one            | `export const isBig = (n) => n > 9;`                                      | Survived |
| lint-in-test-script | src/size.js:1      | ai:wrong-condition       | `export const isBig = (n) => Math.abs(n) > 10;`                           | Survived |
| lint-in-test-script | src/size.js:1      | ai:wrong-constant        | `export const isBig = (n) => n > 100;`                                    | Killed   |

## Builder's review of the 15 survivors (by hand, not by a model)

- Real behavior differences that the tests miss (11): `limit && total > limit` (limit 0),
  `Math.floor(total) > limit` (fractional totals), `!weightKg` (negative weights no longer
  throw), `Math.floor(total - total * rate)` (rounding), the four `header.js` edits (that
  fixture's test checks a copy, so every edit survives by design), both `half.ts` edits (the
  test that would catch them is never collected), `Math.abs(n) > 10` and
  `n != null && n > 10 && Number.isInteger(n)` (negative and fractional inputs).
- Equivalent, a false gap (1): `if (total < 10 || !isMember)` in `discount.ts`. For a
  non-member the original also returns `total` (rate 0), so no test can tell them apart.
- Same gap as a rule mutant, written differently (2): `total > limit - 1` and `n > 9` are the
  `>` to `>=` boundary flip for integer inputs, which the prompt asks the model not to propose
  and the normalized-program dedupe cannot see.
- `return null` (killed) is a plain return-value flip, also covered by rule operators.

Honest reading: about 11 of 27 run mutants (41%) exposed a real gap that rule mutants did not
already show; 1 of 15 survivors (7%) was equivalent. "Compile 100%" covers only the
TypeScript fixture with a tsconfig (`ai-mutants`, 10 mutants); the JavaScript fixtures are not
type-checked. Prompt v2 candidates: forbid boundary shifts written as `x - 1` or `n > k - 1`,
ask the model to check that the edit changes the result for some input of the function.
