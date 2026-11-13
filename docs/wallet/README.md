# Pocket wallet: real PR walkthrough

For repeatable live presentations, use [the reset/fix commands](LIVE.md): `npm run wallet:reset`, then `npm run wallet:fix`. Each reset opens a fresh PR and preserves prior runs.

This runnable wallet uses `demo/remaining.ts` for purchases. Amounts are whole bigint cents. The demo PR intentionally introduces an extra `1n` deduction, then restores exact subtraction in a separate commit. The unchanged trusted `config/demo-contract.json` requires `result = balance - amount` with `0 ≤ amount ≤ balance ≤ 1,000,000`.

## Present the workflow

```sh
nvm install
nvm use
npm ci
npm run wallet
```

Use Node 22.23.2 from `.nvmrc`, matching the live engine. Node 26 can run the wallet but the inherited macOS verifier sandbox rejects its package metadata reads; use the pinned runtime for verification and tests.

Open http://127.0.0.1:4324. Choose **Original change**, preview $3.00 from $10.00, and observe $6.99. Open **Review the finding** for the actual solver-generated counterexample (which may differ from the friendly $10/$3 example), recorded source replay, baseline, and contract hash. Open **Decide what happens next**, then **Inspect the fixed revision** to rerun the same purchase and see $7.00.

Both revisions execute their exact Git source through TypeScript transpilation, not a second hand-coded approximation. Saved evidence is checked against the source hash and Git revision before it is served. Clone with full history; shallow clones may lack the original bug commit. If evidence has not yet been captured, the wallet labels the working calculation unverified.

The browser displays captured real engine outcomes, not a continuously refreshed GitHub status. Source replay and whole-input verification are separate from the customer-facing local preview. The app has no payment integration or persistent account state; each preview starts from the entered balance. Input parsing, UI, and persistence are not covered by the scoped proof.

## Capture the actual PR stages

The existing local engine and configured GitHub webhook perform the review and publish the advisory. After pushing each stage, capture its exact current PR head using the read-only local engine credential:

```sh
node scripts/capture-wallet-evidence.mjs bug PR_NUMBER /private/path/.env.runtime
# Push the correction to demo/remaining.ts, then:
node scripts/capture-wallet-evidence.mjs fix PR_NUMBER /private/path/.env.runtime
```

The capture command waits for a completed, published review. It requires a verified baseline, confirmed source replay for the bug, and a verified fixed head. Files are written once so a later run cannot silently replace the recorded revisions. Credentials stay local and are never included in browser responses or evidence files.

For a new live performance, create a new `MichaelF/` branch and PR, push the buggy expression, wait for the webhook result, and push the fix without changing the contract. The committed evidence retains the original demonstration; write fresh captures to a separate directory or checkout rather than overwriting those records.

## Checks

`npm run wallet:test` checks exact money parsing, contract input boundaries, HTTP routes, and execution of saved counterexamples against the reviewed source. `npm run typecheck` checks the repository’s TypeScript. A verified fixed calculation does not constitute approval of the whole application.

## Recorded run

See [RESULTS.md](RESULTS.md) for PR #2, the exact bug/fix commits, confirmed counterexample, same-comment history, webhook recovery, and known AI-context limitations. The **Try the solver’s failing input** control copies the actual saved counterexample into the wallet; it does not invent a demonstration input.
