export const dashboardScript = String.raw`
const $ = (selector) => document.querySelector(selector);
const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
};
const button = (label, action, cls) => {
  const n = el('button', label, cls);
  n.type = 'button';
  n.onclick = action;
  return n;
};
const append = (parent, ...children) => {
  parent.append(...children);
  return parent;
};
const app = $('#app'),
  notice = $('#notice');
const state = {
  runPending: null,
  runErrors: new Map(),
  rows: [],
  cache: new Map(),
  selected: null,
  tab: 'Findings',
  finding: 'solver',
  file: '',
  source: 'source',
  focus: false,
  mobileList: false,
  split: true,
  compare: '',
  differencesOnly: false,
  queue: false,
  search: '',
  filter: 'All',
  fixture: false,
  initialized: false,
  epoch: 0,
  timer: null,
  delay: 5000,
  signature: '',
  queueSignature: '',
  views: new Map()
};
const comparisonPreferenceKey = () => 'pr-review.workspace.v1' + (state.fixture ? '.fixture' : '');
const validRevision = id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
const reviewTabs = ['Findings','Changes','Contract','Run details'];
function saveWorkspace() {
  const saved = {review: state.selected, compare: state.compare, differencesOnly: state.differencesOnly, tab: state.tab};
  try { globalThis.localStorage?.setItem(comparisonPreferenceKey(), JSON.stringify(saved)); } catch {}
  try {
    if (!globalThis.location?.href || !globalThis.history) return;
    const url = new URL(globalThis.location.href);
    if(validRevision(state.selected)) url.searchParams.set('review',state.selected);
    if(validRevision(state.compare) && state.compare !== state.selected) url.searchParams.set('compare',state.compare);
    else url.searchParams.delete('compare');
    url.searchParams.set('differences', state.differencesOnly ? '1' : '0');
    url.searchParams.set('view',state.tab);
    globalThis.history.replaceState(null,'',url);
  } catch {}
}
function restoreWorkspace(params) {
  let saved = {};
  try { const parsed=JSON.parse(globalThis.localStorage?.getItem(comparisonPreferenceKey()) ?? '{}'); if(parsed && typeof parsed==='object') saved=parsed; } catch {}
  const explicit = validRevision(params.get('review'));
  state.selected = explicit ? params.get('review') : validRevision(saved.review) ? saved.review : state.rows[0]?.id ?? null;
  const compare = params.has('compare') ? params.get('compare') : explicit ? '' : saved.compare;
  state.compare = validRevision(compare) && compare !== state.selected ? compare : '';
  state.differencesOnly = params.has('differences') ? params.get('differences') === '1' : saved.differencesOnly === true;
  const tab = params.get('view') ?? (explicit ? null : saved.tab);
  state.tab = reviewTabs.includes(tab) ? tab : state.compare ? 'Changes' : 'Findings';
  if(params.get('finding')==='ai') state.finding='ai:summary';
  state.queue = !state.selected;
}
const human = (value) => String(value ?? 'Not recorded').replaceAll('_', ' ');
const short = (value) => (value ? String(value).slice(0, 10) : 'Not recorded');
const time = (value) =>
  value && !Number.isNaN(Date.parse(value))
    ? new Date(value).toLocaleString()
    : 'Not recorded';
function normalize(data) {
  const bundle = data && Object.hasOwn(data, 'bundle') ? data.bundle : data;
  const review = data?.review ?? bundle ?? {};
  if (!bundle?.snapshot) return { review, bundle: null };
  const b = { ...bundle };
  for (const key of [
    'execution',
    'freshness',
    'publication',
    'last_checked_at'
  ])
    if (review[key] !== undefined) b[key] = review[key];
  return { review, bundle: b };
}
function outcome(v) {
  if (!v) return ['Evidence not available', 'neutral'];
  if (v.replay?.status === 'mismatch' || v.status === 'error')
    return ['Verification error', 'warn'];
  if (v.status === 'verified') return ['Verified within scope', 'good'];
  if (v.status === 'violated')
    return v.replay?.status === 'confirmed'
      ? ['Violation confirmed', 'bad']
      : ['Counterexample found · Replay unconfirmed', 'warn'];
  return (
    {
      inconclusive: ['Could not determine', 'warn'],
      unsupported: ['Outside supported scope', 'warn'],
      invalid_contract: ['Contract needs attention', 'warn']
    }[v.status] ?? ['Evidence not available', 'neutral']
  );
}
const badge = (v) => {
  const [label, cls] = outcome(v);
  return el('span', label, 'badge ' + cls);
};
const aiStatus = (ai) =>
  ({
    complete: 'AI review complete',
    disabled: 'AI not run',
    failed: 'AI review failed',
    incomplete: 'Partial AI review'
  })[ai?.status] ?? 'AI status not recorded';
const attribution = (value) =>
  ({
    regression: 'Regression supported',
    pre_existing: 'Pre-existing violation',
    holds_within_scope: 'Holds within scope',
    unknown: 'Attribution undetermined'
  })[value] ?? 'Attribution undetermined';
function expression(e) {
  if (!e || typeof e !== 'object') return 'Not recorded';
  if (e.op === 'var') return e.name;
  if (e.op === 'int') return e.value + 'n';
  if (e.op === 'bool') return String(e.value);
  const args = (e.args ?? []).map(expression);
  if (e.op === 'neg' || e.op === 'not')
    return '(' + (e.op === 'neg' ? '−' : '!') + args[0] + ')';
  if (e.op === 'ite')
    return '(' + args[0] + ' ? ' + args[1] + ' : ' + args[2] + ')';
  const op = {
    add: '+',
    sub: '−',
    lt: '<',
    le: '≤',
    gt: '>',
    ge: '≥',
    eq: '=',
    ne: '≠',
    and: '&&',
    or: '||'
  }[e.op];
  return op ? '(' + args.join(' ' + op + ' ') + ')' : 'Unsupported expression';
}
function fields(parent, values) {
  const dl = el('dl');
  for (const [k, v] of Object.entries(values))
    dl.append(el('dt', k), el('dd', v ?? 'Not recorded'));
  parent.append(dl);
}
function table(parent, headings, rows) {
  const t = el('table', undefined, 'evidence-table');
  const head = el('tr');
  for (const h of headings) {
    const th = el('th', h);
    th.scope = 'col';
    head.append(th);
  }
  t.append(append(el('thead'), head));
  const body = el('tbody');
  for (const row of rows) {
    const tr = el('tr');
    row.forEach((v) => tr.append(el('td', v ?? 'Not recorded')));
    body.append(tr);
  }
  t.append(body);
  parent.append(t);
  return t;
}
function disclosure(parent, title, value, key) {
  const d = el('details');
  d.dataset.key = key ?? title;
  d.append(
    el('summary', title),
    el(
      'pre',
      typeof value === 'string' ? value : JSON.stringify(value, null, 2)
    )
  );
  parent.append(d);
  return d;
}
function section(parent, title) {
  const s = el('section');
  s.append(el('h2', title));
  parent.append(s);
  return s;
}
function gitLink(repo, path, label) {
  if (state.fixture || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo ?? ''))
    return null;
  const a = el('a', label, 'action');
  a.href = 'https://github.com/' + repo + path;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}
function replayLabel(v) {
  return (
    {
      confirmed: 'Reproduced in source',
      unavailable: 'Source replay unavailable',
      mismatch: 'Source replay mismatch',
      not_needed: 'Replay not needed'
    }[v?.replay?.status] ?? 'Replay not recorded'
  );
}
function evidenceSignature(data) {
  if (!data?.bundle) return JSON.stringify(data);
  const { execution, freshness, publication, last_checked_at, ...evidence } =
    data.bundle;
  return JSON.stringify(evidence);
}
function remember() {
  if (!state.selected || state.queue) return;
  const positions = [...app.querySelectorAll('[data-scroll]')].map((n) => [
    n.dataset.scroll,
    n.scrollTop,
    n.scrollLeft
  ]);
  const open = [...app.querySelectorAll('details[open]')].map(
    (n) => n.dataset.key
  );
  const active = document.activeElement;
  state.views.set(state.selected + ':' + state.tab, {
    positions,
    open,
    y: window.scrollY,
    focus: app.contains(active) ? active?.dataset?.focus : null
  });
}
function restore() {
  const saved = state.views.get(state.selected + ':' + state.tab);
  if (!saved) return;
  for (const [key, top, left] of saved.positions) {
    const n = [...app.querySelectorAll('[data-scroll]')].find(
      (x) => x.dataset.scroll === key
    );
    if (n) {
      n.scrollTop = top;
      n.scrollLeft = left;
    }
  }
  for (const d of app.querySelectorAll('details'))
    d.open = saved.open.includes(d.dataset.key);
  if (saved.focus)
    [...app.querySelectorAll('[data-focus]')]
      .find((n) => n.dataset.focus === saved.focus)
      ?.focus({ preventScroll: true });
  window.scrollTo(0, saved.y);
}
function switchTab(tab) {
  remember();
  if (state.tab === 'Findings') state.findingFile = state.file;
  if (tab === 'Findings' && state.findingFile) state.file = state.findingFile;
  state.tab = tab;
  saveWorkspace();
  state.focus = false;
  render();
  app.querySelector('[aria-current="page"]')?.focus({ preventScroll: true });
}
function chooseFinding(id) {
  remember();
  state.finding = id;
  state.mobileList = false;
  const b = state.cache.get(state.selected)?.bundle;
  const finding = id.startsWith('ai:')
    ? b?.ai_review?.findings?.[Number(id.slice(3))]
    : null;
  state.file = finding?.path ?? b?.contract?.path ?? '';
  state.source = 'source';
  render();
  app.querySelector('.inspector')?.focus({ preventScroll: true });
  app
    .querySelector('.code-line.selected')
    ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function current() {
  return state.cache.get(state.selected);
}
function selectedSource(b, baseline = false) {
  const sources = baseline ? b.snapshot.baseline_sources : b.snapshot.sources;
  return (sources ?? []).find((s) => s.path === state.file) ?? null;
}
function renderCode(parent, source, b, key, baseline = false, diff = false) {
  const scroller = el('div', undefined, 'source-code');
  scroller.dataset.scroll = key;
  if (!source && !diff) {
    scroller.append(
      el('p', 'Source context is not available for this file.', 'notice-inline')
    );
    parent.append(scroller);
    return;
  }
  if (source?.media_type && ['image/png','image/jpeg'].includes(source.media_type)) {
    const image = el('img'); image.src = 'data:' + source.media_type + ';base64,' + source.content;
    image.alt = source.path + ' · reviewed image'; image.style.maxWidth = '100%';
    scroller.append(image); parent.append(scroller); return;
  }
  const content = diff ? b.snapshot.diff : source.content;
  if (!content)
    scroller.append(el('p', 'No diff was recorded.', 'notice-inline'));
  const f = state.finding.startsWith('ai:')
    ? b.ai_review.findings[Number(state.finding.slice(3))]
    : null;
  String(content ?? '')
    .split('\n')
    .forEach((text, index) => {
      const line = el('div', undefined, 'code-line');
      const number = (source?.start_line ?? 1) + index;
      if (diff) {
        if (text.startsWith('+') && !text.startsWith('+++'))
          line.classList.add('add');
        else if (text.startsWith('-') && !text.startsWith('---'))
          line.classList.add('remove');
        else if (text.startsWith('@@')) line.classList.add('hunk');
      } else {
        if (
          !baseline &&
          (b.snapshot.changed_lines ?? []).some(
            (c) => c.path === source.path && c.line === number
          )
        )
          line.classList.add('changed');
        if (!baseline && f && f.path === source.path && f.line === number)
          line.classList.add('selected');
      }
      line.append(
        el('span', diff ? '' : number, 'line-no'),
        el('span', text || ' ', 'line-text')
      );
      scroller.append(line);
    });
  parent.append(scroller);
}
function scope(parent, b) {
  parent.append(
    el('h3', 'Approved property'),
    el('div', expression(b.contract.ensures), 'expression'),
    el('h3', 'Assumptions'),
    el('div', expression(b.contract.requires), 'expression')
  );
  parent.append(
    el(
      'p',
      'One function checked: ' + b.contract.function + ' in ' + b.contract.path,
      'scope-note'
    )
  );
}
function solverInspector(parent, b) {
  const v = b.verification;
  parent.append(
    badge(v),
    el('div', outcome(v)[0], 'result-title'),
    el('p', replayLabel(v))
  );
  if (v.reason) parent.append(el('p', v.reason, 'muted'));
  if (v.counterexample) {
    parent.append(el('h3', 'Solver-generated inputs'));
    table(parent, ['Input', 'Value'], Object.entries(v.counterexample));
  }
  if (v.replay) {
    table(
      parent,
      ['Recorded replay', 'Output'],
      [
        ['Translated output', v.replay.expected],
        ['Source output', v.replay.actual]
      ]
    );
    if (v.replay.reason) parent.append(el('p', v.replay.reason, 'muted'));
  }
  scope(parent, b);
  parent.append(
    el('h3', 'Merge-base baseline'),
    badge(b.baseline),
    el('p', attribution(b.regression), 'run-status')
  );
  parent.append(button('Compare with merge base', () => switchTab('Changes')));
  if (b.explanation?.text)
    disclosure(
      parent,
      'AI explanation · ' + (b.ai_provider ?? 'provider not recorded'),
      b.explanation.text,
      'explanation'
    );
}
function aiInspector(parent, b, index) {
  const f = b.ai_review.findings?.[index];
  if (!f) {
    parent.append(el('h2', aiStatus(b.ai_review)));
    const coverage = b.ai_review.coverage;
    if (coverage) fields(parent, {
      'Batches reviewed': coverage.completed_batches + ' / ' + coverage.batches,
      'Source files': coverage.files,
      'Changed lines': coverage.changed_lines,
      Findings: b.ai_review.findings?.length ?? 0,
      Omissions: b.ai_review.omissions?.length ?? 0
    });
    for (const omission of b.ai_review.omissions ?? []) parent.append(el('p', omission));
    if (b.ai_review.reason) parent.append(el('p', b.ai_review.reason));
    return;
  }
  parent.append(
    el('span', 'AI finding · ' + f.severity, 'badge neutral'),
    el('div', f.trigger, 'result-title'),
    el('p', f.path + ':' + f.line, 'mono')
  );
  fields(parent, { 'Expected (AI)': f.expected, 'Actual (AI)': f.actual });
  parent.append(el('p', f.explanation));
  const anchor = (b.snapshot.sources ?? []).some(
    (s) => s.path === f.path && f.line >= s.start_line && f.line <= s.end_line
  );
  if (!anchor)
    parent.append(
      el(
        'p',
        'The cited source line is outside the available context.',
        'notice-inline'
      )
    );
  disclosure(parent, 'Evidence references', f.evidence_ids);
  parent.append(el('h3', 'Independent solver result'), badge(b.verification));
  scope(parent, b);
}
function findingWorkspace(b) {
  const w = el(
    'section',
    undefined,
    'workspace' +
      (state.focus ? ' focus-source' : '') +
      (state.mobileList ? ' mobile-list' : '')
  );
  const nav = el('nav', undefined, 'finding-nav');
  nav.setAttribute('aria-label', 'Findings');
  nav.append(el('h2', 'Finding navigator'), el('h3', 'Solver evidence'));
  const solver = button(outcome(b.verification)[0], () =>
    chooseFinding('solver')
  );
  solver.dataset.focus = 'solver';
  solver.setAttribute('aria-pressed', String(state.finding === 'solver'));
  solver.append(el('small', b.contract.path));
  nav.append(solver, el('h3', 'AI review'));
  const findings = b.ai_review.findings ?? [];
  if (!findings.length) {
    const ai = button(aiStatus(b.ai_review), () => chooseFinding('ai:summary'));
    ai.setAttribute('aria-pressed', String(state.finding === 'ai:summary'));
    ai.append(
      el(
        'small',
        b.ai_review.status === 'complete'
          ? 'No findings in supplied context'
          : 'Solver evidence remains independent'
      )
    );
    nav.append(ai);
  }
  findings.forEach((f, i) => {
    const n = button(f.trigger, () => chooseFinding('ai:' + i));
    n.dataset.focus = 'ai:' + i;
    n.setAttribute('aria-pressed', String(state.finding === 'ai:' + i));
    n.append(el('small', f.severity + ' · ' + f.path + ':' + f.line));
    nav.append(n);
  });
  nav.append(el('h3', 'Source files'));
  for (const path of new Set((b.snapshot.sources ?? []).map((s) => s.path))) {
    const n = button(path, () => {
      state.file = path;
      state.finding = 'source';
      state.mobileList = false;
      state.source = 'source';
      render();
    });
    n.setAttribute(
      'aria-pressed',
      String(state.file === path && state.finding === 'source')
    );
    nav.append(n);
  }
  const source = el('section', undefined, 'source-region');
  const header = el('div', undefined, 'pane-heading');
  header.append(el('h2', state.file || b.contract.path));
  const focus = button(state.focus ? 'Exit focus' : 'Focus code', () => {
    remember();
    state.focus = !state.focus;
    render();
  });
  focus.dataset.focus = 'focus-code';
  header.append(focus);
  source.append(header);
  const toolbar = el('div', undefined, 'source-toolbar');
  toolbar.append(
    el('span', 'Reviewed source'),
    el('code', short(b.snapshot.identity.head_sha))
  );
  const diffButton = button(
    state.source === 'diff' ? 'View source' : 'View recorded diff',
    () => {
      remember();
      state.source = state.source === 'diff' ? 'source' : 'diff';
      render();
    }
  );
  toolbar.append(diffButton);
  const size = el('label', undefined, 'pane-size');
  size.append(el('span', 'Evidence width'));
  const range = el('input');
  range.type = 'range';
  range.min = '300';
  range.max = '480';
  range.value =
    getComputedStyle(document.documentElement)
      .getPropertyValue('--inspector')
      .replace('px', '')
      .trim() || '360';
  range.oninput = () =>
    document.documentElement.style.setProperty(
      '--inspector',
      range.value + 'px'
    );
  size.append(range);
  toolbar.append(size);
  source.append(toolbar);
  renderCode(
    source,
    selectedSource(b),
    b,
    'finding-code',
    false,
    state.source === 'diff'
  );
  const bottom = el('div', undefined, 'source-bottom');
  bottom.append(
    el('span', attribution(b.regression)),
    button('Compare with merge base', () => switchTab('Changes'), 'link-button')
  );
  source.append(bottom);
  const inspector = el('aside', undefined, 'inspector');
  inspector.tabIndex = -1;
  inspector.setAttribute('aria-label', 'Evidence inspector');
  inspector.append(el('h2', 'Evidence inspector'));
  if (state.finding.startsWith('ai:'))
    aiInspector(inspector, b, Number(state.finding.slice(3)));
  else solverInspector(inspector, b);
  const copy = button('Copy evidence summary', async () => {
    const text = [
      'PR #' + b.snapshot.identity.pr_number + ' · ' + b.snapshot.title,
      'Reviewed head: ' + b.snapshot.identity.head_sha,
      'Solver: ' + outcome(b.verification)[0],
      'Replay: ' + replayLabel(b.verification),
      'Scope: ' + b.contract.path + ' / ' + b.contract.function,
      'Property: ' + expression(b.contract.ensures),
      'Assumptions: ' + expression(b.contract.requires),
      'Attribution: ' + attribution(b.regression),
      'AI: ' + aiStatus(b.ai_review),
      'Last checked: ' + b.last_checked_at
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      $('#copy-status').textContent = 'Evidence summary copied.';
    } catch {
      $('#copy-status').textContent =
        'Clipboard unavailable. Select and copy the summary below.';
      if (!$('#copy-fallback')) {
        const pre = el('pre', text, 'expression');
        pre.id = 'copy-fallback';
        inspector.append(pre);
      }
    }
  });
  inspector.append(copy);
  const status = el('p', '', 'toast');
  status.id = 'copy-status';
  status.setAttribute('role', 'status');
  inspector.append(status);
  w.append(nav, source, inspector);
  const back = button(
    'Back to findings',
    () => {
      state.mobileList = true;
      render();
    },
    'mobile-back'
  );
  w.prepend(back);
  app.append(w);
}
function findingChanges(before, after) {
  const key = f => JSON.stringify([f.path, f.category, f.trigger]);
  const remaining = new Map();
  for (const f of before.findings ?? []) {const k=key(f);if(!remaining.has(k)) remaining.set(k, []);remaining.get(k).push(f);}
  const rows = [];
  for (const finding of after.findings ?? []) {
    const matches = remaining.get(key(finding)) ?? [];
    const index = matches.findIndex(f => f.line === finding.line);
    const old = matches.length ? matches.splice(index < 0 ? 0 : index, 1)[0] : undefined;
    rows.push({status: !old ? 'New' : JSON.stringify(old) === JSON.stringify(finding) ? 'Unchanged' : 'Updated', before: old, after: finding});
  }
  for (const matches of remaining.values()) for (const finding of matches) rows.push({status:'No longer reported', before:finding});
  return rows;
}
function comparisonPicker(page) {
  const label = el('label', undefined, 'source-toolbar');
  label.append(el('span', 'Compare with'));
  const select = el('select', undefined, 'file-select');
  select.setAttribute('aria-label', 'Comparison revision');
  const base = el('option', 'Merge base'); base.value = ''; select.append(base);
  for (const item of revisionOptions(current()).filter(x => x.id !== state.selected)) {
    const option = el('option', item.label); option.value = item.id; select.append(option);
  }
  select.value = state.compare;
  select.onchange = async () => {state.compare = select.value; saveWorkspace(); state.signature = ''; render(); await refresh();};
  label.append(select);
  page.append(label);
}
function evidenceCanonical(value) {
  if (Array.isArray(value)) return value.map(evidenceCanonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k,evidenceCanonical(value[k])]));
  return value;
}
function solverEvidenceRows(before, after) {
  return [...new Set([...Object.keys(before),...Object.keys(after)])].map(key => ({
    key, before: before[key], after: after[key],
    changed: JSON.stringify(evidenceCanonical(before[key])) !== JSON.stringify(evidenceCanonical(after[key]))
  }));
}
function solverComparison(parent, before, after, left, right) {
  const rows = solverEvidenceRows(before, after);
  const changed = rows.filter(r => r.changed);
  const s = section(parent, 'Solver evidence · side by side');
  s.id = 'solver-comparison';
  s.append(el('p', changed.length ? 'Changed fields: ' + changed.map(r => r.key).join(', ') + '. Highlighted below.' : 'All recorded solver evidence is identical.', 'notice-inline'));
  const t = table(s, ['Recorded field', left, right], []);
  t.id = 'solver-evidence-table';
  const body = t.querySelector('tbody');
  for (const row of rows) {
    const tr = el('tr', undefined, row.changed ? 'evidence-changed' : '');
    tr.append(el('th', human(row.key) + (row.changed ? ' · Changed' : '')));
    for (const value of [row.before,row.after]) {
      const td = el('td'); td.append(el('pre', value === undefined ? 'Not recorded' : typeof value === 'string' ? value : JSON.stringify(value, null, 2))); tr.append(td);
    }
    body.append(tr);
  }
  const applyFilter = () => {
    for (const row of body.children) row.hidden = state.differencesOnly && !row.classList.contains('evidence-changed');

    t.hidden = state.differencesOnly && changed.length === 0;
  };

  applyFilter();
}
function sourceChanged(before, after) {
  return !before || !after || before.media_type !== after.media_type || before.content !== after.content;
}
function changedCodeLines(before, after) {
  const a = before ? before.content.split('\n') : [], b = after ? after.content.split('\n') : [];
  let start=0, endA=a.length, endB=b.length;
  while(start<endA && start<endB && a[start]===b[start]) start++;
  while(endA>start && endB>start && a[endA-1]===b[endB-1]) {endA--;endB--;}
  const rows=[];
  const add=(side,i)=>rows.push({side,line:i+((side==='before'?before:after)?.start_line ?? 1),text:(side==='before'?a:b)[i]});
  const n=endA-start,m=endB-start;
  if(n*m>4000000) {
    for(let i=start;i<endA;i++) add('before',i);
    for(let j=start;j<endB;j++) add('after',j);
    return {rows,coarse:true};
  }
  const dp=Array.from({length:n+1},()=>new Uint32Array(m+1));
  for(let i=n-1;i>=0;i--) for(let j=m-1;j>=0;j--) dp[i][j]=a[start+i]===b[start+j]?1+dp[i+1][j+1]:Math.max(dp[i+1][j],dp[i][j+1]);
  let i=0,j=0;
  while(i<n || j<m) {
    if(i<n && j<m && a[start+i]===b[start+j]) {i++;j++;}
    else if(i<n && (j===m || dp[i+1][j]>=dp[i][j+1])) add('before',start+i++);
    else add('after',start+j++);
  }
  return {rows,coarse:false};
}
function comparisonFilter(page) {
  const label=el('label',undefined,'solver-differences-toggle');
  const checkbox=el('input');checkbox.type='checkbox';checkbox.id='comparison-differences-only';checkbox.checked=state.differencesOnly;
  label.append(checkbox,el('span','Differences only'),el('span','Solver evidence, AI findings, and code','muted'));
  checkbox.onchange=()=>{state.differencesOnly=checkbox.checked;saveWorkspace();remember();render();$('#comparison-differences-only')?.focus();};
  page.append(label);
}
function compareReviews(page, before, data) {
  if (!data?.bundle) {
    page.append(el('p', data ? 'This run has no completed results yet.' : 'Loading comparison…', 'notice-inline'));
    app.append(page); return;
  }
  const after = data.bundle;
  const left = short(before.snapshot.identity.head_sha), right = short(after.snapshot.identity.head_sha);
  comparisonFilter(page);
  const summary = section(page, left + ' → ' + right);
  const comparisonTable = table(summary, ['Evidence', left, right], [
    ['Solver outcome', outcome(before.verification)[0], outcome(after.verification)[0]],
    ['Source replay', replayLabel(before.verification), replayLabel(after.verification)],
    ['Counterexample inputs', JSON.stringify(before.verification.counterexample ?? null), JSON.stringify(after.verification.counterexample ?? null)],
    ['Source output', before.verification.replay?.actual ?? 'Not recorded', after.verification.replay?.actual ?? 'Not recorded'],
    ['Solver reason', before.verification.reason ?? 'None', after.verification.reason ?? 'None'],
    ['Contract', before.verification.contract_hash, after.verification.contract_hash],
    ['Solver version', before.verification.solver_version, after.verification.solver_version],
    ['AI review', aiStatus(before.ai_review), aiStatus(after.ai_review)],
    ['AI model', before.ai_review.model_id, after.ai_review.model_id],
    ['AI coverage', coverageLabel(before.ai_review), coverageLabel(after.ai_review)],
    ['AI omissions', (before.ai_review.omissions ?? []).join('; ') || 'None', (after.ai_review.omissions ?? []).join('; ') || 'None'],
    ['AI findings', before.ai_review.findings.length, after.ai_review.findings.length]
  ]);
  for (const row of comparisonTable.querySelectorAll('tbody tr')) {
    if (row.children[1].textContent !== row.children[2].textContent) {row.classList.add('evidence-changed'); row.children[0].append(el('span', ' · Changed'));}
    row.hidden = state.differencesOnly && !row.classList.contains('evidence-changed');
  }
  if (before.verification.contract_hash !== after.verification.contract_hash || before.verification.solver_version !== after.verification.solver_version || before.verification.translator_version !== after.verification.translator_version)
    summary.append(el('p', 'Solver configurations differ; these outcomes do not establish a regression.', 'notice-inline'));
  if (before.ai_review.prompt_hash !== after.ai_review.prompt_hash || before.ai_review.model_id !== after.ai_review.model_id)
    summary.append(el('p', 'AI model or review instructions changed between these runs.', 'notice-inline'));
  if (['queued','running'].includes(data.review.execution)) summary.append(el('p', 'Comparison run is in progress. Showing its previous completed evidence.', 'notice-inline'));
  solverComparison(page, before.verification, after.verification, left, right);
  const findings = section(page, 'AI finding changes');
  const changes = findingChanges(before.ai_review, after.ai_review).filter(c => !state.differencesOnly || c.status !== 'Unchanged');
  if (!changes.length) findings.append(el('p', state.differencesOnly ? 'No AI finding differences.' : 'Neither run reported AI findings.'));
  else for (const change of changes) {
    const f = change.after ?? change.before;
    const item = section(findings, change.status + ' · ' + f.path);
    table(item, ['Finding', left, right], ['line','severity','trigger','expected','actual','explanation'].map(key => [human(key), change.before?.[key] ?? 'Not reported', change.after?.[key] ?? 'Not reported']));
  }
  if (changes.some(c => c.status === 'No longer reported')) findings.append(el('p', 'No longer reported means absent from the later AI output; it does not prove a fix.', 'muted'));
  const allPaths = [...new Set([...before.snapshot.sources, ...after.snapshot.sources].map(s => s.path))];
  const paths = allPaths.filter(path => !state.differencesOnly || sourceChanged(before.snapshot.sources.find(s=>s.path===path),after.snapshot.sources.find(s=>s.path===path)));
  if (!paths.length) {page.append(el('p','No code or image differences in the recorded snapshots.','notice-inline'));app.append(page);return;}
  const files = el('label', undefined, 'source-toolbar'); files.append(el('span', 'Compare file'));
  const select = el('select'); select.setAttribute('aria-label', 'Compare file');
  for (const path of paths) {const o=el('option',path);o.value=path;select.append(o);}
  if (!paths.includes(state.file)) state.file = paths[0] ?? '';
  select.value=state.file;select.onchange=()=>{state.file=select.value;render();};files.append(select);page.append(files);
  const oldSource=before.snapshot.sources.find(s=>s.path===state.file),newSource=after.snapshot.sources.find(s=>s.path===state.file);
  if(state.differencesOnly && !oldSource?.media_type && !newSource?.media_type) {
    const diff=changedCodeLines(oldSource,newSource);
    const t=table(page,[left+' · '+state.file,right+' · '+state.file],[]);
    for(const row of diff.rows) {
      const tr=el('tr');
      for(const side of ['before','after']) {const td=el('td');if(side===row.side){td.className=side==='before'?'code-removed':'code-added';td.append(el('pre',(side==='before'?'− ':'+ ')+row.line+'  '+row.text));}tr.append(td);}
      t.querySelector('tbody').append(tr);
    }
    if(diff.coarse) page.append(el('p','Large changed region shown as a replacement; matching lines inside that region are retained.','muted'));
    app.append(page);return;
  }
  const grid=el('div',undefined,'comparison-grid');
  for(const [label,b] of [[left,before],[right,after]]) {
    const pane=el('section',undefined,'source-region');pane.append(el('h2',label+' · '+state.file,'pane-heading'));
    const source=b.snapshot.sources.find(s=>s.path===state.file);
    if(source) renderCode(pane,source,b,'revision-'+label,true);
    else pane.append(el('p','File not present in this recorded snapshot.','notice-inline'));
    grid.append(pane);
  }
  page.append(grid);app.append(page);
}
function coverageLabel(ai) {
  const c=ai.coverage;
  return c ? c.completed_batches + '/' + c.batches + ' batches · ' + c.files + ' files · ' + c.changed_lines + ' changed lines' : 'Not recorded';
}
function changes(b) {
  const page = el('section', undefined, 'content-page');
  const header = el('div', undefined, 'comparison-meta');
  header.append(el('h2', 'Revision comparison'));
  const controls = el('div', undefined, 'split-control');
  for (const [label, value] of [
    ['Split', true],
    ['Unified', false]
  ]) {
    const n = button(label, () => {
      state.split = value;
      render();
    });
    n.setAttribute('aria-pressed', String(state.split === value));
    controls.append(n);
  }
  if (!state.compare) header.append(controls);
  page.append(header);
  comparisonPicker(page);
  if (state.compare) { compareReviews(page, b, state.cache.get(state.compare)); return; }
  const files = el('label', undefined, 'source-toolbar');
  files.append(el('span', 'Compare file'));
  const select = el('select', undefined, 'file-select');
  for (const path of new Set(
    [...(b.snapshot.sources ?? []), ...(b.snapshot.baseline_sources ?? [])].map(
      (s) => s.path
    )
  )) {
    const o = el('option', path);
    o.value = path;
    select.append(o);
  }
  select.value = state.file;
  select.onchange = () => {
    state.file = select.value;
    render();
  };
  files.append(select);
  page.append(files);
  const split = state.split && !window.matchMedia('(max-width:700px)').matches;
  if (split) {
    const grid = el('div', undefined, 'comparison-grid');
    for (const baseline of [true, false]) {
      const pane = el('section', undefined, 'source-region');
      const h = el('div', undefined, 'pane-heading');
      h.append(
        el('h2', baseline ? 'Merge base' : 'Reviewed head'),
        badge(baseline ? b.baseline : b.verification)
      );
      pane.append(
        h,
        el(
          'div',
          (baseline
            ? short(b.baseline_sha)
            : short(b.snapshot.identity.head_sha)) +
            ' · ' +
            state.file,
          'source-toolbar'
        )
      );
      renderCode(
        pane,
        selectedSource(b, baseline),
        b,
        baseline ? 'baseline-code' : 'head-code',
        baseline
      );
      grid.append(pane);
    }
    page.append(grid);
  } else {
    const pane = el('section', undefined, 'source-region');
    pane.append(
      el(
        'div',
        'Recorded PR diff · ' +
          short(b.baseline_sha) +
          ' → ' +
          short(b.snapshot.identity.head_sha),
        'pane-heading'
      )
    );
    renderCode(pane, null, b, 'unified-diff', false, true);
    page.append(pane);
  }
  const evidence = section(page, attribution(b.regression));
  evidence.append(
    el(
      'p',
      'Both results are evaluated against their recorded contract and tool versions.',
      'muted'
    )
  );
  const wrapper = el('div', undefined, 'wide-table');
  table(
    wrapper,
    ['Evidence', 'Merge base', 'Reviewed head'],
    [
      ['Solver outcome', outcome(b.baseline)[0], outcome(b.verification)[0]],
      ['Source replay', replayLabel(b.baseline), replayLabel(b.verification)],
      [
        'Translated output',
        b.baseline.replay?.expected,
        b.verification.replay?.expected
      ],
      [
        'Source output',
        b.baseline.replay?.actual,
        b.verification.replay?.actual
      ],
      [
        'Recorded inputs',
        b.baseline.counterexample
          ? JSON.stringify(b.baseline.counterexample)
          : 'Not recorded',
        b.verification.counterexample
          ? JSON.stringify(b.verification.counterexample)
          : 'Not recorded'
      ]
    ]
  );
  evidence.append(wrapper);
  if (
    b.baseline.contract_hash !== b.verification.contract_hash ||
    b.baseline.translator_version !== b.verification.translator_version ||
    b.baseline.solver_version !== b.verification.solver_version
  )
    evidence.append(
      el(
        'p',
        'Verification configurations differ. Do not infer regression from these outcomes.',
        'notice-inline'
      )
    );
  const contract = section(page, 'Approved scope');
  scope(contract, b);
  page.append(
    append(
      el('div', undefined, 'button-row'),
      button('Return to findings', () => switchTab('Findings'))
    )
  );
  app.append(page);
}
function contractView(b) {
  const page = el('section', undefined, 'content-page');
  page.append(
    el('h2', 'Approved contract'),
    el('p', 'Trusted operator configuration · read only', 'muted')
  );
  fields(page, {
    Function: b.contract.function,
    Path: b.contract.path,
    'Return type': b.contract.return_sort,
    'Approved by': b.contract.approval.approved_by,
    'Approval reference': b.contract.approval.reference,
    'Approved at': time(b.contract.approval.approved_at),
    'Contract hash': b.contract_hash
  });
  scope(page, b);
  table(
    page,
    ['Parameter', 'Type', 'Minimum', 'Maximum'],
    b.contract.parameters.map((p) => [p.name, p.sort, p.min, p.max])
  );
  disclosure(page, 'Canonical contract', b.contract, 'contract');
  app.append(page);
}
function runDetails(b, r) {
  const page = el('section', undefined, 'content-page');
  page.append(el('h2', 'Run details'));
  fields(page, {
    Execution: human(b.execution),
    Freshness:
      b.freshness === 'superseded' ? 'Superseded' : 'Current as of last check',
    'Last checked': time(b.last_checked_at),
    Publication: human(b.publication),
    'Reviewed head': b.snapshot.identity.head_sha,
    'Latest accepted head': r.latest_known_head_sha ?? 'Not recorded',
    'Target base': b.snapshot.identity.base_sha,
    'Merge base': b.baseline_sha,
    'PR state': b.snapshot.state,
    Attribution: attribution(b.regression)
  });
  const solver = section(page, 'Solver evidence');
  fields(solver, {
    Outcome: outcome(b.verification)[0],
    'Solver result': human(b.verification.solver_result),
    Replay: replayLabel(b.verification),
    Duration: b.verification.duration_ms + ' ms',
    'Source hash': b.verification.source_hash,
    'Contract hash': b.contract_hash
  });
  const ai = section(page, 'AI review');
  fields(ai, {
    Status: aiStatus(b.ai_review),
    Model: b.ai_review.model_id,
    Coverage: b.ai_review.coverage ? b.ai_review.coverage.completed_batches + '/' + b.ai_review.coverage.batches + ' batches · ' + b.ai_review.coverage.files + ' files · ' + b.ai_review.coverage.changed_lines + ' changed lines' : 'Not recorded',
    'Input tokens': b.ai_review.input_tokens,
    'Output tokens': b.ai_review.output_tokens,
    'Cost USD': b.ai_review.cost_usd,
    Duration: b.ai_review.duration_ms + ' ms',
    Reason: b.ai_review.reason
  });
  disclosure(
    page,
    'Generated query and tool versions',
    {
      query: b.verification.query,
      query_hash: b.verification.query_hash,
      translator: b.verification.translator_version,
      solver: b.verification.solver_version
    },
    'query'
  );
  disclosure(
    page,
    'Coverage, omissions and limitations',
    {
      coverage: b.snapshot.context.coverage,
      omissions: [
        ...(b.snapshot.context.omissions ?? []),
        ...(b.ai_review.omissions ?? [])
      ],
      limitations: b.limitations,
      ci: b.snapshot.ci ?? []
    },
    'coverage'
  );
  const citations = section(page, 'Source citations');
  for (const s of b.snapshot.sources ?? []) {
    const link = /^[a-f0-9]{40}$/.test(s.sha)
      ? gitLink(
          b.snapshot.head_repository,
          '/blob/' +
            s.sha +
            '/' +
            s.path.split('/').map(encodeURIComponent).join('/') +
            '#L' +
            s.start_line,
          s.path + ':' + s.start_line + '–' + s.end_line
        )
      : null;
    citations.append(
      link ?? el('p', s.path + ':' + s.start_line + '–' + s.end_line)
    );
    fields(citations, {
      'Source SHA': s.sha,
      'Evidence ID': s.evidence_id,
      Hash: s.hash
    });
  }
  disclosure(page, 'Immutable evidence bundle', b, 'raw');
  app.append(page);
}
function staleNotice(b, r) {
  if (
    b.freshness !== 'superseded' &&
    (!r.latest_known_head_sha ||
      r.latest_known_head_sha === b.snapshot.identity.head_sha)
  )
    return null;
  const stale = el('div', undefined, 'stale');
  stale.dataset.live = 'stale';
  stale.append(
    el(
      'span',
      'Newer revision available. You are inspecting historical evidence.'
    )
  );
  const latest = state.rows.find(
    (x) =>
      x.pr_number === b.snapshot.identity.pr_number &&
      x.head_sha === r.latest_known_head_sha &&
      x.id !== state.selected
  );
  if (latest)
    stale.append(button('View latest evidence', () => selectReview(latest.id)));
  return stale;
}
function revisionOptions(data) {
  const r = data.review;
  const pr = r.pr_number ?? data.bundle?.snapshot.identity.pr_number;
  const rows = state.rows.filter(row => String(row.pr_number) === String(pr));
  if (!rows.some(row => row.id === state.selected)) rows.push({...r, id: state.selected});
  return rows.map(row => ({
    id: row.id,
    label: (row.head_sha === r.latest_known_head_sha ? 'Latest · ' : '') + short(row.head_sha) +
      ' · ' + human(row.execution) + ' · ' + human(row.verification_status ?? state.cache.get(row.id)?.bundle?.verification.status) +
      ' · AI ' + human(row.ai_status ?? state.cache.get(row.id)?.bundle?.ai_review.status) +
      ' · ' + time(row.last_checked_at ?? row.created_at) + ' · ' + row.id.slice(0, 6)
  }));
}
function revisionSelector(data) {
  const label = el('label', undefined, 'revision-selector');
  label.append(el('span', 'Revision'));
  const select = el('select');
  select.setAttribute('aria-label', 'PR revision');
  select.dataset.live = 'revision-selector';
  fillRevisionOptions(select, data);
  select.onchange = () => selectReview(select.value);
  label.append(select);
  return label;
}
function fillRevisionOptions(select, data) {
  const options = revisionOptions(data);
  const signature = JSON.stringify(options);
  if (select.dataset.options !== signature) {
    select.replaceChildren();
    for (const item of options) {
      const option = el('option', item.label);
      option.value = item.id;
      select.append(option);
    }
    select.dataset.options = signature;
  }
  select.value = state.selected;
}
function workflowStage(data, stage) {
  const r = data.review;
  if (r.execution === 'queued') return 'Queued';
  const progress = r.progress?.[stage];
  const recorded = progress?.status;
  if (r.execution === 'running' && recorded === 'running' && progress.total) return 'Reviewing batch ' + Math.min(progress.completed + 1, progress.total) + ' of ' + progress.total;
  if (r.execution === 'failed') return recorded && recorded !== 'running' ? human(recorded) : 'Stopped';
  if (recorded) return human(recorded);
  if (r.execution === 'running') return 'Waiting';
  const result = stage === 'solver' ? data.bundle?.verification : stage === 'ai' ? data.bundle?.ai_review : data.bundle?.explanation;
  return human(result?.status);
}
function workflowControls(data) {
  const r = data.review;
  const box = el('div', undefined, 'workflow-controls revision-strip');
  box.dataset.live = 'workflow';
  const active = ['queued', 'running'].includes(r.execution);
  const stale = r.freshness === 'superseded' || (r.latest_known_head_sha && r.head_sha !== r.latest_known_head_sha);
  const pending = state.runPending === r.id;
  const run = button(pending ? 'Starting…' : active ? 'Workflow ' + r.execution + '…' : 'Run workflow', () => runWorkflow(r.id));
  run.disabled = pending || active || stale || state.fixture;
  run.title = stale ? 'Select the latest PR revision to run the workflow' : 'Rerun solver verification and AI review';
  box.append(run);
  const status = el('span', state.runErrors.get(r.id) || (pending ? 'Requesting run…' :
    r.execution === 'queued' ? 'Queued · waiting for the engine' :
    r.execution === 'running' ? 'Workflow running' :
    r.execution === 'failed' ? 'Run failed · see Run details' :
    r.publication === 'pending' || r.publication === 'uncertain' ? 'Checks complete · publishing summary' :
    'Run complete · ' + human(r.publication)));
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  box.append(status);
  for (const [stage, label] of [['solver', 'Solver'], ['ai', 'AI review'], ['explanation', 'Explanation']]) {
    const item = el('span', label + ' · ' + workflowStage(data, stage), 'workflow-stage');
    item.setAttribute('role', 'status');
    item.setAttribute('aria-live', 'polite');
    box.append(item);
  }
  if (active && data.bundle) box.append(el('span', 'Showing previous run evidence until this run completes.', 'muted'));
  return box;
}
function updateWorkflow(data) {
  const old = app.querySelector('[data-live="workflow"]');
  if (old) old.replaceWith(workflowControls(data));
}
async function runWorkflow(id) {
  if (state.runPending) return;
  state.runPending = id;
  state.runErrors.delete(id);
  updateWorkflow(current());
  try {
    const response = await fetch('/api/reviews/' + encodeURIComponent(id) + '/run', {
      method: 'POST', credentials: 'same-origin', headers: { 'x-dashboard-action': 'run' }
    });
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}));
      throw new Error(detail.error || 'Could not start workflow (' + response.status + ')');
    }
    const result = await response.json();
    const cached = state.cache.get(id);
    if (cached) {
      cached.review.execution = result.execution;
      cached.review.progress = {};
      if (cached.bundle) cached.bundle.execution = result.execution;
    }
  } catch (error) {
    state.runErrors.set(id, error.message + '. Refresh status before retrying.');
  } finally {
    state.runPending = null;
    if (current()) updateWorkflow(current());
    await refresh();
  }
}
function refreshMetadata(data) {
  const b = data?.bundle,
    r = data?.review;
  updateWorkflow(data);
  const selector = app.querySelector('[data-live="revision-selector"]');
  if (selector && document.activeElement !== selector) fillRevisionOptions(selector, data);
  if (!b) return;
  const update = (key, text) => {
    const n = app.querySelector('[data-live="' + key + '"]');
    if (n && n.textContent !== text) n.textContent = text;
  };
  update('latest', short(r.latest_known_head_sha));
  const latest = app.querySelector('[data-live="latest"]');
  if (latest) latest.title = r.latest_known_head_sha ?? 'Not recorded';
  update('checked', 'Checked ' + time(b.last_checked_at));
  update('execution', 'One function · ' + human(b.execution));
  const old = app.querySelector('[data-live="stale"]'),
    fresh = staleNotice(b, r);
  if (old && !fresh) old.remove();
  else if (!old && fresh) app.querySelector('.tabs')?.before(fresh);
  else if (old && fresh && old.textContent !== fresh.textContent)
    old.replaceWith(fresh);
  if (state.tab === 'Run details') {
    const values = {
      Execution: human(b.execution),
      Freshness:
        b.freshness === 'superseded'
          ? 'Superseded'
          : 'Current as of last check',
      'Last checked': time(b.last_checked_at),
      Publication: human(b.publication),
      'Latest accepted head': r.latest_known_head_sha ?? 'Not recorded'
    };
    for (const dt of app.querySelectorAll('dt'))
      if (Object.hasOwn(values, dt.textContent))
        dt.nextElementSibling.textContent = values[dt.textContent];
  }
}
function render() {
  app.replaceChildren();
  if (state.queue) {
    renderQueue();
    return;
  }
  const data = current();
  if (!data) {
    app.append(
      append(
        el('div', undefined, 'empty'),
        el(
          'h2',
          state.selected ? 'Loading review…' : 'No persisted reviews yet.'
        ),
        button('View reviews', () => {
          state.queue = true;
          render();
        })
      )
    );
    return;
  }
  const b = data.bundle,
    r = data.review;
  const header = el('header', undefined, 'review-header');
  const crumb = el('div', undefined, 'breadcrumb');
  crumb.append(
    button(
      'Reviews',
      () => {
        remember();
        state.queue = true;
        render();
      },
      'link-button'
    ),
    el('span', '/'),
    el('span', 'PR #' + (b?.snapshot.identity.pr_number ?? r.pr_number ?? '—'))
  );
  crumb.append(revisionSelector(data));
  header.append(crumb, workflowControls(data));
  if (!b) {
    header.append(
      el(
        'h1',
        r.execution === 'failed'
          ? 'Review execution failed'
          : 'Review in progress'
      )
    );
    fields(header, {
      Execution: human(r.execution),
      'Reviewed head': r.head_sha,
      Publication: human(r.publication)
    });
    header.append(
      el(
        'p',
        'No completed evidence bundle is available for this revision.',
        'muted'
      )
    );
    app.append(header);
    return;
  }
  const row = el('div', undefined, 'heading-row');
  row.append(el('h1', b.snapshot.title));
  const link = gitLink(
    b.snapshot.repository,
    '/pull/' + b.snapshot.identity.pr_number,
    'Open in GitHub'
  );
  if (link) row.append(link);

  header.append(row);
  const meta = el('div', undefined, 'revision-strip');
  for (const [label, value] of [
    ['Reviewed head', b.snapshot.identity.head_sha],
    ['Merge base', b.baseline_sha],
    ['Latest accepted', r.latest_known_head_sha]
  ]) {
    const item = el('span', label);
    const code = el('code', short(value));
    if (label === 'Latest accepted') code.dataset.live = 'latest';
    code.title = value ?? 'Not recorded';
    item.append(code);
    meta.append(item);
  }
  const checked = el('span', 'Checked ' + time(b.last_checked_at));
  checked.dataset.live = 'checked';
  const execution = el('span', 'One function · ' + human(b.execution));
  execution.dataset.live = 'execution';
  meta.append(checked, execution);
  header.append(meta);
  app.append(header);
  const stale = staleNotice(b, r);
  if (stale) app.append(stale);
  const tabs = el('nav', undefined, 'tabs');
  tabs.setAttribute('aria-label', 'Review views');
  for (const name of ['Findings', 'Changes', 'Contract', 'Run details']) {
    const n = button(name, () => switchTab(name));
    n.dataset.focus = 'tab:' + name;
    if (state.tab === name) n.setAttribute('aria-current', 'page');
    tabs.append(n);
  }
  app.append(tabs);
  if (state.tab === 'Findings') findingWorkspace(b);
  else if (state.tab === 'Changes') changes(b);
  else if (state.tab === 'Contract') contractView(b);
  else runDetails(b, r);
  restore();
}
function summary(row) {
  const b = state.cache.get(row.id)?.bundle;
  return {
    verification: row.verification_status
      ? {
          status: row.verification_status,
          replay: { status: row.replay_status }
        }
      : b?.verification,
    ai: row.ai_status ? { status: row.ai_status } : b?.ai_review
  };
}
function category(row) {
  const v = summary(row).verification;
  if (row.execution === 'queued' || row.execution === 'running')
    return 'Running';
  if (row.execution === 'failed') return 'Needs attention';
  if (
    (row.ai_findings_count ??
      state.cache.get(row.id)?.bundle?.ai_review?.findings?.length ??
      0) > 0
  )
    return 'Needs attention';
  if (v?.status === 'verified') return 'Verified within scope';
  if (v) return 'Needs attention';
  return 'Outcome not loaded';
}
function renderQueue() {
  const page = el('section', undefined, 'queue');
  page.append(
    el('h1', 'Reviews'),
    el('p', 'Persisted revisions and their scoped evidence.', 'muted')
  );
  const controls = el('div', undefined, 'queue-tools');
  const label = el('label');
  label.append(el('span', 'Search reviews'));
  const search = el('input');
  search.type = 'search';
  search.placeholder = 'PR number, title or revision';
  search.value = state.search;
  search.oninput = () => {
    state.search = search.value;
    drawRows();
  };
  label.append(search);
  controls.append(label);
  const filter = el('label');
  filter.append(el('span', 'Show'));
  const select = el('select');
  for (const x of [
    'All',
    'Needs attention',
    'Running',
    'Verified within scope',
    'Outcome not loaded'
  ]) {
    const o = el('option', x);
    o.value = x;
    select.append(o);
  }
  select.value = state.filter;
  select.onchange = () => {
    state.filter = select.value;
    drawRows();
  };
  filter.append(select);
  controls.append(filter);
  page.append(controls);
  const rows = el('div');
  page.append(rows);
  app.append(page);
  function drawRows() {
    rows.replaceChildren();
    const matching = state.rows.filter((r) => {
      const b = state.cache.get(r.id)?.bundle;
      return (
        [r.pr_number, r.head_sha, r.title, b?.snapshot.title]
          .join(' ')
          .toLowerCase()
          .includes(state.search.toLowerCase()) &&
        (state.filter === 'All' || category(r) === state.filter)
      );
    });
    if (!matching.length) {
      rows.append(
        el(
          'p',
          state.rows.length
            ? 'No reviews match these filters.'
            : 'No reviews yet. Reviews appear after the configured repository has been reconciled or a webhook accepted.',
          'empty'
        )
      );
      return;
    }
    for (const group of [
      'Needs attention',
      'Running',
      'Verified within scope',
      'Outcome not loaded'
    ]) {
      const items = matching.filter((r) => category(r) === group);
      if (!items.length) continue;
      const s = el('section', undefined, 'queue-group');
      s.append(el('h2', group + ' · ' + items.length));
      for (const r of items) {
        const b = state.cache.get(r.id)?.bundle;
        const n = button('', () => selectReview(r.id), 'review-row');
        n.append(el('strong', 'PR #' + r.pr_number));
        const title = el(
          'span',
          b?.snapshot.title ?? r.title ?? 'Open revision to inspect evidence'
        );
        title.append(
          el(
            'small',
            r.freshness === 'superseded'
              ? 'Historical revision'
              : 'Current as of check'
          )
        );
        n.append(title, el('code', short(r.head_sha), 'mono'));
        const status = el('span', human(r.execution), 'row-state');
        status.append(
          el(
            'small',
            summary(r).verification
              ? outcome(summary(r).verification)[0]
              : 'Outcome not loaded'
          ),
          el(
            'small',
            summary(r).ai ? aiStatus(summary(r).ai) : 'AI status not loaded'
          )
        );
        n.append(status);
        s.append(n);
      }
      rows.append(s);
    }
  }
  state.redrawRows = drawRows;
  drawRows();
}
async function api(path) {
  const response = await fetch(path, {
    cache: 'no-store',
    credentials: 'same-origin'
  });
  if (!response.ok) {
    const e = new Error(
      response.status === 401 || response.status === 403
        ? 'Access required. Sign in with repository authorization.'
        : 'Could not refresh evidence (' +
            response.status +
            '). Last loaded evidence may be stale.'
    );
    e.denied = response.status === 401 || response.status === 403;
    throw e;
  }
  return response.json();
}
function failure(error) {
  if (error.denied) {
    state.cache.clear();
    state.rows = [];
    state.signature = '';
    state.queueSignature = '';
    state.redrawRows = null;
    app.replaceChildren(
      append(
        el('div', undefined, 'empty'),
        el('h2', 'Access required'),
        el('p', 'Private evidence has been cleared.')
      )
    );
  }
  notice.hidden = false;
  notice.textContent = error.message;
  notice.parentElement.classList.add('error');
  $('#retry').hidden = false;
  state.delay = Math.min(state.delay * 2, 60000);
}
function healthy() {
  notice.textContent = '';
  notice.hidden = true;
  notice.parentElement.classList.remove('error');
  $('#retry').hidden = true;
  $('#mode').textContent = '';
  $('#mode').hidden = true;
  $('#sync').textContent = 'Last sync ' + new Date().toLocaleTimeString();
  state.delay = 5000;
}
async function selectReview(id) {
  remember();
  state.selected = id;
  state.compare = '';
  if (globalThis.location && globalThis.history) {
    const url = new URL(globalThis.location.href);
    url.searchParams.set('review', id);
    url.searchParams.delete('finding');
    url.searchParams.delete('compare');
    globalThis.history.replaceState(null, '', url);
  }
  state.queue = false;
  state.tab = 'Findings';
  saveWorkspace();
  state.finding = 'solver';
  state.file = '';
  state.findingFile = '';
  state.source = 'source';
  state.focus = false;
  state.mobileList = false;
  state.signature = '';
  render();
  await refresh();
}
async function refresh() {
  clearTimeout(state.timer);
  const epoch = ++state.epoch;
  try {
    const list = await api('/api/reviews');
    if (epoch !== state.epoch) return;
    state.rows = list.reviews ?? [];
    state.fixture = list.mode === 'fixture';
    if (!state.initialized) {
      state.initialized = true;
      const params = new URLSearchParams(globalThis.location?.search ?? '');
      restoreWorkspace(params);
      saveWorkspace();
    }
    const id = state.selected;
    let data = null;
    if (id) {
      data = normalize(await api('/api/reviews/' + encodeURIComponent(id)));
      if (epoch !== state.epoch || id !== state.selected) return;
      state.cache.set(id, data);
      if (data.bundle) {
        if (!state.file) state.file = data.bundle.contract.path;
        if (
          state.finding.startsWith('ai:') &&
          state.finding !== 'ai:summary' &&
          !data.bundle.ai_review.findings?.[Number(state.finding.slice(3))]
        )
          state.finding = 'solver';
      }
    }
    const compareId = state.compare;
    if (state.tab === 'Changes' && compareId) {
      const compared = normalize(await api('/api/reviews/' + encodeURIComponent(compareId)));
      if (epoch !== state.epoch || compareId !== state.compare || id !== state.selected) return;
      if (String(compared.review.pr_number) !== String(data.review.pr_number)) throw new Error('Comparison revision belongs to another PR');
      state.cache.set(compareId, compared);
    }
    const signature = evidenceSignature(data) + (state.tab === 'Changes' && state.compare ? JSON.stringify(state.cache.get(state.compare)) : '');
    const queueSignature = JSON.stringify(state.rows);
    healthy();
    if (data && (['queued', 'running'].includes(data.review.execution) || ['pending', 'uncertain'].includes(data.review.publication))) state.delay = 1000;
    if (state.queue) {
      if (queueSignature !== state.queueSignature) {
        if (state.redrawRows) state.redrawRows();
        else render();
      }
    } else if (signature !== state.signature) {
      remember();
      render();
    } else refreshMetadata(data);
    state.signature = signature;
    state.queueSignature = queueSignature;
  } catch (e) {
    if (epoch === state.epoch) failure(e);
  } finally {
    if (epoch === state.epoch && document.visibilityState !== 'hidden')
      state.timer = setTimeout(refresh, state.delay);
  }
}
// Bootstrap
$('#retry').onclick = refresh;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refresh();
  else clearTimeout(state.timer);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && state.focus) {
    state.focus = false;
    render();
    app.querySelector('[data-focus="focus-code"]')?.focus();
  }
});
window.matchMedia('(max-width:700px)').addEventListener('change', () => {
  if (state.tab === 'Changes' && !state.queue) {
    remember();
    render();
  }
});
refresh();
`;
