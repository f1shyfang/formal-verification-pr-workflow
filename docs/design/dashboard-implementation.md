# Dashboard implementation

Implemented 13 November 2026 from the confirmed reviewer workflow brief.

## Delivered

- Findings is the default review workspace: separate solver and AI navigation, source context, an evidence inspector, source focus mode, and an adjustable desktop inspector width.
- Changes compares recorded merge-base and head source with separate outcomes, inputs and replay outputs. Missing evidence remains explicitly missing. Unified recorded diff is available on desktop and used on narrow screens.
- Contract presents deterministic expressions, typed parameter bounds and approval provenance. Run details retains queries, hashes, tool versions, coverage, omissions, CI references, costs and the immutable evidence bundle.
- Reviews includes title/revision search and outcome grouping. The engine projects compact title, verification, replay and AI summary fields from the review's current bundle pointer. Full source and artifacts stay in detail responses.
- The header preserves revision identity, last-check time and explicit superseded evidence. Selection and source position survive view switching. Metadata-only polling updates do not replace the evidence DOM.
- Mobile shows evidence before source and offers a separate findings list. Controls support keyboard navigation and visible focus. Source text is selectable and horizontally scrollable within its pane.
- Copy evidence summary is local clipboard behavior. GitHub links are disabled in fixture mode. No review submission, contract mutation, merge or rerun action was added.

## Source boundaries

`apps/dashboard/page.ts` assembles the page, `styles.ts` provides responsive presentation, and `client.ts` contains the browser interaction code. The browser script is embedded in the authenticated Worker response; no new external script origin or dependency is needed. `apps/engine/store.ts` adds only the compact list projection. `apps/dashboard/local.ts` exposes the same summaries for the fixture.

Concurrent quokka preview changes in the dashboard shell and CSP belong to a separate task and were preserved.

## Verification

- `TEST_DATABASE_URL=postgresql://localhost/postgres npm test`: 53 passed, 0 skipped. Database tests use isolated random schemas and remove them afterward.
- `npm run typecheck`: passed.
- `npm run dashboard:build`: passed; emitted markup retains the design contract.
- Dashboard-specific tests cover script parsing, scoped statuses, replay confirmation, exact bigint expression formatting, metadata precedence, compact inbox summaries, request races, unchanged DOM on metadata refresh, and finding-file restoration.
- A new PostgreSQL integration test checks repository isolation, selection of the current bundle pointer, absent results, and omission of source artifacts from list summaries.
- Browser checks covered initial inbox rows, Findings/Changes navigation, retained AI selection, split/unified comparison, desktop and mobile layouts. Captures are in `.impeccable/review/`.

## Practical limits

Search/filter operate on the loaded review list; server pagination and multi-tenant expansion remain future work. Read/view preferences are local to the current page session. The dashboard does not compute a new baseline replay at the head's counterexample. The solver's translated output is never labeled as the contract's required result. No paid model calls or GitHub writes were needed for implementation verification.
