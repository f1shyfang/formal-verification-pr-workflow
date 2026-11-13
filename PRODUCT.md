# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Engineers reviewing pull requests: understand the change, inspect solver evidence, and decide what needs fixing. The reviewer workflow is the confirmed primary audience for this design pass.

## Product Purpose

Cerebras-assisted PR review with solver-backed verification of scoped contracts. Help reviewers distinguish established results from AI suggestions and incomplete evidence.

## Operating Context

The current application is a private, repository-scoped evidence dashboard with a local fixture demonstration. GitHub remains the place for human review submission. The user confirmed and then requested implementation of the Finding navigator workspace and secondary Changes comparison view.

## Capabilities and Constraints

Repository-established capabilities: one approved bigint/boolean function; explicit bounded assumptions and property; immutable revision evidence; merge-base comparison; source replay; separate AI findings; advisory GitHub summary.

Verification applies only to the recorded source revision, function, assumptions, and property. A scoped pass does not establish whole-PR safety. Unknown or timeout is inconclusive; unsupported code fails closed; replay mismatch is an error. AI text cannot approve a contract or change the solver outcome.

The current dashboard exposes read-only list and detail endpoints. Contract authoring, review submission, merge actions, and interactive reruns are not existing dashboard capabilities. Designs must identify any proposed backend additions.

## Evidence on Hand

README.md; packages/contracts/index.ts; apps/dashboard/page.ts; config/demo-contract.json; docs/live-ai-bug-fix.json; docs/verification-report.md. Synthetic content must be visibly labeled.

## Product Principles

- Lead with the reviewer's next decision and supporting evidence.
- Keep solver conclusions, source replay, and AI opinions distinguishable.
- Keep revision freshness and verification scope visible.
- Preserve access to underlying evidence without making raw JSON the primary explanation.

## Design Handoff

The confirmed reviewer UX is recorded in docs/design/reviewer-workflow.md. Implementation and validation are recorded in docs/design/dashboard-implementation.md. No standing image-first or code-first build preference has been selected.
