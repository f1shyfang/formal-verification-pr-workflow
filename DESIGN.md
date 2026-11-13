# Dashboard design handoff

The dashboard supports engineers inspecting scoped PR verification evidence. Findings is the primary workspace; Changes compares the recorded merge base and reviewed head. Contract and Run details expose supporting evidence. The governing brief is `docs/design/reviewer-workflow.md`; generated mockups illustrate composition, not evidence values.

## Visual system

The current color trial uses a light cream canvas with low-contrast grid dots, as requested by the user. Page `#f7f4eb`, source `#faf8f1`, navigation `#f1eee4`, inspector `#fffdf7`, separators `#d8d2c4`, foreground `#302e29`, muted text `#6b665c`, and interaction accent `#3c6660`. Violation badges use dark red on `#f7e6e0`, scoped passes dark green on `#e6efdf`, and warnings ochre on `#f5ead3`. Status always has explicit text. Diff insertion/deletion backgrounds remain independent of solver status.

The page and source canvas use 0.7px dots on a 22px grid (`#ddd8cb` and `#e1dcd0` respectively). Evidence, navigation and controls use solid surfaces so the texture stays behind the work. The dots are deliberately low contrast; text and focus states retain readable contrast.

System sans text is 14px with 1.55 line height. Page headings are 26px, section headings 17px, supporting headings 13px, and result titles 23px. Code, hashes, and expressions use the system monospace stack at 12px with tabular numerals. Source preserves whitespace and scrolls locally. Long prose, paths, and evidence values wrap.

Controls use restrained 5–6px radii and one-pixel borders. Selected tabs have a muted green underline; selected findings have a muted green border and tinted surface. Focus rings are two pixels with a four-pixel offset. Selection, caret, and scrollbars follow the palette. Brief color transitions apply only when reduced motion is not requested.

## Layout and components

The shell contains the wordmark, fixture/live service status, review identity and revision metadata, local view tabs, and a scope footer. Reviewed head, merge base, latest accepted head, last check, and execution remain visible across detail views. Historical evidence gets an explicit newer-revision notice and deliberate navigation where latest evidence exists.

Desktop Findings uses a 220px rail, flexible source region with 280px minimum width, and 380px evidence inspector. The inspector width control permits 300–480px. At 1450px and above, default rail/inspector widths are 240px/400px. Focus code hides the rail and inspector. Solver evidence and AI review occupy distinct navigation sections; file access remains available independently of findings.

The inspector presents outcome, replay status, recorded inputs and outputs, approved property, assumptions, scope, and baseline attribution. Copy evidence is a clipboard action. Changes offers split source panes or the recorded unified diff, a file selector, and a common evidence table. Contract renders readable expressions and canonical JSON. Run details contains provenance, versions, hashes, coverage, and raw artifacts. Reviews uses searchable, filtered rows grouped by actionable state, with explicit missing-summary labels.

## Responsive behavior

At widths up to 1100px, navigation remains beside the source and inspector, which stack in the second column; the width control disappears. At widths up to 700px, a findings list and a full-width detail view replace columns. Back to findings returns to the list. Detail order is evidence first, then source. The header stacks, code retains its local scroller, and Changes uses the unified diff. Evidence tables can scroll locally where their minimum width requires it.

## Evidence and interaction rules

Execution, solver outcome, replay, freshness, AI status, and publication are separate dimensions. A confirmed violation requires confirmed replay; mismatch is a verification error. Scoped passes do not establish whole-PR safety. Translated output is the model output, not the property's required result. Missing baseline replay outputs remain “Not recorded”; never infer replay at the head's counterexample. Attribution uses the persisted classification.

Opening a review selects Findings. Finding selection coordinates available source anchors and evidence; missing anchors are stated explicitly. Returning from Changes restores the Findings file, finding selection, scroll positions, and expanded disclosures. Metadata refresh updates the existing detail DOM so reading selection and focus survive unchanged evidence. Access failure clears private evidence; refresh failure retains evidence with a visible stale warning and retry. Loading, empty, unsupported, inconclusive, failed AI, and publication states use explicit language without implying a pass.

## Implementation sources

- `apps/dashboard/page.ts`: HTML shell and dashboard assembly.
- `apps/dashboard/styles.ts`: palette, type, components, responsive layout, and focus styling.
- `apps/dashboard/client.ts`: rendering, navigation, evidence semantics, clipboard behavior, and refresh state.
- `docs/design/reviewer-workflow.md`: approved workflow and acceptance semantics.
- `PRODUCT.md`: audience, capability boundaries, and product principles.

GitHub remains the destination for human review submission. This dashboard does not add merge, approval, contract authoring, publication, or rerun controls. The unrelated quokka preview is outside this dashboard design handoff.

## Compact spacing

The cream theme is retained with a denser review layout. Desktop shell padding is 9px vertically, review header 12px/10px, tabs 8px, source controls 6–10px, and evidence rows 6px. Inspector padding is 14px (16px on wide screens). Source line height is 1.65; body and code font sizes remain unchanged. Section gaps and contract-expression padding are reduced without hiding evidence. Narrow screens retain stacked evidence-first layout and usable controls.

## Copy simplification

Per user request, the interface omits demo/disclaimer banners, the scope disclaimer footer, and repeated explanatory caveats. Recorded outcomes, replay labels, assumptions, approval provenance, missing-evidence states, and operational errors remain explicit.
