# Observed wallet PR results

[PR #2](https://github.com/f1shyfang/formal-verification-pr-workflow/pull/2) contains the application, the intentional bug, and a separate pushed fix. It remains open for demonstration. [The live advisory](https://github.com/f1shyfang/formal-verification-pr-workflow/pull/2#issuecomment-6853641179) is updated in place; its earlier texts are retained in `evidence/advisory-history.json`.

| Stage | Exact reviewed commit                      | Solver   | Source replay | Baseline |
| ----- | ------------------------------------------ | -------- | ------------- | -------- |
| Bug   | `d602ca9f0846298b0ac0f9c8eeecc8a8d5248d73` | violated | confirmed     | verified |
| Fix   | `85d732cb79aea188c3c511f6a16b31dd8d943416` | verified | not needed    | verified |

The real solver selected `balance = 0n`, `amount = 0n`. The buggy source returned `-1n` while the approved property requires `0n`. Translator and source replay outputs both equal `-1n`: they agree with each other but violate the property. The app’s **Try the solver’s failing input** button reproduces that input using the exact reviewed source. Switching to the fix produces `0n`.

The customer-friendly example is separate: $10.00 minus $3.00 displays $6.99 in the buggy revision and $7.00 after the fix. Those are browser executions of the reviewed functions, not a claim that the solver selected that example.

Both runs used contract hash `e56e48074333f9f8ad2c50fa5e518746ab51bd0e3f1f5514ce983db509c4dd75`. Neither the property nor its assumptions changed. The original result supports regression attribution; the fixed result holds within scope. Full engine bundles, queries, versions, timings, source identities, and replay results are in `evidence/bug.json` and `evidence/fix.json`.

## Transport and limits

GitHub’s real `opened` webhook returned 202. The first fix `synchronize` delivery returned 502 during a local service restart. A completed, published fixed review was observed after the service recovered; we do not attribute that recovery solely to the failed delivery. A requested GitHub redelivery subsequently returned 202. `evidence/webhook-deliveries.json` records the delivery IDs, GUIDs, actions, exact heads, statuses, and retry flag.

The AI review was incomplete because serialized review input exceeded its configured byte budget. The OpenAI testing adapter generated the explanation, but this is not a complete AI review or a live Cerebras demonstration. The solver conclusions and source replay were independently recorded. Snapshot omissions and incomplete broad context remain visible in the full bundles. No model limits or spending caps were increased for this demo.

## Show it in five minutes

1. Run `npm run wallet` and open http://127.0.0.1:4324.
2. Select **Original change** and preview $3.00 from $10.00. Point out the one-cent loss.
3. Open **Review the finding**. Read the actual input and source replay; use **Try the solver’s failing input** to demonstrate it in the app.
4. Open the real PR and its commits. Show the one-line [fix commit](https://github.com/f1shyfang/formal-verification-pr-workflow/commit/85d732cb79aea188c3c511f6a16b31dd8d943416) and the updated advisory.
5. Select **Fixed revision**. Repeat the same input, inspect the passing result and unchanged contract hash, then continue the human review.

The app retains both reviewed commits even though a later commit packages the evidence and presenter controls. It labels the selected SHA explicitly. The fixed source comparison shows the original reviewed version versus the fix, while the recorded merge-base result remains separately labeled.

## Validation

Wallet tests: 3 passed, including executing the recorded counterexample against its exact source and comparing the two saved contracts. TypeScript checking passed. Browser verification covered $10/$3 on both revisions, the solver-selected zero/zero input, revision navigation, and mobile layout without document overflow.

The repository suite passed 33 tests with 2 PostgreSQL integration tests skipped (no test database URL supplied). It was run with Node 22.23.2, matching the live engine and `.nvmrc`. An initial Node 26 run failed two inherited sandbox replay tests because package metadata reads were denied; the focused verifier suite passes all 9 tests on Node 22. No sandbox restrictions were relaxed.
