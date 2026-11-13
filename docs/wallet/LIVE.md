# Resettable live wallet demo

## Present entirely in the browser

Start the wallet server once with `npm run wallet`, then open http://127.0.0.1:4324/?live=1. Click **Reset demo** to open a fresh buggy PR and watch verification. When the source-confirmed violation appears, click **Push fix**. The page follows the new revision until its passing result and advisory are published. Use **Resume verification** if a run stops or times out.

Actions run on the local server and continue if the tab is closed. The server keeps GitHub and engine credentials private. Requests must originate from the local app, carry its action token, and match the current run. Duplicate clicks are rejected while an action runs. Old runs remain intact.

## Terminal alternative

Keep the existing local verification engine and GitHub webhook running. Use Node 22.23.2 (`nvm use`) and authenticated `gh`. The approved contract and the engine’s model spending limits stay unchanged.

Start the wallet once in a terminal:

```sh
npm run wallet
```

Open http://127.0.0.1:4324/?live=1. In a second terminal, inside this checkout:

```sh
npm run wallet:reset
```

This creates a new `MichaelF/wallet-live-…` branch and a real PR against `MichaelF/wallet-demo`, pushes the buggy calculation, and watches the engine until the violation has confirmed source replay and the advisory is published. The page updates automatically from the presenter command’s observed state. It shows a pending result before actual evidence arrives. Preview $3 from $10, inspect the finding, and try the actual solver input.

When the audience is ready:

```sh
npm run wallet:fix
```

This pushes a separate correction commit to that same PR, opens the new revision in the live view, and watches until it verifies under the identical contract and the advisory publishes. Preview the purchase again.

For the next presentation, run `npm run wallet:reset` again. Every reset gets a fresh PR and independent evidence. A small session note stays in the PR after the calculation is fixed, so the final PR is not an empty diff. Existing PRs, comments, commits, and saved evidence are retained; there are no force pushes, database resets, merges, or automatic PR closures. The original saved demonstration remains at `/`.

## Interruptions and recovery

- `npm run wallet:status` prints the active PR and the next command.
- `npm run wallet:watch` resumes creation or monitoring after a timeout, network interruption, or Ctrl-C. The fix is never pushed by the watcher unless an interrupted `wallet:fix` had already started that operation.
- A watcher waits up to 180 seconds, then exits with a resumable message. `WALLET_WAIT_SECONDS` can change that wait. It does not invent a result or silently replace a failed webhook with a local synthetic delivery.
- If a GitHub delivery failed, inspect/redeliver it in the repository webhook settings, then resume watching. The live page displays the last observed status, not invented progress percentages.
- Do not edit the internal demo worktree or push to its branch manually. External head changes or a changed contract stop advancement rather than mixing evidence.
- Keep one presenter command running at a time. The local operation lock prevents simultaneous resets/fixes; a dead-process lock is recovered on the next command.

Credentials are discovered from `.env.runtime` in this checkout or another worktree of this repository. Set `WALLET_RUNTIME_FILE=/absolute/private/path/.env.runtime` to choose explicitly. The engine URL must be loopback. Tokens never reach browser code, Git commits, or terminal output.

Run state and captured results live under ignored `artifacts/wallet-live/runs/<id>/`; `active.json` selects the displayed run. Each PR branch is built from the pushed demo base, using a separate worktree. Therefore a reset does not check out another branch in your working directory or overwrite your work. Push changes to the demo base before expecting them in newly created PRs.

## Validated rehearsal

[PR #4](https://github.com/f1shyfang/formal-verification-pr-workflow/pull/4) exercised these commands end to end:

- Bug `dd46127ae1211edf64ed1a9fa9037cac743e712d`: violated, source replay confirmed, advisory published.
- Fix `ef6308ae91763ec959d24d9168ff351d5dd776c9`: verified, advisory published, identical contract hash.
- AI review completed for both revisions. The session PR contains only the calculation change and a small presentation note.
- Interrupting the presenter after pushing the fix and resuming with `wallet:watch` completed without another commit. Repeating `wallet:fix` after success did not push again. A simultaneous reset was rejected by the operation lock.
- Five focused tests and TypeScript checking passed. The browser showed pending status, automatic transition to the new revision, the final verified result, and a mobile layout without page overflow.

The active run’s raw results remain under `artifacts/wallet-live/runs/20261113-131700981-b6407a/`. Earlier sessions remain in their own run directories. The original zero-diff rehearsal is preserved as PR #3; the retained session note addresses that presentation edge case.

The browser buttons were also exercised end to end on [PR #5](https://github.com/f1shyfang/formal-verification-pr-workflow/pull/5): **Reset demo** created the PR, the source-confirmed failure enabled **Push fix**, and clicking it produced a verified result with a published advisory. Both operations were initiated in the app. Six focused tests cover the workflow and browser-action authorization, stale-run rejection, duplicate requests, phase gating, and recoverable command errors; TypeScript checking passed.

## Reading progress

The live view follows six steps: push the buggy PR, check the approved contract, confirm the source violation, push the correction, verify the same contract, and publish the fixed result. “Your turn” marks the deliberate pause before pushing the fix. Queued and running execution are distinct from solver outcomes, and a counterexample is not marked confirmed until source replay supports it. A verified fix still waits for its GitHub advisory before the last step completes. The view shows the last observation time and keeps raw engine status in a disclosure; it does not manufacture percentages or timed animations.

The progress view was exercised through a complete browser-driven run on [PR #6](https://github.com/f1shyfang/formal-verification-pr-workflow/pull/6), including the “Your turn” pause and the final published pass. Both bug and fix observations retained the engine’s solver stage statuses. Eight focused tests pass, including guards against marking queued work, unconfirmed counterexamples, and inconclusive checks as successful steps.

Each progress step is also an inspection control. Select it to open the original code comparison, approved contract, solver-generated failing input, bug-to-fix comparison, fixed verification evidence, or GitHub publication status. The panel labels its exact source revision separately from the live workflow status. Selecting a future step explains which revision or evidence is still pending; it does not run a command. The selected panel remains stable as status refreshes. Enter activates a step, and Escape or Close details returns focus to it.

The six panels were browser-checked against the current saved live run, including original-versus-fixed revision identity, keyboard focus return, and a 390px viewport without page overflow.
