# Real GitHub webhook with a local engine

The controlled repository `f1shyfang/formal-verification-pr-workflow` now subscribes to `pull_request` events. Pushing commits to an open PR produces a `synchronize` event, which automatically queues a review and updates its existing advisory comment.

The engine, PostgreSQL and dashboard stay local. A Cloudflare Quick Tunnel reaches a separate loopback gateway on port 4319. That gateway forwards only `POST /webhooks/github`; it never forwards the read API or dashboard. The engine verifies the original raw-body HMAC and repository allowlist before recording durable work. The existing model reservation ledger and $0.50 session cap remain in force.

## Start or restart

The engine and tunnel are now installed as login agents. Check or refresh them from the repository root:

```sh
node scripts/local-services.mjs status
node scripts/local-services.mjs install
```

They start at login, restart after crashes, and refresh GitHub when the tunnel URL changes. [Service controls and recovery evidence](local-services.md) cover restart, stop and uninstall. For foreground development after unloading those agents, the original commands remain `DATABASE_URL=postgresql://localhost/formal_pr_demo npm run local:demo` and `npm run webhook:local`.

The webhook helper starts the webhook-only gateway and temporary HTTPS tunnel, then creates or updates the managed repository hook using the existing `gh` authorization. It takes its HMAC secret from ignored `.env.runtime`, sends hook configuration through stdin, and preserves the webhook ID in ignored `.env.webhook-state.json`. Keep that state file to reuse the same hook. The read token, OpenAI key and database credential are not passed to the tunnel process.

The Quick Tunnel URL changes on restart. The helper waits for the new public endpoint and updates the existing hook to that URL. It preserves unrelated hooks and refuses to overwrite a managed hook whose URL was changed externally. Graceful shutdown attempts to deactivate the managed hook. After a crash, repository settings may continue showing the hook as active until the helper restarts or an operator disables it.

Availability follows this logged-in Mac and its managed processes. Already accepted inbox work survives an engine restart. Deliveries missed while the Mac or tunnel is unavailable can be redelivered from GitHub's webhook settings or recovered through the reconciliation CLI. Scheduled missed-delivery recovery remains deferred.

## Durable receipt and processing

Authenticated actionable events are committed to `webhook_inbox` before the server returns `202`. The inbox stores the delivery ID, payload hash and minimal normalized metadata; source snapshot fetching and model calls happen afterward. A leased worker fetches exact immutable source artifacts and atomically creates the normal delivery/review record. Fencing prevents a reclaimed intake worker from storing a snapshot. Replaying a delivery ID converges on the existing intent or completed delivery, without new model requests.

Ping and irrelevant events are audited without running a model. Failed intake attempts retain an explicit error; the worker retries transient failures up to three times. Contract/model configuration changes invalidate old discovery intents, and reconciliation enqueues current approved work.

## Observed end-to-end test

Webhook `711289619` received a real GitHub ping with `202` in 0.46 seconds. An empty commit changed PR #1's head to `fdc67131c5add7eadec171f3715d17336f85ec98`, preserving the fixed function. GitHub then delivered an authentic `pull_request/synchronize` event; it received `202` in 0.54 seconds. The normal worker verified the function, completed live OpenAI review/explanation, and updated comment `6851133726` automatically. No operator-signed request or reconciliation CLI triggered this run.

A GitHub redelivery of the same GUID received `202` in 0.48 seconds. There was still one logical review for that head and one summary comment; model reservation count stayed at 10. Public read API requests returned `404` and unsigned webhook requests returned `401`.

See [recorded delivery and cost evidence](live-webhook-test.json). Full local source/query/result artifacts are in ignored `artifacts/live/real-github-webhook.json`. The temporary public URL is routing configuration rather than a user-facing dashboard URL.
