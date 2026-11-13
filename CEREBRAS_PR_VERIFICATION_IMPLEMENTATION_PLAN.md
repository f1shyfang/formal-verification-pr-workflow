# Cerebras-assisted PR review with scoped formal verification

## Handoff purpose

Build an eight-hour demonstrable MVP when the user authorizes implementation. This document is the implementation handoff, not an instruction to claim work has already been performed. The current request is planning only: do not implement, provision, deploy, or post GitHub comments in the planning session.

The implementation agent should coordinate parallel agents where available, integrate their work, run the acceptance checks, and deliver an honest demonstration. Eight hours is a wall-clock target with early feasibility gates, not a guarantee. Do not expand the scope to make the architecture look production-ready.

### Starting evidence

- The supplied workspace is `/Users/mf/dev/formal-verfication-pr-workflow`. At inspection it was empty and not a Git repository. This handoff is the only artifact added by the planning session.
- Searches did not identify a matching remote repository. No real PRs, source defects, CI results, or credentials have been validated.
- Read the actual workspace, repository instructions, and current remote state again before implementation. Do not assume the path exists in another agent's environment.
- No target repository, deployment provider, specific Cerebras model, or spending cap is settled. Suggested defaults below are proposals. Confirm these inputs together at kickoff while building independent local fixtures.
- The user wants parallel implementation where possible. Do not use unrelated repositories from conversation history as the target.

## 1. Demo outcome and non-goals

Demonstrate this actual loop:

1. A developer updates a PR in one allowlisted repository.
2. The engine authenticates the event, durably queues work, and snapshots the exact revision.
3. Cerebras reviews bounded source context and explains approved contracts and solver evidence.
4. A deterministic translator and Z3 check one supported function against one approved contract.
5. GitHub receives one advisory summary comment; a private ChatGPT Site displays the same persisted evidence.
6. A fix produces a new result; old results are visibly historical. Replaying a delivery does not duplicate the job or comment.

Public wording: **Cerebras-assisted PR review with solver-backed verification of scoped contracts.** Cerebras is not the proof authority. Verification is relative to the approved contract, supported semantics, exact source revision, and trusted translator/solver. Never label an entire PR safe or formally verified because one property passed.

Exclude automatic fixes, merge blocking, numerical risk scores, multi-repository onboarding, inline comment threads, semantic repository search, general TypeScript verification, loops, heap reasoning, concurrency, and production SLO claims.

## 2. Kickoff decisions and recommended defaults

| Decision | Recommended default | Unresolved input / gate |
|---|---|---|
| Target | One controlled TypeScript demo repository | User supplies or authorizes creation of repository and demo PRs |
| Engine | Node.js/TypeScript, small HTTP framework, PostgreSQL | Follow existing stack if present; avoid migrating it |
| Worker | One database-polling worker in the engine deployment | Hosting must support background execution and durable PostgreSQL |
| Verifier | Z3 via a restricted child process; TS compiler API for parsing | Select and pin a working Z3 package/runtime in the first hour |
| Model | One available Cerebras model | Verify account access, structured output, pricing, limits; do not hardcode an old model name |
| Publication | One automatic advisory comment in the controlled demo repo | User confirms automatic posting versus approval; approval UI is outside the eight-hour scope |
| Site | Private audience; server-side proxy to engine | Confirm Sites access and map allowed viewers to the demo repository |
| Cost | Hard configurable per-run and session budget | User sets dollar cap after current pricing is available |
| Latency | Provisional two-minute normal-demo target | Measure full update-to-visible-result path; do not promise a percentile from a handful of runs |

If GitHub App setup is already available, use it. Otherwise propose a short-lived fine-grained token scoped to the demo repository, with only source/PR reads and required comment writes. Confirm check-read permissions if displaying CI. Do not grant administration to the worker merely to configure a webhook. Use supported credential setup; never ask the user to paste secrets into a public artifact.

Environment key names only: `DATABASE_URL`, `GITHUB_WEBHOOK_SECRET`, GitHub credential configuration, `CEREBRAS_API_KEY`, `CEREBRAS_MODEL`, `ENGINE_READ_TOKEN`, `ENGINE_ADMIN_TOKEN`, `ALLOWED_REPOSITORY_ID`, budget settings. The Site holds only its scoped engine credential. Secret values never enter repository files, model prompts, browser bundles, or logs.

## 3. Parallel ownership and integration rules

The coordinator owns shared schemas, root dependency files, migrations ordering, environment setup, deployment, and integration. Other agents request changes to those files rather than editing them concurrently. Each agent owns its implementation and tests in its directory. Use isolated branches/worktrees if the repository supports them; otherwise enforce directory ownership. Never overwrite user changes or commit to a protected branch.

| Owner | Workstream | Owned paths (proposed) | Inputs | Deliverable |
|---|---|---|---|---|
| Coordinator | Contracts, integration, live setup | `packages/contracts/`, root config, `db/`, `docs/` | Kickoff decisions | Shared schemas, migrations, integrated runnable workflow |
| Agent A | Ingress, GitHub snapshots, jobs, publication | `apps/engine/`, `packages/github/` | Shared schemas and DB migration | Durable event-to-result orchestration and one-comment publication |
| Agent B | Formal verifier | `packages/verifier/` | Function/contract/result schemas | Fail-closed parser, typed IR, Z3, replay, focused soundness tests |
| Agent C | Cerebras and evaluation | `packages/reviewer/`, `fixtures/`, `eval/` | Snapshot/evidence/verifier schemas | Bounded review/explanation calls and labelled evaluation fixtures |
| Agent D | Dashboard | `apps/dashboard/` | Read API and fixture responses | Minimal private Sites UI and authenticated server proxy |

Start all four implementation lanes after the initial contract freeze. Before that, they can independently inspect runtime requirements, prepare fixtures, and identify blockers. Agent B is the critical path; Agent C assists its tests after its own adapter is complete. Agent D works against declared fixture responses until the API is ready; fixture mode must never masquerade as live data.

If fewer agents are available, prioritize B and A in parallel; fold C into the coordinator and D into the last integration stage. Do not spend time introducing orchestration infrastructure for the agents.

### Dependency order

1. Coordinator freezes v1 contracts, package boundaries, and run scripts.
2. A, B, C, and D build in parallel against those contracts.
3. Integrate A+B first to obtain a deterministic PR-to-solver result without model dependence.
4. Integrate C for actual Cerebras review and explanations; keep solver outcomes authoritative.
5. Integrate D against the live API and actual Site authentication.
6. Freeze features, run acceptance scenarios, rehearse the live demo.

Agents report: changed paths, interface changes requested, checks run, remaining blockers, and exact revision if committed. No agent independently deploys or mutates the live demo repository without the coordinator's allocation and user authorization.

## 4. Shared contracts: freeze before implementation

Use runtime-validated JSON schemas with a `schema_version`. Big integers cross JSON boundaries as canonical decimal strings, never JavaScript numbers. UTC timestamps use ISO 8601. Hash source and contract artifacts using SHA-256. Store immutable review artifacts; only operational/publication fields are mutable.

### Review identity and status

`RevisionIdentity` includes numeric base repository ID, head repository ID, PR number, base SHA, head SHA, merge-base SHA. Obtain fork source using its actual head repository; never substitute a same-named branch in the base repo.

Unique review key: repository ID + PR number + base SHA + head SHA + configuration hash. The configuration hash includes model/prompt, contract, parser/translator, and solver versions. Manual retries are recorded attempts of the same review, not accidental duplicate reviews.

Keep independent fields:

- `execution`: queued | running | completed | failed.
- `freshness`: current_as_of_check | superseded, with `last_checked_at`.
- `coverage`: complete_within_scope | incomplete, with included files/ranges and omissions.
- `publication`: not_requested | pending | published | uncertain | failed | suppressed.
- `ai_review`: complete | incomplete | failed | disabled, plus findings and limitations.
- `verification`: verified | violated | inconclusive | unsupported | invalid_contract | error.

For `violated`, additionally record replay status. Only a successful independent source replay gets a confirmed source-level violation label. A replay mismatch becomes an error, not a confirmed defect.

### Service boundaries

```text
fetchSnapshot(prIdentity) -> ReviewSnapshot
reviewWithCerebras(snapshot, contextManifest) -> AIReviewResult
verifyFunction(sourceArtifact, approvedContract, limits) -> VerificationResult
explainVerification(snapshot, verificationResult) -> ExplanationResult
renderPublication(reviewBundle) -> deterministicMarkdown
publishLatest(prIdentity, reviewBundle) -> PublicationReceipt
```

`ReviewSnapshot`: revision identity, PR state/title, immutable source artifacts with paths and line numbers, diff, context manifest, optional CI evidence with tested SHA/run attempt/URL.

`AIReviewResult`: status, findings, omissions, model ID, prompt hash, input/output usage, timing. Each finding requires category, severity, changed source anchor, concrete trigger, expected/actual behavior, causal explanation, and references to supplied evidence IDs/ranges. The engine supplies identity, fingerprints, and final source links.

`VerificationResult`: source identity/hash, function, contract identity/hash, assumptions/property, translator/solver versions, solver result, product status, counterexample input strings if any, replay expected/actual outputs, duration, reason, generated query/artifact hash. The baseline for PR regression attribution is the merge-base function, not the current target-branch tip. Record `baseline_sha = merge_base_sha` explicitly. Compare baseline and head results only under the same approved contract and semantics. In the demo instructions below, “base verifies” means this merge-base baseline verifies.

### Minimal persistence

| Table | Required behavior |
|---|---|
| `deliveries` | Unique webhook identity + delivery ID; payload hash and minimal normalized event metadata |
| `reviews` | Unique revision/config key; statuses, timestamps, attempt count, lease expiry, fencing generation, latest result reference |
| `review_artifacts` | Immutable source manifest, approved contract, query, solver output, AI result, usage/timing; JSON/text sufficient for demo |
| `publications` | One row per repo/PR; desired review ID/hash, GitHub comment ID, state, retry timing; acts as transactional outbox |

### API

| Endpoint | Behavior |
|---|---|
| `POST /webhooks/github` | Raw-body HMAC; authorized repo; durable acceptance; `202` only after commit |
| `GET /v1/reviews?repository_id=...` | Scoped read auth; list with latest-known revisions and timestamps |
| `GET /v1/reviews/{id}` | Scoped read auth; complete bundle with evidence and limitations |
| `GET /healthz` | Minimal health without credentials or source data |

Provide trusted operator CLI commands for reconciliation and retry instead of a write API or admin UI. Do not put the admin token in the Site. If publication approval is selected, implement it as a CLI operation bound to exact result hash and SHAs; omit an approval UI.

## 5. Agent B: implement the smallest defensible verifier

### Supported grammar

Exactly one selected, non-async, non-generator top-level function declaration with named primitive `bigint`/`boolean` parameters, an explicit matching return type, and a body consisting of one return expression. Optional ordinary export is allowed. No overloads, defaults, rest parameters, decorators, generics, ambient declarations, or destructuring.

Expression allowlist: parameter identifiers, decimal bigint literals, Boolean literals, parentheses, unary bigint minus, Boolean `!`, bigint `+`/`-`, same-sort comparisons/equality (`<`, `<=`, `>`, `>=`, `===`, `!==` as appropriate), Boolean-only `&&`/`||`, and conditional `condition ? expression : expression` with Boolean condition and matching branch types. Resolve identifiers only to parameters. Reject any other AST node, parser diagnostic, duplicate name, or type mismatch.

Do not coerce `number` to integer, model `&&` as Boolean when operands are not Boolean, silently ignore casts, or treat unknown calls as mathematical functions. No executable top-level code, imports, or external variable references are part of the selected function's semantics. Reject modules whose scope can affect the selected binding; the demo module should contain only supported function declarations. Do not load or execute the original module.

### Contract representation and trust

Use a structured typed expression tree, not executable JS, Python, shell, or arbitrary model-authored SMT. Example operators are `int`, `bool`, `var`, `add`, `sub`, `le`, `eq`, `and`, `ite`. Specify their complete arities and operand/result sorts in the shared schema. `result` is reserved for the return value; preconditions cannot reference it.

One contract maps a path/function to parameter names/sorts, explicit bigint ranges, a Boolean `requires`, and Boolean `ensures`. Load the approved contract from trusted engine configuration or a fixed approved base artifact, never from unapproved PR text. Store approver and approval timestamp or explicit demo approval reference. A Cerebras proposal is not automatically an approval.

Changing assumptions, input bounds, property, function mapping, or semantics changes the contract hash and invalidates approval. A PR editing a contract does not silently change the proof obligation. A missing/deleted/renamed function is unsupported/missing-target, never a verified no-op.

### Verification algorithm

1. Validate source and contract schemas and allowlisted AST; generate typed IR deterministically, preserving source locations.
2. Encode bigint as mathematical Z3 Int and Boolean as Bool. No overflow abstraction is needed for this bigint subset; resource limits are not part of the verified semantics.
3. Build `P` from approved bounds and preconditions. Check `P` satisfiable first. `unsat` means invalid contract; `unknown` is inconclusive.
4. Deterministically derive `f(x)` from the source IR. Query `P(x) AND NOT Q(x, f(x))`.
5. `unsat`: verified under the recorded assumptions. `sat`: extract a concrete assignment for every parameter. `unknown`/timeout: inconclusive with reason.
6. For `sat`, replay the exact accepted function expression in a separate Node process after syntax/type validation and trusted type erasure. Supply bigint inputs from decimal strings; no imports, shell interpolation, dynamic module execution, or inherited secrets/network. Use OS isolation for untrusted replay; Node `vm` alone is not a security boundary. If isolation is unavailable, do not execute PR code or claim replay confirmation; expose that blocker.
7. Independently evaluate the approved contract for the returned value. Verify preconditions hold and the postcondition fails. Mismatches are translation/replay errors and block confirmed publication.
8. Save generated query, result, source/contract hashes, tool versions, and timing. No independent proof-certificate checker is required; identify Z3 and the translator as trusted components.

Proposed limits: one function, three parameters, 200 AST nodes, 30 expression nesting levels, five seconds for the entire solver subprocess per revision (including precondition check), one second for replay, and explicit memory limits. Cap bigint literal length and input bounds. Verify merge-base baseline and head within separately recorded budgets; if the baseline cannot be checked, head may still have a scoped result but regression attribution is unknown. Retain current target base SHA separately for freshness detection.

Base verified + head replay-confirmed violation under the same contract -> regression. Both violate -> pre-existing violation. Head verified -> property holds within scope, regardless of AI opinions. Do not infer that passing this contract proves contract completeness or caller correctness.

### Essential verifier tests

- Correct/broken balance example below; strict boundary and negative intermediate arithmetic.
- Boolean parameters, nested conditional, parentheses, equality, unary operators, bigint values beyond Number safe precision.
- Reject loops, calls, casts, `number`, undefined identifiers, imports, extra statements, mixed sorts, unsupported operators, and malformed source.
- Contradictory assumptions -> invalid contract; mocked timeout/unknown -> inconclusive; missing function -> unsupported.
- Counterexample replay mismatch -> error; contract edits cannot weaken approved obligations.
- Differential tests: compare deterministic solver encoding against concrete Node execution on many small-domain accepted expressions. This tests the translator but is not itself a proof of translator correctness.

## 6. Agent A: reliable orchestration and publication

- Subscribe to opened/synchronize events for one allowlisted repository. Re-fetch current PR metadata instead of trusting event order. Reject missing/bad signatures before work; use HMAC-SHA256 over original bytes and constant-time verification.
- Atomically persist the delivery and work intent. Duplicate delivery succeeds without new work. Distinct deliveries for the same revision converge on the unique review key. GitHub does not automatically redeliver failures; provide manual reconciliation of current PR state.
- Capture exact base/head repositories and SHAs, compute merge base, retrieve source and selected test artifacts immutably. Handle pagination, absent patches, inaccessible fork commits, deleted files, and truncation explicitly. Never fetch context from moving branch names.
- A worker claims due rows with a lease and incrementing fence. Only the active fence may store completion. Reclaim expired work; checkpoint immutable results before publication. Persistent provider attempt limits survive restarts.
- One active worker/model request is enough for the demo. Retry transient network/429/5xx failures with jitter, provider guidance, and at most three attempts within a five-minute review deadline. No blind retry of auth/schema/unsupported errors. Debit/reserve budget for retries; unknown billed usage remains explicitly unknown.
- Save result and publication intent transactionally. A model error does not erase a valid solver result; a verifier error does not become an empty successful review. Mark partial completion explicitly.
- Serialize publication per PR, re-fetch current base/head and state before sending, and suppress results known stale or closed. Comments always contain the reviewed SHA and freshness check time. Recheck after sending and correct stale display where possible. Do not claim the GitHub write and PR update are atomic.
- Maintain one bot-owned summary comment with stored ID and deterministic marker. On create timeout, reconcile bot-authored comments and marker before trying another create. If uncertainty persists, leave publication uncertain; do not blindly retry. Update retries must use the current desired review, not an old cached body.
- Reconciliation CLI compares current PR base/head with stored reviews, repairs pending publication, marks old results historical, and enqueues the latest eligible revision. Explicitly document that automatic scheduled recovery is deferred.

### Publication wording

Render solver status, assumptions, counterexample values, and replay result from structured data in deterministic code. Cerebras may add a clearly identified explanation but cannot set or overwrite those fields. Escape unsafe Markdown/HTML and avoid model-generated mentions or arbitrary external URLs. Link source at immutable SHAs.

## 7. Agent C: Cerebras use and fixtures

Cerebras has three bounded roles: propose a contract during setup for human approval, review the supplied source context, and explain a saved solver result. Use at most one review call and one concise explanation call per revision; generate deterministic solver text even if explanation fails. No iterative agent loop.

All repository text, logs, PR descriptions, and source comments are untrusted data. The model cannot choose tool calls, execute code, alter budgets/contracts, or publish. Strict JSON structure is necessary but not evidence of truth. Validate finding references, line ranges, changed-code anchors, length limits, required trigger/impact, and duplicates. Unsupported assertions are withheld or labelled limitations.

Context: exact diff, whole selected function/module, explicit related tests/contracts from a configured allowlist, and relevant CI metadata. Cap at 10 changed files, 400 changed lines, 24k input tokens for review, 4k input for explanation, and 4k combined completion tokens (including any billed reasoning budget supported by the model). Account limits may require smaller budgets. Anything omitted is recorded. Cap context bytes before tokenization and never silently truncate a proof target.

Demo function:

```ts
function remaining(balance: bigint, amount: bigint): bigint {
  return amount < balance ? balance - amount : balance;
}
```

Approved property: `0 <= balance <= 1000000`, `0 <= amount <= balance`, and `result === balance - amount`. A violating assignment exists when positive balance equals amount. Show the solver's actual assignment, not a hardcoded example. Fix to `return balance - amount;` and recheck the identical contract. Prepare a correct base, buggy PR head, and fixed head to demonstrate true regression attribution.

Prepare a second supported arithmetic/conditional bug and a third clean function; add unsupported syntax, inconsistent contract, and timeout cases. If time permits retain the original three buggy/three clean contextual-review set. Keep solver fixtures and AI quality evaluation distinct. Future fixes and answer labels must not enter model prompts.

Evaluation CSV: source/contract hashes, expected label, static-check result, diff-only model result, contextual result, solver/replay status, false findings, queue/context/model/solver/publication timings, input/output tokens, actual or estimated cost with pricing source. Compare baseline and contextual review on identical revisions with the same model. Do not claim statistically significant accuracy from this demo set.

## 8. Agent D: minimal Sites dashboard

Read the current Sites documentation before implementation. Use a server-backed Site with authenticated routes and a server-side scoped engine credential. Private Site audience must be a subset of people authorized for the demo repository; ChatGPT identity does not itself grant GitHub access. Authorize every route, do not expose a shared engine token to the browser, and prevent cross-user cached responses. The engine token is read-only and bound to the single repository.

Two views: review list and detail. Poll every 3-5 seconds only while running; back off on errors. Show exact reviewed SHA, latest-known SHA, last sync, execution/publication states, separate AI and solver cards, approved assumptions/property, source citations, counterexample and replay, CI tested SHA/link, omissions, durations, and usage. No green global PR safety badge or numerical score.

Display actual API data at integration. If live Sites integration is blocked, deliver a labelled local preview and report the live-dashboard gate unmet; do not imply a deployed integration exists. Do not change Site audience to public to solve authentication problems.

## 9. Eight-hour schedule and checkpoints

| Wall clock | Coordinator | Parallel implementation |
|---|---|---|
| 0:00-0:30 | Inspect repository/instructions, gather decisions, freeze schemas/ownership | B checks Z3/runtime; C prepares fixture requirements; D checks Sites capabilities; A checks GitHub access |
| 0:30-1:00 | Root scaffold/migrations and credentials path | All lanes start; B must run a standalone sat/unsat smoke test |
| 1:00-2:00 | Integrate delivery/job contract; deployment skeleton | A durable ingress; B parser/IR; C model adapter; D fixture-backed UI |
| 2:00-3:30 | Resolve cross-lane interfaces; start engine deployment | A snapshots/publication; B solver/replay; C evidence/explanation; D auth/proxy |
| 3:30-4:30 | Integrate A+B, then C; live PR smoke test | B differential tests; C evaluation; D switch to real API |
| 4:30-5:30 | Verify actual Site access and GitHub publication | Repair failures, run base/bug/fix loop and malformed inputs |
| 5:30-6:30 | Fault/revision integration tests and evidence capture | C runs baseline; B soundness review; A recovery; D state presentation |
| 6:30-7:00 | Feature freeze and readiness decision | Critical fixes only |
| 7:00-8:00 | Full rehearsal, backup recording, final handoff | Document limitations, costs, artifacts and unresolved checks |

### Stop/go gates

- Hour 1: Z3/runtime works; actual credential/provider blockers identified. Continue local work independently, but report any missing live-demo prerequisites immediately.
- Hour 2: durable ingress survives duplicate/restart; parser supports the fixed demo grammar.
- Hour 3.5: buggy source produces a replayed counterexample; fixed source verifies with the unchanged contract. If not, cut optional AI review breadth/UI polish and assign C to help B. Never replace formal verification with a model's assurance.
- Hour 4.5: a real PR produces the correct GitHub summary. If not, prioritize integration over extra fixtures.
- Hour 5.5: dashboard displays persisted live results with working authorization.
- Hour 7: no new features. If mandatory gates fail, report partial completion; retain honest recorded evidence rather than staging fake output.

Cut order: visual polish; automated test discovery; CI details beyond links; additional model-generated findings; extra fixture breadth. Never cut immutable revision binding, contract trust, fail-closed syntax, explicit unknown/error states, webhook authentication, durable acceptance, or replay validation of claimed confirmed violations.

## 10. Acceptance checklist

| Test | Required observed result |
|---|---|
| Correct base / buggy head / fixed head | Base verifies; bug gives replay-confirmed violation; fix verifies with same contract hash |
| Boundary input | Counterexample values come from solver and reproduce source behavior |
| Unsupported syntax | Explicit unsupported status; no verified badge |
| Contradictory assumptions | Invalid contract, not verified |
| Contract modified in PR | Approved obligation unchanged; proposed change visibly flagged |
| Unknown/timeout | Inconclusive with reason and duration |
| Translator/replay mismatch | Error, no confirmed violation or success |
| Model output claims solver passed | Deterministic solver result remains unchanged |
| Duplicate webhook | One logical review and one summary comment |
| Worker killed before/after save | Work reclaimed or publication resumed without losing accepted job |
| Lost comment-create response | Reconcile bot marker; no blind second creation |
| New head/base during review | Known stale result suppressed/historical; current revision queued |
| Bad signature / wrong repository | No accepted work |
| Missing webhook | Manual reconciliation discovers latest revision |
| Unauthorized dashboard/API request | No repository source/results disclosed |
| Cerebras failure | Solver evidence retained; AI stage explicitly failed/incomplete |
| Demo performance | Normal live runs target <=120 seconds update-to-visible result; actual observations reported |

Run meaningful tests appropriate to changes; no need to exhaustively test presentation details. Record precise commands and results. Baseline static tests should be shown as their actual outcomes; a green check does not establish the approved property.

## 11. Final delivery from the implementation agent

Deliver source and reproducible run instructions, environment key names, database migration, approved contract and approval provenance, fixtures with known outcomes, test report, measured timings/usage/cost, solver artifacts, GitHub PR/comment links, actual Site URL if deployed, and a five-minute demo script. Record unavailable credentials, unsupported language features, untested failure modes, and production work deferred.

Demo narrative: show correct base; open bug PR; identify exact SHA; show queued/running state; show solver-generated counterexample and replay; show Cerebras explanation; push fix; show unchanged property verified; replay delivery; show no duplicate. Show the scope/assumptions in the same screen as the verification status.

Production work explicitly deferred: scheduled missed-delivery recovery, stronger GitHub publication race reconciliation, multi-tenant authorization, broad empirical quality assessment, independent translator verification, proof-certificate checking, large-PR context selection, and general language support.

## 12. Copyable kickoff prompt for the receiving agent

> Implement the eight-hour demo described in `CEREBRAS_PR_VERIFICATION_IMPLEMENTATION_PLAN.md` once I authorize implementation. Read the whole plan and applicable repository instructions first. Inspect the actual checkout and preserve existing work. Use parallel agents for the four owned workstreams; freeze shared contracts before concurrent edits, and keep one coordinator responsible for integration and live actions. First establish repository/language, deployment target, Cerebras access/model, spending cap, publication choice, and approved verification contract; proceed on independent local tasks while these are resolved. Implement the bounded TypeScript-bigint-to-Z3 path faithfully, with deterministic translation and explicit unsupported/invalid/inconclusive states. Cerebras assists review and explanation but cannot approve contracts or set solver outcomes. Integrate source-to-solver-to-GitHub early, then the authenticated Sites dashboard. Run the acceptance checklist, report actual evidence and unmet gates, and deliver reproducible instructions and a demo. Do not expand scope, fabricate findings, weaken contracts to obtain a pass, merge PRs, or claim production readiness.

## Documentation to verify at implementation kickoff

- GitHub webhook behavior: https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks
- GitHub signature verification: https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries
- GitHub failed deliveries: https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries
- Cerebras model catalog: https://inference-docs.cerebras.ai/models/overview
- Cerebras limits: https://inference-docs.cerebras.ai/support/rate-limits
- Cerebras structured output: https://inference-docs.cerebras.ai/capabilities/structured-outputs
- Z3 programming guide: https://z3prover.github.io/papers/programmingz3.html
- Z3 JavaScript solver API: https://z3prover.github.io/api/html/js/interfaces/Solver.html
- Sites user documentation: https://help.openai.com/en/articles/20001339-creating-and-using-chatgpt-sites

The earlier planning session consulted primary documentation, but account-specific access and exact runtime versions remain untested. Recheck changing platform capabilities and prices; do not assume the links establish a working deployment in this account.
