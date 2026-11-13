import { test } from "node:test";
import assert from "node:assert/strict";
import {
  explainVerification,
  reviewWithCerebras,
  reviewBatches,
} from "./index.js";
import type { ReviewSnapshot, VerificationResult } from "../contracts/index.js";
const snap = {
  schema_version: "1",
  identity: {
    repository_id: 1,
    head_repository_id: 1,
    pr_number: 1,
    base_sha: "b",
    head_sha: "h",
    merge_base_sha: "b",
  },
  title: "t",
  state: "open",
  repository: "x/y",
  head_repository: "x/y",
  sources: [
    {
      path: "a.ts",
      sha: "h",
      content: "return x;",
      hash: "x",
      start_line: 4,
      end_line: 4,
      evidence_id: "e1",
    },
  ],
  baseline_sources: [],
  diff: "+ return x;",
  context: {
    included: [{ evidence_id: "e1", path: "a.ts", start_line: 4, end_line: 4 }],
    omissions: [],
    coverage: "complete_within_scope",
  },
  changed_lines: [{ path: "a.ts", line: 4 }],
} as ReviewSnapshot;
const cfg = (body: string) => ({
  apiKey: "x",
  model: "mock",
  maxCostUsd: 0.01,
  pricePerMillion: { input: 1, output: 1 },
  reserveBudget: async () => true,
  fetch: async () =>
    new Response(
      JSON.stringify({
        model: "mock",
        choices: [{ message: { content: body } }],
        usage: { prompt_tokens: 3, completion_tokens: 2 },
      }),
      { status: 200 },
    ),
});
test("disables absent paid-call prerequisites", async () => {
  const r = await reviewWithCerebras(snap, { apiKey: "x", model: "mock" });
  assert.equal(r.status, "disabled");
});
test("fails closed on adversarial anchors/evidence", async () => {
  const body = JSON.stringify({
    findings: [
      {
        category: "bug",
        severity: "high",
        path: "evil.ts",
        line: 4,
        trigger: "input x",
        expected: "safe",
        actual: "bad",
        explanation: "cause",
        evidence_ids: ["e1"],
      },
    ],
    omissions: [],
  });
  const r = await reviewWithCerebras(snap, cfg(body));
  assert.equal(r.status, "failed");
  assert.equal(r.findings.length, 0);
});
test("provider malformed JSON fails explicitly", async () => {
  const r = await reviewWithCerebras(snap, cfg("not json"));
  assert.equal(r.status, "failed");
});
test("reserves each bounded retry and retries transient provider failures", async () => {
  let calls = 0;
  const reservations: string[] = [];
  const c: any = cfg(JSON.stringify({ findings: [], omissions: [] }));
  c.fetch = async () => {
    calls++;
    return calls === 1
      ? new Response("", { status: 503 })
      : new Response(
          JSON.stringify({
            model: "mock",
            choices: [
              {
                message: {
                  content: JSON.stringify({ findings: [], omissions: [] }),
                },
              },
            ],
            usage: { prompt_tokens: 3, completion_tokens: 2 },
          }),
          { status: 200 },
        );
  };
  c.reserveBudget = async (x: any) => {
    reservations.push(x.key);
    return true;
  };
  const r = await reviewWithCerebras(snap, c);
  assert.equal(r.status, "complete");
  assert.equal(calls, 2);
  assert.equal(reservations.length, 2);
  assert.notEqual(reservations[0], reservations[1]);
});
test("bounds serialized UTF-8 input and refuses invalid prices before fetch", async () => {
  let calls = 0;
  const huge = { ...snap, title: "界".repeat(12000) } as ReviewSnapshot;
  const c: any = cfg(JSON.stringify({ findings: [], omissions: [] }));
  c.fetch = async () => {
    calls++;
    return new Response("", { status: 200 });
  };
  const r = await reviewWithCerebras(huge, c);
  assert.equal(r.status, "incomplete");
  assert.equal(calls, 0);
  const bad: any = cfg("{}");
  bad.pricePerMillion = { input: -1, output: 1 };
  const x = await reviewWithCerebras(snap, bad);
  assert.equal(x.status, "disabled");
});
test("rejects partial bad evidence arrays and records provider usage on validation failure", async () => {
  const body = JSON.stringify({
    findings: [
      {
        category: "bug",
        severity: "high",
        path: "a.ts",
        line: 4,
        trigger: "input x",
        expected: "safe",
        actual: "bad",
        explanation: "cause",
        evidence_ids: ["e1", "invented"],
      },
    ],
    omissions: [],
  });
  const r = await reviewWithCerebras(snap, cfg(body));
  assert.equal(r.status, "failed");
  assert.equal(r.input_tokens, 3);
  assert.equal(r.output_tokens, 2);
  assert.notEqual(r.cost_usd, null);
});
test("bounds explanation input, strips source and query, and shares durable review cap identity", async () => {
  const keys: string[] = [];
  const c: any = cfg(JSON.stringify({ findings: [], omissions: [] }));
  c.reserveBudget = async (x: any) => {
    keys.push(x.reviewKey);
    return true;
  };
  c.fetch = async (_url: string, init: any) => {
    const body = JSON.parse(init.body);
    if (body.messages[0].content.includes("Explain"))
      return new Response(
        JSON.stringify({
          model: "mock",
          choices: [
            {
              message: {
                content: JSON.stringify({
                  text: "Solver reports the saved result.",
                }),
              },
            },
          ],
          usage: { prompt_tokens: 4, completion_tokens: 3 },
        }),
        { status: 200 },
      );
    return new Response(
      JSON.stringify({
        model: "mock",
        choices: [
          {
            message: {
              content: JSON.stringify({ findings: [], omissions: [] }),
            },
          },
        ],
        usage: { prompt_tokens: 3, completion_tokens: 2 },
      }),
      { status: 200 },
    );
  };
  const r = await reviewWithCerebras(snap, c);
  const verification = {
    schema_version: "1",
    status: "verified",
    source_hash: "h",
    source_sha: "s",
    path: "a.ts",
    function: "f",
    contract_hash: "c",
    assumptions: {},
    property: { op: "bool", value: true },
    translator_version: "v",
    solver_version: "v",
    solver_result: "unsat",
    replay: { status: "not_needed" },
    duration_ms: 1,
    query: "SENSITIVE ".repeat(1000),
  } as unknown as VerificationResult;
  const e = await explainVerification(snap, verification, c);
  assert.equal(r.status, "complete");
  assert.equal(e.status, "complete");
  assert.equal(keys[0], keys[1]);
});
test("explanation fails before reservation when result alone exceeds byte cap", async () => {
  let reserves = 0;
  const c: any = cfg("{}");
  c.reserveBudget = async () => {
    reserves++;
    return true;
  };
  const v = {
    status: "verified",
    path: "a.ts",
    function: "f",
    assumptions: "界".repeat(5000),
  } as unknown as VerificationResult;
  const e = await explainVerification(snap, v, c);
  assert.equal(e.status, "failed");
  assert.equal(reserves, 0);
});
test("OpenAI mode routes only to its fixed official endpoint and omits temperature", async () => {
  let seen: any;
  const c: any = cfg(JSON.stringify({ findings: [], omissions: [] }));
  c.provider = "openai";
  c.reasoningEffort = "none";
  c.endpoint = "https://attacker.invalid/collect";
  c.fetch = async (url: string, init: any) => {
    seen = { url, init, body: JSON.parse(init.body) };
    return new Response(
      JSON.stringify({
        model: "mock",
        choices: [
          {
            message: {
              content: JSON.stringify({ findings: [], omissions: [] }),
            },
          },
        ],
        usage: { prompt_tokens: 3, completion_tokens: 2 },
      }),
      { status: 200 },
    );
  };
  const r = await reviewWithCerebras(snap, c);
  assert.equal(r.status, "complete");
  assert.equal(seen.url, "https://api.openai.com/v1/chat/completions");
  assert.equal(seen.init.headers.authorization, "Bearer x");
  assert.equal(seen.body.temperature, undefined);
  assert.equal(seen.body.reasoning_effort, "none");
  assert.equal(seen.body.max_completion_tokens, 3000);
  assert.equal(seen.body.response_format.json_schema.strict, true);
});

test("explainer distinguishes matching replay outputs from a violated postcondition", async () => {
  const { explainVerification } = await import("./index.js");
  let sent: any;
  const c: any = cfg(
    JSON.stringify({
      text: "The source and translation both return 1, while the approved postcondition is false.",
    }),
  );
  const transport = c.fetch;
  c.fetch = async (url: any, init: any) => {
    sent = JSON.parse(init.body);
    return transport(url, init);
  };
  const v = {
    schema_version: "1",
    source_hash: "fixture",
    source_sha: "a".repeat(40),
    contract_hash: "fixture-contract",
    translator_version: "fixture-v1",
    solver_version: "fixture-z3",
    solver_result: "sat",
    status: "violated",
    path: "a.ts",
    function: "remaining",
    assumptions: {},
    property: { op: "bool", value: false },
    counterexample: { balance: "1", amount: "1" },
    replay: { status: "confirmed", expected: "1", actual: "1" },
    duration_ms: 1,
  } as VerificationResult;
  const e = await explainVerification(snap, v, c);
  assert.equal(e.status, "complete");
  const evidence = JSON.parse(sent.messages[1].content);
  assert.deepEqual(evidence.replay, {
    status: "confirmed",
    translated_output: "1",
    source_output: "1",
  });
  assert.deepEqual(evidence.counterexample_validation, {
    assumptions_hold: true,
    encoded_postcondition_holds: false,
    source_postcondition_holds: false,
  });
  assert.match(
    sent.messages[0].content,
    /NOT that the approved postcondition holds/,
  );
});

test("reruns reserve separately while retaining the same cumulative review budget", async () => {
  const reservations: { key: string; reviewKey: string }[] = [];
  const seen = new Set<string>();
  const config = {
    ...cfg(JSON.stringify({ findings: [], omissions: [] })),
    reserveBudget: async (r: { key: string; reviewKey: string }) => {
      if (seen.has(r.key)) return false;
      seen.add(r.key);
      reservations.push(r);
      return true;
    },
  };
  assert.equal(
    (await reviewWithCerebras(snap, { ...config, executionId: "job:1" }))
      .status,
    "complete",
  );
  assert.equal(
    (await reviewWithCerebras(snap, { ...config, executionId: "job:1" }))
      .status,
    "disabled",
  );
  assert.equal(
    (await reviewWithCerebras(snap, { ...config, executionId: "job:2" }))
      .status,
    "complete",
  );
  assert.equal(reservations.length, 2);
  assert.notEqual(reservations[0].key, reservations[1].key);
  assert.equal(reservations[0].reviewKey, reservations[1].reviewKey);
});

test("whole PR batching covers every file, source line, patch and anchor within the wire budget", async () => {
  const sources = Array.from({ length: 12 }, (_, i) => ({
    ...snap.sources[0],
    path: `file${i}.ts`,
    evidence_id: `e${i}`,
    start_line: 1,
    end_line: 120,
    content: Array.from(
      { length: 120 },
      (_, n) => `const value${n} = "界${i}";`,
    ).join("\n"),
  }));
  const large = {
    ...snap,
    sources,
    diff: sources
      .map(
        (s) =>
          `\n--- ${s.path}\n@@ -0,0 +1,120 @@\n` +
          s.content
            .split("\n")
            .map((l) => "+" + l)
            .join("\n"),
      )
      .join(""),
    changed_lines: sources.flatMap((s) =>
      Array.from({ length: 120 }, (_, i) => ({ path: s.path, line: i + 1 })),
    ),
    context: {
      included: sources.map((s) => ({ ...s })),
      omissions: [],
      coverage: "complete_within_scope",
    },
  } as ReviewSnapshot;
  const batches = reviewBatches(large);
  const covered = new Set(
    batches.flatMap((b) => b.changed_lines.map((l) => `${l.path}:${l.line}`)),
  );
  assert.equal(covered.size, 1440);
  for (const s of sources) {
    const parts = batches
      .flatMap((b) => b.sources)
      .filter((x) => x.path === s.path);
    assert.equal(parts.map((p) => p.content).join("\n"), s.content);
    const patch = batches
      .filter((b) => b.sources[0]?.path === s.path)
      .map((b) => b.diff.split("\n").slice(2).join("\n"))
      .filter(Boolean)
      .join("\n");
    assert.equal(
      patch,
      "@@ -0,0 +1,120 @@\n" +
        s.content
          .split("\n")
          .map((l) => "+" + l)
          .join("\n"),
    );
  }
  const keys: string[] = [],
    groups = new Set<string>();
  const c: any = cfg(JSON.stringify({ findings: [], omissions: [] }));
  c.maxCostUsd = 1;
  c.reserveBudget = async (r: any) => {
    keys.push(r.key);
    groups.add(r.reviewKey);
    return true;
  };
  const original = c.fetch;
  c.fetch = async (_url: string, init: any) => {
    assert.ok(Buffer.byteLength(init.body) <= 24000);
    return original();
  };
  const result = await reviewWithCerebras(large, c);
  assert.equal(result.status, "complete");
  assert.equal(keys.length, batches.length);
  assert.equal(new Set(keys).size, batches.length);
  assert.equal(groups.size, 1);
});

test("batch budget refusal cannot report complete coverage", async () => {
  const large = {
    ...snap,
    sources: [
      {
        ...snap.sources[0],
        content: Array.from({ length: 300 }, () => "return x;").join("\n"),
        start_line: 1,
        end_line: 300,
      },
    ],
    diff: "x".repeat(13000),
  } as ReviewSnapshot;
  const c: any = cfg(JSON.stringify({ findings: [], omissions: [] }));
  let count = 0;
  c.reserveBudget = async () => ++count === 1;
  const result = await reviewWithCerebras(large, c);
  assert.equal(result.status, "incomplete");
  assert.ok(result.omissions.length > 0);
});

test("PNG evidence is sent as an image and validated usage settles the reservation", async () => {
  const image = {
    ...snap.sources[0],
    path: "preview.png",
    media_type: "image/png" as const,
    content: "iVBORw0KGgo=",
    start_line: 1,
    end_line: 1,
  };
  let settled = false;
  const r = await reviewWithCerebras(
    {
      ...snap,
      sources: [image],
      diff: "",
      changed_lines: [{ path: image.path, line: 1 }],
    },
    {
      ...cfg(JSON.stringify({ findings: [], omissions: [] })),
      provider: "openai",
      maxCostUsd: 0.05,
      settleBudget: async (_key, kind, cost) => {
        assert.equal(kind, "review");
        assert.equal(cost, 0.000005);
        settled = true;
      },
      fetch: async (_url, options) => {
        const body = JSON.parse(String(options?.body));
        assert.equal(body.messages[1].content[1].type, "image_url");
        assert.match(
          body.messages[1].content[1].image_url.url,
          /^data:image\/png;base64,/,
        );
        assert.ok(!body.messages[1].content[0].text.includes(image.content));
        return cfg(JSON.stringify({ findings: [], omissions: [] })).fetch();
      },
    },
  );
  assert.equal(r.status, "complete");
  assert.equal(r.coverage?.completed_batches, 1);
  assert.ok(settled);
});

test("oversized Unicode source lines are fully reviewed without exceeding request bytes", async () => {
  const content = 'const saved = "' + '🔐\\"'.repeat(8000) + '";';
  const source = { ...snap.sources[0], content, start_line: 1, end_line: 1 };
  const snapshot = {
    ...snap,
    sources: [source],
    diff: "\n--- a.ts\n@@ -0,0 +1 @@\n+" + content,
    changed_lines: [{ path: "a.ts", line: 1 }],
  };
  const batches = reviewBatches(snapshot);
  const sourceParts = batches.map((b) => b.sources[0].content);
  // Extra patch batches reuse the final source excerpt; count unique sequence up to full source length.
  let reconstructed = "";
  for (const part of sourceParts) {
    if (reconstructed.length < content.length) reconstructed += part;
  }
  assert.equal(reconstructed, content);
  let calls = 0;
  const result = await reviewWithCerebras(snapshot, {
    ...cfg(JSON.stringify({ findings: [], omissions: [] })),
    maxCostUsd: 0.05,
    fetch: async (_url, options) => {
      assert.ok(Buffer.byteLength(String(options?.body)) <= 24_000);
      calls++;
      return cfg(JSON.stringify({ findings: [], omissions: [] })).fetch();
    },
  });
  assert.equal(result.status, "complete");
  assert.equal(result.coverage?.completed_batches, batches.length);
  assert.equal(calls, batches.length);
});

test("budget-limited review resumes only its completed prefix and preserves totals", async () => {
  const source = {
    ...snap.sources[0],
    content: "x\n".repeat(250),
    start_line: 1,
    end_line: 251,
  };
  const snapshot = { ...snap, sources: [source], diff: "x".repeat(13000) };
  let reservations = 0;
  const first = await reviewWithCerebras(snapshot, {
    ...cfg(JSON.stringify({ findings: [], omissions: [] })),
    maxCostUsd: 0.05,
    reserveBudget: async () => ++reservations <= 2,
  });
  assert.equal(first.status, "incomplete");
  assert.equal(first.coverage?.completed_batches, 2);
  let calls = 0;
  const resumed = await reviewWithCerebras(snapshot, {
    ...cfg(JSON.stringify({ findings: [], omissions: [] })),
    maxCostUsd: 0.05,
    resumeFrom: first,
    fetch: async () => {
      calls++;
      return cfg(JSON.stringify({ findings: [], omissions: [] })).fetch();
    },
  });
  assert.equal(resumed.status, "complete");
  assert.equal(calls, first.coverage!.batches - 2);
  assert.equal(resumed.coverage!.completed_batches, first.coverage!.batches);
  assert.equal(resumed.input_tokens, first.coverage!.batches * 3);
  assert.deepEqual(resumed.omissions, []);
  let fullCalls = 0;
  await reviewWithCerebras(snapshot, {
    ...cfg(JSON.stringify({ findings: [], omissions: [] })),
    maxCostUsd: 0.05,
    resumeFrom: {
      ...first,
      omissions: [...first.omissions, "Unreadable content"],
    },
    fetch: async () => {
      fullCalls++;
      return cfg(JSON.stringify({ findings: [], omissions: [] })).fetch();
    },
  });
  assert.equal(fullCalls, first.coverage!.batches);
});
