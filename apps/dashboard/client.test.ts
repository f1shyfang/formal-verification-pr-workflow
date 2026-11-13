import { test } from "node:test";
import assert from "node:assert/strict";
import { createContext, runInContext, Script } from "node:vm";
import { dashboardScript } from "./client.js";

function runtime() {
  const nodes = new Map<string, any>();
  const document = {
    visibilityState: "hidden",
    querySelector(selector: string) {
      if (!nodes.has(selector))
        nodes.set(selector, {
          textContent: "",
          hidden: false,
          parentElement: { classList: { add() {}, remove() {} } },
          replaceChildren() {},
        });
      return nodes.get(selector);
    },
  };
  const context = createContext({
    document,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    console,
  });
  runInContext(
    dashboardScript.slice(0, dashboardScript.indexOf("// Bootstrap")),
    context,
  );
  return {
    context,
    read: (code: string) => runInContext(code, context),
    nodes,
  };
}

test("browser script parses independently of TypeScript compilation", () => {
  assert.doesNotThrow(() => new Script(dashboardScript));
});

test("source replay is required for a confirmed violation; mismatch cannot pass", () => {
  const { read } = runtime();
  assert.equal(
    read("outcome({status:'violated',replay:{status:'unavailable'}})[0]"),
    "Counterexample found · Replay unconfirmed",
  );
  assert.equal(
    read("outcome({status:'violated',replay:{status:'confirmed'}})[0]"),
    "Violation confirmed",
  );
  assert.equal(
    read("outcome({status:'verified',replay:{status:'mismatch'}})[0]"),
    "Verification error",
  );
  assert.equal(
    read("outcome({status:'inconclusive'})[0]"),
    "Could not determine",
  );
  assert.equal(
    read("outcome({status:'unsupported'})[0]"),
    "Outside supported scope",
  );
});

test("contract presentation retains grouping and exact bigint decimals", () => {
  const { context, read } = runtime();
  context.expr = {
    op: "sub",
    args: [
      { op: "int", value: "900719925474099312345" },
      {
        op: "sub",
        args: [
          { op: "var", name: "balance" },
          { op: "var", name: "amount" },
        ],
      },
    ],
  };
  assert.equal(
    read("expression(expr)"),
    "(900719925474099312345n − (balance − amount))",
  );
});

test("live review metadata supersedes immutable bundle execution and freshness", () => {
  const { read } = runtime();
  assert.equal(
    read(
      "normalize({review:{freshness:'superseded',publication:'failed'},bundle:{snapshot:{},freshness:'current_as_of_check',publication:'published'}}).bundle.freshness",
    ),
    "superseded",
  );
  assert.equal(
    read("normalize({review:{execution:'running'},bundle:null}).bundle"),
    null,
  );
});

test("completed execution without evidence is not classified as verified", () => {
  const { read } = runtime();
  assert.equal(
    read("category({id:'x',execution:'completed'})"),
    "Outcome not loaded",
  );
  assert.equal(
    read("category({id:'x',execution:'failed'})"),
    "Needs attention",
  );
  assert.equal(read("aiStatus({status:'disabled',findings:[]})"), "AI not run");
});

test("background refresh does not re-render unchanged evidence", async () => {
  const { read } = runtime();
  read(`globalThis.renders=0; render=()=>{renders++}; remember=()=>{};
    api=async path=>path==='/api/reviews'?{reviews:[{id:'a'}]}:{review:{execution:'running'},bundle:null};`);
  await read("refresh()");
  await read("refresh()");
  assert.equal(read("renders"), 1);
});

test("a late response cannot replace a newer refresh", async () => {
  const { context, read } = runtime();
  let release: (v: unknown) => void = () => {};
  context.oldList = new Promise((resolve) => {
    release = resolve;
  });
  read(`render=()=>{};remember=()=>{};globalThis.calls=0;
    api=async path=>path==='/api/reviews'?(++calls===1?oldList:{reviews:[{id:'new'}]}):{review:{execution:'running'},bundle:null};`);
  const old = read("refresh()");
  await read("refresh()");
  release({ reviews: [{ id: "old" }] });
  await old;
  assert.equal(read("state.selected"), "new");
  assert.equal(read("state.rows[0].id"), "new");
});

test("inbox classifies compact summaries without loading artifact bundles", () => {
  const { read } = runtime();
  assert.equal(
    read(
      "category({id:'x',execution:'completed',verification_status:'verified',replay_status:'not_needed',ai_findings_count:0})",
    ),
    "Verified within scope",
  );
  assert.equal(
    read(
      "category({id:'x',execution:'completed',verification_status:'verified',ai_findings_count:1})",
    ),
    "Needs attention",
  );
});

test("live metadata changes do not replace the evidence DOM", async () => {
  const { read } = runtime();
  read(`globalThis.renders=0;globalThis.updates=0;globalThis.tick=0;render=()=>{renders++};remember=()=>{};refreshMetadata=()=>{updates++};
    api=async path=>path==='/api/reviews'?{reviews:[{id:'a'}]}:{review:{last_checked_at:String(++tick)},bundle:{snapshot:{},contract:{path:'test.ts'},ai_review:{findings:[]}}};`);
  await read("refresh()");
  await read("refresh()");
  assert.equal(read("renders"), 1);
  assert.equal(read("updates"), 1);
});

test("returning from comparison restores the finding's file", () => {
  const { read } = runtime();
  read(
    "remember=()=>{};render=()=>{};app.querySelector=()=>null;state.file='finding.ts';switchTab('Changes');state.file='other.ts';switchTab('Findings');",
  );
  assert.equal(read("state.file"), "finding.ts");
});

test("workflow action sends one request and refreshes queued progress", async () => {
  const { context, read } = runtime();
  let release: (value: unknown) => void = () => {};
  let calls = 0;
  (context as any).fetch = async (_url: string, init: any) => {
    calls++;
    assert.equal(init.method, "POST");
    assert.equal(init.headers["x-dashboard-action"], "run");
    return new Promise((resolve) => {
      release = resolve;
    });
  };
  read(`
    updateWorkflow = () => {};
    refresh = async () => {};
    state.selected = 'abc';
    state.cache.set('abc', { review: {id:'abc',execution:'completed'}, bundle: {execution:'completed'} });
  `);
  const first = read("runWorkflow('abc')");
  await read("runWorkflow('abc')");
  assert.equal(calls, 1);
  release({ ok: true, json: async () => ({ execution: "queued" }) });
  await first;
  assert.equal(read("current().review.execution"), "queued");
  assert.equal(read("state.runPending"), null);
});

test("stage progress separates current execution from previous results", () => {
  const { read } = runtime();
  read(
    `globalThis.data={review:{execution:'running',progress:{solver:{status:'verified'},ai:{status:'running'}}},bundle:{verification:{status:'violated'},ai_review:{status:'complete'}}};`,
  );
  assert.equal(read("workflowStage(data,'solver')"), "verified");
  assert.equal(read("workflowStage(data,'ai')"), "running");
  assert.equal(read("workflowStage(data,'explanation')"), "Waiting");
  read("data.review.execution='queued'");
  assert.equal(read("workflowStage(data,'solver')"), "Queued");
});

test("polling replaces previous evidence automatically when a run completes", async () => {
  const { read } = runtime();
  read(`globalThis.renders=0; globalThis.finished=false; render=()=>{renders++}; remember=()=>{};
    api=async path=>path==='/api/reviews'?{reviews:[{id:'a'}]}:{review:{execution:finished?'completed':'running'},bundle:{snapshot:{},contract:{path:'test.ts'},ai_review:{findings:[]},verification:{status:finished?'verified':'inconclusive'}}};`);
  await read("refresh()");
  assert.equal(read("state.delay"), 1000);
  read("finished=true");
  await read("refresh()");
  assert.equal(read("renders"), 2);
  assert.equal(read("current().bundle.verification.status"), "verified");
  assert.equal(read("state.delay"), 5000);
});

test("historical review deep link remains selected instead of the latest revision", async () => {
  const { context, read } = runtime();
  const id = "c".repeat(64);
  context.location = { search: "?review=" + id + "&finding=ai" };
  read(
    `render=()=>{};remember=()=>{};api=async path=>path==='/api/reviews'?{reviews:[{id:'latest'}]}:{review:{execution:'completed'},bundle:null};`,
  );
  await read("refresh()");
  assert.equal(read("state.selected"), id);
  assert.equal(read("state.finding"), "ai:summary");
});

test("revision selector includes historical runs of this PR and labels the latest head", () => {
  const { read } = runtime();
  read(
    `state.selected='wallet';state.rows=[{id:'latest',pr_number:1,head_sha:'newhead',execution:'completed',ai_status:'complete'},{id:'wallet',pr_number:1,head_sha:'wallethead',execution:'completed',ai_status:'complete'},{id:'other',pr_number:2,head_sha:'otherhead'}];globalThis.options=revisionOptions({review:{pr_number:1,latest_known_head_sha:'newhead'}});`,
  );
  assert.equal(read("options.length"), 2);
  assert.match(read("options[0].label"), /^Latest · newhead/);
  assert.match(read("options[1].label"), /wallethead.*AI complete/);
});

test("switching revisions clears old finding context and refreshes the selected review", async () => {
  const { read } = runtime();
  read(
    `remember=()=>{};render=()=>{};refresh=async()=>{};state.finding='ai:2';state.file='wallet.ts';state.tab='Changes';`,
  );
  await read("selectReview('latest')");
  assert.equal(read("state.selected"), "latest");
  assert.equal(read("state.finding"), "solver");
  assert.equal(read("state.file"), "");
  assert.equal(read("state.tab"), "Findings");
});

test("comparison distinguishes new, updated, unchanged and absent findings", () => {
  const { read } = runtime();
  read(
    `globalThis.f={path:'wallet.ts',category:'bug',trigger:'negative input',line:4,severity:'high'};globalThis.delta=findingChanges({findings:[f,{...f,trigger:'old'},{...f,trigger:'stable'}]},{findings:[{...f,line:5},{...f,trigger:'new'},{...f,trigger:'stable'}]});`,
  );
  assert.equal(
    read("delta.map(d=>d.status).join(',')"),
    "Updated,New,Unchanged,No longer reported",
  );
});

test("comparison refresh reloads both saved results when the target finishes", async () => {
  const { read } = runtime();
  read(`state.initialized=true;state.selected='wallet';state.compare='latest';state.tab='Changes';globalThis.renders=0;render=()=>{renders++};remember=()=>{};globalThis.done=false;
    api=async path=>path==='/api/reviews'?{reviews:[]}:{review:{id:path.endsWith('latest')?'latest':'wallet',pr_number:1,execution:done?'completed':'running'},bundle:{snapshot:{},contract:{path:'a'},ai_review:{findings:[]},verification:{status:done?'verified':'inconclusive'}}};`);
  await read("refresh()");
  read("done=true");
  await read("refresh()");
  assert.equal(
    read("state.cache.get('latest').bundle.verification.status"),
    "verified",
  );
  assert.equal(read("renders"), 2);
});

test("comparison link opens Changes with both specified revisions", async () => {
  const {context,read}=runtime();
  const wallet='a'.repeat(64), latest='b'.repeat(64);
  context.location={search:'?review='+wallet+'&compare='+latest};
  read(`render=()=>{};remember=()=>{};api=async path=>path==='/api/reviews'?{reviews:[]}:{review:{pr_number:2,execution:'completed'},bundle:null};`);
  await read('refresh()');
  assert.equal(read('state.selected'),wallet);
  assert.equal(read('state.compare'),latest);
  assert.equal(read('state.tab'),'Changes');
});

test('solver evidence comparison highlights changed and missing fields without key-order noise', () => {
  const {read}=runtime();
  read(`globalThis.rows=solverEvidenceRows({status:'verified',source_sha:'old',duration_ms:100,assumptions:{a:1,b:2},reason:null},{status:'verified',source_sha:'new',duration_ms:200,assumptions:{b:2,a:1},query:'unsat'});`);
  assert.equal(read("rows.filter(r=>r.changed).map(r=>r.key).join(',')"),'source_sha,duration_ms,reason,query');
});
