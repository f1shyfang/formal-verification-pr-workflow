# PR reviewer workflow — finalized design brief

Status: confirmed by the user on 13 November 2026. Finding navigator is the main workspace; Revision comparison is the secondary Changes view. Design-only deliverable; no production UI changes.

## Job and outcome

An engineer opens a PR review to understand the change, establish what the evidence supports, and decide what needs fixing. This is an Operate surface. Success means they can identify the checked revision, scoped result, concrete failure, and next action without reading JSON or confusing an AI opinion with solver evidence.

The product's distinctive mechanism is verification of one trusted, explicitly scoped contract against immutable source revisions, with source replay and a merge-base comparison. The experience should make this mechanism legible in the first viewport.

## Industry references

Research used official product documentation, not a hands-on evaluation of logged-in products. These are useful interaction references, not evidence that one product is universally best.

| Reference | Documented pattern | Design application |
| --- | --- | --- |
| [Graphite PR inbox](https://graphite.com/docs/use-pr-inbox) | Attention-oriented sections and searchable PRs | A compact review queue grouped by actionable outcome; keep run history under its PR |
| [Graphite review workspace](https://graphite.com/docs/review-pull-requests) | Inline comments, a timeline/file-tree tray, and focus mode | Finding selection coordinates source and evidence; contextual panels can collapse |
| [GitHub proposed-change review](https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/reviewing-proposed-changes-in-a-pull-request) | Unified/split diff, file filtering, viewed progress, pending review comments | Familiar diff controls and source navigation; any viewed marker is explicitly human progress, separate from verification |
| [GitLab merge-request changes](https://docs.gitlab.com/user/project/merge_requests/changes/) | File browser, expandable source context, viewed state until files change | Preserve orientation and source context; show which revision a review belongs to |

Do not copy merge queues, stacking, GIF reactions, broad analytics, or review-submission controls into this MVP. Their presence would distract from the scoped evidence and imply capabilities the dashboard does not have.

## Information architecture and flow

1. **Reviews:** repository context; search by PR number/title; compact rows showing title, checked head, freshness, execution, solver result, and separate AI status. Group Needs attention, Running, and Verified within scope; allow All. These groups are derived views, not new stored outcomes. Show an explicit missing-summary state instead of inferring results from execution completion.
2. **Review detail:** persistent PR identity, reviewed SHA, latest known SHA, last checked time, scope count, and Open in GitHub. Within it: Findings, Changes, Contract, Run details. Avoid a second global navigation hierarchy for this small product.
3. **Inspect a finding:** select a solver violation or AI finding, land on its source, read the approved property, inspect concrete inputs, and inspect source replay. AI and solver findings remain separate sections even when they refer to the same line.
4. **Understand attribution:** compare merge-base evidence against head evidence under compatible verification configuration. Use the stored regression classification; do not infer regression just from red/green colors.
5. **Act:** copy a scoped evidence summary or open the PR in GitHub. No implicit comment publication, merge, or approval. Existing advisory publication gets its own state, independent of the solver outcome.
6. **Return after a push:** keep the inspected revision stable. A newer-head notice offers View latest evidence, where available. Historical results remain inspectable and visibly superseded; never silently replace selected evidence while a reviewer is reading.

## Confirmed screen design

Both selected views inherit the existing dashboard's dark palette, system sans labels, monospace code, restrained borders, and cyan interaction accent. Status uses text and icons as well as color. The images are illustrative compositions, not authoritative records or production screenshots.

### Finding navigator — main workspace

![Finding navigator](../../.impeccable/mocks/decision/findings.png)

Three regions: finding navigation, source diff, evidence inspector. Selecting a finding updates the source highlight and inspector together without losing scroll context. Inspector order: outcome; replay status; concrete inputs and outputs; approved property; assumptions; baseline evidence; raw artifacts disclosure. File navigation remains available even with no findings.

Why it fits: shortest path between a reported problem, the changed code, and the evidence. Risk: findings can tunnel attention, so include View full source and clear scope/omissions. On narrow screens, use a findings list followed by a full-width detail view with back navigation, not three compressed columns.

### Revision comparison — secondary Changes view

![Revision comparison](../../.impeccable/mocks/decision/comparison.png)

Two aligned source panes, explicit baseline/head labels, and a common evidence area. Main question: did this change introduce the violation? A compact revision selector preserves the contract and tool-version context. Unified diff replaces split diff on narrower screens.

Why it fits: makes regression attribution tangible. Risk: implies symmetry where data may be absent. The generated example's baseline output of 7n is illustrative; the current verified baseline does not necessarily record replay at the head's counterexample. Production must show Not recorded unless such an evaluation is actually persisted. No inferred replay confirmation.

### Navigation and selection contract

Opening a review defaults to **Findings**, the Finding navigator. Its left rail contains separate Solver and AI review sections plus access to the scoped file. Select a confirmed solver violation first when present; otherwise show the solver outcome and scope, with AI findings independently available. A verified run with no findings still shows its source and approved scope; an empty finding list is not an empty review.

The **Changes** tab opens Revision comparison for the same immutable review ID and contract. “Compare with merge base” in the evidence inspector opens that tab at the selected file. Preserve selected finding, source position, and expanded evidence when returning to Findings. An AI finding without a supported source anchor shows its available evidence without fabricating a line highlight.

The comparison defaults to the recorded merge base versus reviewed head. It is not an arbitrary branch-comparison tool. A revision selector, where history is available, selects a persisted review and its recorded baseline as a pair. Changing revisions updates all evidence together and explicitly clears any selection that no longer exists.

**Contract** and **Run details** are supporting views within the same PR detail. The persistent header carries PR identity, reviewed revision, latest known revision, last checked time, and Open in GitHub across all views. Switching tabs must not imply a fresh verification run.

The Review brief concept is archived as an unselected alternative. It is not a third screen or a separate shareable-summary feature in the confirmed scope. Concise evidence summaries remain part of the Finding navigator.

## Status and recovery design

| Evidence/state | User-facing label | Explanation and next step |
| --- | --- | --- |
| queued/running | Queued / Checking scoped contract | Show observed execution state, no invented stage progress or percentage |
| verified | Verified within scope | Property holds under recorded assumptions; expose scope and limitations beside result |
| violated + replay confirmed | Violation confirmed | Show inputs, property failure, and source replay evidence |
| violation candidate without confirmed replay | Counterexample found · Replay unconfirmed | Keep solver evidence visible; explain unavailable replay; do not claim a source-confirmed defect |
| inconclusive | Could not determine | Show reason such as timeout/unknown, suggest manual review |
| unsupported | Outside supported scope | Show the unsupported construct; no implied pass |
| invalid_contract | Contract needs attention | Show contradictory/invalid assumptions; operator action, no author approval UI |
| error / replay mismatch | Verification error | Preserve diagnostics; do not present mismatch as confirmed violation |
| superseded | Newer revision available | Keep old evidence visible and offer a deliberate switch |
| AI disabled/failed/incomplete | AI not run / AI review failed / Partial AI review | Keep solver result intact; include omissions and reason |
| publication uncertain/failed | Publication uncertain / Summary not published | Separate from evidence outcome; a publication error does not invalidate solver evidence |
| empty repository | No reviews yet | Explain configured repository and how reviews arrive; fixture and live modes remain distinct |
| auth failure | Access required | Remove private data; no stale detail left on screen |
| service failure | Could not refresh | Show retry and timestamp; cached evidence is visibly stale, not a live result |

State badges are independent dimensions. Execution completed does not mean verified. Current as of check does not mean guaranteed current now. AI finding count zero does not imply a complete AI review.

## Evidence labels and data boundaries

`verification.replay.expected` is the translator's output, **not** the property's required output. Label it Translated output. `replay.actual` is Source output. If showing Required result, derive it only from a supported property representation (such as this demo's equality) and clearly distinguish that derivation from recorded replay. For general Boolean properties, show Property satisfied: no, rather than inventing a unique expected result.

Format typed contract trees deterministically as readable expressions, preserving operator precedence and exact bigint values. Keep canonical JSON available. Never route contract interpretation through AI without labeling it as explanation.

Use stored `regression` values for Regression supported, Pre-existing violation, Holds within scope, or Attribution undetermined. Surface contract/tool-version mismatches. Query, translator version, solver version, approval provenance, limitations, and hashes remain accessible in Run details and Contract.

The current API carries source, baseline source, diff, changed-line evidence, contract, results, and publication metadata in review detail. A useful inbox needs result/title summary fields added to its list projection if they are not already present; do not fetch every full bundle just to draw the queue. Revision/configuration history must preserve distinct immutable review IDs.

Existing read-only APIs can support detail layout, contract formatting, code display, and evidence disclosure. Search/filter can start locally for a bounded list. Durable read markers, cross-device preferences, general pagination/search, backend counterexample replay against a verified baseline, and action endpoints are future work. Copy evidence is a client action; it must not post to GitHub.

## Interaction, responsive layout and accessibility

- Desktop: compact fixed header, resizable source/evidence regions with minimum widths, focus mode for source. Keep a clear route back to the inbox and current finding.
- Tablet: collapse navigation into a drawer; keep code and evidence in tabs if side-by-side content would become illegible.
- Mobile: stack identity, result, evidence, and source; keep a local horizontal scroller for code only. Always retain revision freshness and scope.
- Keyboard: all navigation and disclosures work with Tab/Enter; optional next/previous finding shortcuts avoid text inputs. Escape closes drawers and restores focus to the invoking control.
- Use real headings, tables, buttons, visible focus, descriptive labels, and sufficient contrast. Results use icons plus words, not color alone. Diff insertion/deletion uses +/− and line numbers.
- Background refresh preserves focus, text selection, expanded disclosures, and scroll position. Announce meaningful status transitions politely, not the entire review on every poll. Respect reduced motion.
- Long paths, large decimal strings, multiline errors, empty findings, and incomplete source context must retain readable labels without hiding evidence. Full hashes are available on copy/expand rather than taking over the layout.

## Content and visual corrections before implementation

The generated images convey composition, not every pixel or label. Use red with a textual violation status rather than the first mock's cyan-only emphasis. Avoid the second mock's green freshness check suggesting verification success. Remove invented logo/icon variants and use a consistent product wordmark. Keep source diff additions/deletions distinct from verification pass/fail coloring. Readable source code must be semantic text, never a raster image.

The selected mockups use synthetic PR #42 and demo-a/demo-b revision labels. The proposed fixture changes `balance - amount` to `balance - amount - 1n`; inputs 10n/3n illustrate required output 7n and changed-source output 6n. These images are not new solver runs or benchmark evidence.

## Validation for a future implementation

Run reviewer tasks with confirmed violation, scoped pass, stale revision, unsupported source, timeout, AI failure, and publication failure. Check that reviewers can correctly state what was checked and what remains unknown; find the relevant code and evidence; distinguish source replay from contract expectation; and return to the correct GitHub PR. Verify keyboard and narrow-screen flows, plus long content and failed refresh. No implementation tests were run for this design-only deliverable.

## Delivery and acceptance

The composition decision is complete. The selected images establish layout intent, subject to the explicit content and visual corrections above; the written brief governs evidence semantics and behavior. Exact component sizing and responsive breakpoints can be resolved during implementation without reopening the approved navigation model.

A future implementation is ready for review when:

- Opening a review lands in the Finding navigator with source and scoped evidence visible.
- Selecting findings coordinates source and evidence while keeping solver and AI results separate.
- Changes compares the recorded baseline and head, and returning to Findings preserves context.
- Revision freshness, replay confirmation, attribution, and publication remain independent and accurately labeled.
- Missing baseline outputs and unavailable evidence are shown as missing rather than inferred.
- All specified loading, empty, failure, historical, keyboard, and narrow-screen states work.

This finalized brief and the two selected compositions complete the requested design deliverable. Application implementation remains a separate task.
