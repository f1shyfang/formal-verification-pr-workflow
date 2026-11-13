# Scoped PR verification demo

Cerebras-assisted PR review with solver-backed verification of scoped contracts. This MVP checks **one approved bigint/boolean function**, stores immutable revision evidence in PostgreSQL, and maintains one advisory GitHub summary. Solver outcomes and AI findings remain separate.

Requirements: Node 22+, PostgreSQL, and `gh` authenticated for the controlled repository. Sign in to the local dashboard after starting it with `npm run local:demo`:

```sh
npm run signin
```

The command checks the local `viewer` account against `LOCAL_DASHBOARD_TOKEN` from `.env.runtime` (or the environment override) and prints the authenticated dashboard URL. Pass a username as an argument if needed, for example `npm run signin -- viewer`. Source replay currently uses macOS `sandbox-exec`; on other systems, violations remain unconfirmed when an equivalent OS sandbox is unavailable. Never interpret that fallback as replay confirmation.

## Local evidence demonstration

```sh
npm ci
npm run typecheck
npm test
npm run demo
npm run dashboard:fixtures
```

Open the printed loopback URL. Fixture mode is visibly labelled, uses synthetic revision IDs, and makes no paid AI calls or GitHub writes. `artifacts/evaluation.csv`, `artifacts/evaluation.json`, `artifacts/demo/`, and per-fixture verifier artifacts contain actual local solver results and timings. AI comparison fields remain `not_run` until genuinely measured.

For database and integration tests, supply an isolated-test-capable PostgreSQL connection:

```sh
TEST_DATABASE_URL=postgresql://localhost/postgres npm test
```

Each database test creates and removes its own random schema. Without that variable, PostgreSQL integration tests are explicitly skipped.

## Local engine and live GitHub demonstration

On this Mac, login agents now supervise the engine, dashboard and webhook tunnel. Inspect them with `node scripts/local-services.mjs status`; [service controls](docs/local-services.md) cover restart and removal. To use the foreground examples below, first unload the agents with `node scripts/local-services.mjs stop`.

The user authorized `f1shyfang/formal-verification-pr-workflow` (repository ID `1456470319`) as the controlled repository and automatic advisory comments. `npm run local:demo` uses those defaults, the trusted `config/demo-contract.json`, the existing `gh` keychain authorization in memory, and a dedicated `formal_pr_demo` database. An existing `.env.local` can select a different database; the command below explicitly selects local PostgreSQL. It migrates that database and starts the engine and authenticated dashboard on loopback ports 3000 and 4318.

```sh
DATABASE_URL=postgresql://localhost/formal_pr_demo npm run local:demo
```

Generated engine/webhook/dashboard credentials are stored only in ignored `.env.runtime` with mode 0600. Dashboard HTTP Basic username is `viewer`; password is `LOCAL_DASHBOARD_TOKEN` from that file. Set your own `LOCAL_DASHBOARD_TOKEN` environment variable before launching to use a chosen local password. No GitHub or model key is stored by this helper. Stop both services with Ctrl-C.

For manual configuration, copy `.env.example` into an ignored environment file, set the required values, and use Node's environment-file loading:

```sh
node --env-file=.env.local --import tsx apps/engine/cli.ts migrate
node --env-file=.env.local --import tsx apps/engine/main.ts
```

`DATABASE_URL`, `GITHUB_TOKEN`, `ALLOWED_REPOSITORY_ID`, `ALLOWED_REPOSITORY`, `GITHUB_WEBHOOK_SECRET`, `ENGINE_READ_TOKEN`, and `APPROVED_CONTRACT_PATH` configure the engine. `PUBLISH_ADVISORY=true` explicitly enables posting. Use a minimally scoped repository credential for a deployment; the local helper uses the developer's existing GitHub authorization.

The contract is trusted operator configuration, never a PR-provided or model-approved obligation. The bundled contract explicitly identifies its demo provenance and checks `demo/remaining.ts`. Changing any property, assumption, mapping or approval changes its canonical hash and the configuration identity. Keep the running engine's approved configuration outside the control of PR code.

The engine exposes:

- `POST /webhooks/github`: raw-body HMAC verification, repository allowlist, durable delivery/review acceptance.
- `GET /v1/reviews?repository_id=...`: scoped bearer-authenticated list.
- `GET /v1/reviews/{id}`: scoped detail, immutable artifacts and latest bundle.
- `GET /healthz`: minimal health response.

The login agents configure real GitHub delivery through a temporary HTTPS tunnel that exposes only the webhook endpoint. [Webhook setup and lifecycle](docs/webhooks.md) describes forwarding and recovery; [service controls](docs/local-services.md) cover login startup and crash restarts. The read API and dashboard stay local. The real push-to-review path and GitHub redelivery have been exercised; a manually signed local delivery remains a separate handler test.

```sh
node --env-file=.env.local --import tsx apps/engine/cli.ts reconcile
node --env-file=.env.local --import tsx apps/engine/cli.ts retry REVIEW_ID
```

Reconciliation discovers missed current revisions and repairs publication. Operator retry preserves cumulative attempts, artifacts and budget reservations. Previously reserved model attempts are not billed again automatically. There is no scheduled missed-delivery recovery.

## Bounded model calls

Cerebras is the default provider. `MODEL_PROVIDER=openai` selects the optional OpenAI testing adapter; such runs do not count as a live Cerebras demonstration. Set the chosen provider's API key, explicit model, and input/output prices per million tokens. Provision the OpenAI key through the secure setup flow and save it only to an ignored local environment file. The live test used `gpt-6-luna` with `OPENAI_REASONING_EFFORT=none`, a $0.50 session cap and $0.05 per-review cap. Its usage-based cost estimate and durable reservation totals are recorded in [the live AI evidence](docs/live-ai-test.json). The subsequent [bug/fix exercise](docs/live-ai-bug-fix.json) records the detected boundary violation, the clarified replay explanation, restored fix and cumulative cost.

Calls remain disabled unless credentials, model, verified prices, positive per-run cap and durable reservation storage are available. `SESSION_BUDGET_USD=3` is the authorized conservative spending ceiling; `PER_RUN_BUDGET_USD` defaults to $0.10. The store reserves an upper bound before each provider attempt, across review/explanation and retries. Unknown billing retains its reservation. Resetting or deleting reservation data would defeat that ceiling; keep it across restarts. Actual known usage and costs are recorded separately from reservations.

The adapter limits serialized input, validates structured findings against supplied changed-line evidence, and withholds invalid output. Provider failure preserves solver evidence. Model-generated text cannot approve contracts or change the verification outcome.

## Dashboard and Sites

The public static site is hosted at [Peanut on GitHub Pages](https://f1shyfang.github.io/formal-verification-pr-workflow/). The [workflow walkthrough](https://f1shyfang.github.io/formal-verification-pr-workflow/walkthrough.html) and [Pocket wallet demo](https://f1shyfang.github.io/formal-verification-pr-workflow/application.html) are also available. These pages contain no live dashboard data or credentials.

Run `npm run pages:build` to generate the static publishing files in ignored `artifacts/pages/`. GitHub Pages publishes the root of `MichaelF/github-pages`; deploy only the generated files to that branch. Source branch pushes do not automatically update the public site. The live authenticated dashboard still requires the server below.

`apps/dashboard/worker.ts` is a server-backed Worker entry point. Build it with `npm run dashboard:build`; output is `apps/dashboard/dist/server/index.js`. Configure server-side `ENGINE_URL`, `ENGINE_READ_TOKEN`, `ALLOWED_REPOSITORY_ID`, and `ALLOWED_VIEWER_IDS`. The hosted identity header must come only from Sites dispatch. Map every viewer ID to real repository authorization; ChatGPT identity alone is insufficient.

The local adapter strips incoming hosted identity headers and uses its separate local credential. All routes authorize before proxying and use `Cache-Control: no-store`. The engine read token never reaches browser JavaScript.

The [private live dashboard](https://peanut-private-review-dashboard.redbat35.chatgpt.site/) is deployed through Sites with owner-only ChatGPT sign-in. Its server-side proxy reaches the authenticated local dashboard through a dedicated HTTPS tunnel. The Mac must remain awake and online; a restarted Quick Tunnel may require updating the hosted connection. See [private deployment and recovery](apps/hosted-dashboard/README.md).

## Scope and evidence

Supported source is one top-level function declaration, primitive bigint/boolean parameters with matching explicit return type, and one bounded return expression. Supported operations are decimal bigint/boolean literals, parameter references, parentheses, unary minus/not, addition/subtraction, typed comparisons/equality, Boolean conjunction/disjunction and conditionals. Everything else fails closed. Contracts use typed trees and explicit bigint bounds; all JSON bigints are decimal strings.

The verifier checks assumption satisfiability before looking for a counterexample. Each Z3 check has a five-second limit; the isolated process has a separate 30-second deadline covering cold startup and both checks. Contradictory assumptions are invalid contracts; timeout/unknown is inconclusive; source replay mismatch is an error. The merge-base function is the regression baseline. A source-confirmed violation at head plus a verified baseline under the same contract supports regression attribution. The parser/translator, evaluator, OS isolation, Z3 and its runtime are trusted components; no independent proof certificate is checked.

See [architecture](docs/architecture.md), [demo script](docs/demo.md), [verification report](docs/verification-report.md), and the original [implementation plan](CEREBRAS_PR_VERIFICATION_IMPLEMENTATION_PLAN.md). Production work deferred includes scheduled reconciliation, multi-tenant authorization, general TypeScript semantics, broad quality benchmarking, and stronger GitHub race reconciliation.

Provider references checked during implementation: [Cerebras structured outputs](https://inference-docs.cerebras.ai/capabilities/structured-outputs), [Cerebras model catalog](https://inference-docs.cerebras.ai/models/overview), [OpenAI Chat API](https://developers.openai.com/api/reference/resources/chat), [GitHub HMAC validation](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries), and [Z3 solver API](https://z3prover.github.io/api/html/js/interfaces/Solver.html). Account access and billing are separate from documentation support.
