import { dashboardStyles } from "./styles.js";
import { dashboardScript } from "./client.js";
export const dashboardHTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Scoped PR verification</title><style>${dashboardStyles}</style></head>
<body>
<!-- THESIS: Findings connect changed source to scoped evidence. OWN-WORLD: light cream canvas with low-contrast grid dots, system sans, monospace source, muted green controls, distinct textual result states. STORY: select a finding, inspect source and replay, compare the recorded baseline, return to GitHub. FIRST VIEWPORT: compact revision header over finding rail, source pane and evidence inspector. FORM: Finding navigator with secondary Changes comparison; seed e8722239, explicitly confirmed by user. FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance -->
<header class="topbar"><span class="brand">Scoped PR verification</span><small id="mode">Private repository evidence</small></header>
<div class="service"><span id="notice" role="status">Connecting to the review service…</span><button id="retry" hidden>Retry</button><span id="sync"></span></div>
<main id="app"><div class="empty">Loading persisted reviews…</div></main>
<script type="module">${dashboardScript}</script></body></html>`;
