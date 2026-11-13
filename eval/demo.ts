import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { verifyFunction } from "../packages/verifier/index.js";
import {
  hash,
  classify,
  type ApprovedContract,
  type SourceArtifact,
  type ReviewSnapshot,
} from "../packages/contracts/index.js";
import {
  remainingContract,
  balanceBase,
  balanceBroken,
  balanceFixed,
  secondBug,
  clean,
  unsupported,
  inconsistentContract,
  timeoutCase,
} from "../fixtures/remaining.js";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const mkSource = (name: string, content: string): SourceArtifact => ({
  path: name,
  sha: sha(`synthetic:${name}:${content}`).slice(0, 40),
  content,
  hash: sha(content),
  start_line: 1,
  end_line: content.split("\n").length,
  evidence_id: `fixture:${name}`,
});
const contract = (
  name: string,
  fn: string,
  ensures: ApprovedContract["ensures"],
  requires: ApprovedContract["requires"] = { op: "bool", value: true },
): ApprovedContract => ({
  schema_version: "1",
  path: name,
  function: fn,
  parameters:
    fn === "capped"
      ? [
          { name: "total", sort: "bigint", min: "0", max: "1000000" },
          { name: "used", sort: "bigint", min: "0", max: "1000000" },
        ]
      : [
          {
            name: fn === "remaining" ? "balance" : "value",
            sort: "bigint",
            min: "0",
            max: "1000000",
          },
          ...(fn === "remaining"
            ? [
                {
                  name: "amount",
                  sort: "bigint" as const,
                  min: "0",
                  max: "1000000",
                },
              ]
            : []),
        ],
  return_sort: "bigint",
  requires,
  ensures,
  approval: {
    reference: "local-demo-contract-v1",
    approved_by: "demo fixture author",
    approved_at: "2026-11-13T00:00:00.000Z",
  },
});
const subtraction = {
  op: "sub",
  args: [
    { op: "var", name: "balance" },
    { op: "var", name: "amount" },
  ],
} as const;
const remaining = remainingContract as unknown as ApprovedContract;
const second = contract("second.ts", "capped", {
  op: "eq",
  args: [
    { op: "var", name: "result" },
    {
      op: "sub",
      args: [
        { op: "var", name: "total" },
        { op: "var", name: "used" },
      ],
    },
  ],
});
const cleanC: ApprovedContract = {
  schema_version: "1",
  path: "clean.ts",
  function: "canWithdraw",
  parameters: [
    { name: "balance", sort: "bigint", min: "0", max: "1000000" },
    { name: "amount", sort: "bigint", min: "0", max: "1000000" },
  ],
  return_sort: "boolean",
  requires: { op: "bool", value: true },
  ensures: {
    op: "eq",
    args: [
      { op: "var", name: "result" },
      {
        op: "le",
        args: [
          { op: "var", name: "amount" },
          { op: "var", name: "balance" },
        ],
      },
    ],
  },
  approval: {
    reference: "local-demo-contract-v1",
    approved_by: "demo fixture author",
    approved_at: "2026-11-13T00:00:00.000Z",
  },
};
const timeoutC = contract("timeout.ts", "slow", {
  op: "eq",
  args: [
    { op: "var", name: "result" },
    {
      op: "add",
      args: [
        { op: "var", name: "value" },
        { op: "int", value: "1" },
      ],
    },
  ],
});
const rows: {
  fixture: string;
  label: string;
  source_hash: string;
  contract_hash: string;
  static_result: string;
  contextual_result: string;
  solver_status: string;
  replay_status: string;
  solver_ms: number;
  context_ms: string;
  input_tokens: string;
  output_tokens: string;
  cost_usd: string;
  provenance: string;
}[] = [];
await mkdir("artifacts", { recursive: true });
const outcomes = new Map<
  string,
  {
    source: SourceArtifact;
    contract: ApprovedContract;
    result: Awaited<ReturnType<typeof verifyFunction>>;
    label: string;
  }
>();
async function run(
  fixture: string,
  label: string,
  name: string,
  content: string,
  c: ApprovedContract,
  timeoutMs?: number,
) {
  const source = mkSource(name, content);
  const result = await verifyFunction(
    source,
    c,
    timeoutMs === undefined ? {} : { solverTimeoutMs: timeoutMs },
  );
  rows.push({
    fixture,
    label,
    source_hash: source.hash,
    contract_hash: hash(c),
    static_result: "not_run",
    contextual_result: "not_run",
    solver_status: result.status,
    solver_ms: result.duration_ms,
    replay_status: result.replay.status,
    context_ms: "",
    input_tokens: "",
    output_tokens: "",
    cost_usd: "",
    provenance:
      "local fixture; no human PR, static-review baseline, or Cerebras quality result",
  });
  outcomes.set(fixture, { source, contract: c, result, label });
  if (result.status === "error") console.error(fixture, result.reason);
  await writeFile(
    `artifacts/${fixture}.verification.json`,
    JSON.stringify(
      {
        provenance: "local fixture only",
        source,
        contract: c,
        contract_hash: hash(c),
        verification: result,
      },
      null,
      2,
    ) + "\n",
  );
  return result;
}
const base = await run(
  "remaining-base",
  "correct",
  "remaining.ts",
  balanceBase,
  remaining,
);
const broken = await run(
  "remaining-broken",
  "buggy",
  "remaining.ts",
  balanceBroken,
  remaining,
);
const fixed = await run(
  "remaining-fixed",
  "fixed",
  "remaining.ts",
  balanceFixed,
  remaining,
);
// Record observed verifier statuses verbatim, including infrastructure/runtime failures.
await run("second-conditional-bug", "buggy", "second.ts", secondBug, second);
await run("clean-function", "clean", "clean.ts", clean, cleanC);
await run(
  "unsupported-loop",
  "unsupported",
  "unsupported.ts",
  unsupported,
  contract("unsupported.ts", "remaining", { op: "bool", value: true }),
);
await run(
  "inconsistent-assumptions",
  "invalid_contract",
  "remaining.ts",
  balanceBase,
  inconsistentContract as unknown as ApprovedContract,
);
const timeout = await run(
  "solver-timeout",
  "timeout_case",
  "timeout.ts",
  timeoutCase,
  timeoutC,
  1,
);
if (timeout.status !== "inconclusive")
  throw Error(`timeout fixture expected inconclusive, got ${timeout.status}`);
await mkdir("artifacts/demo", { recursive: true });
const b = outcomes.get("remaining-base")!,
  head = outcomes.get("remaining-broken")!,
  fix = outcomes.get("remaining-fixed")!;
function snapshot(o: typeof b, revision: string): ReviewSnapshot {
  const rev = sha(`synthetic revision ${revision}`).slice(0, 40);
  return {
    schema_version: "1",
    identity: {
      repository_id: 0,
      head_repository_id: 0,
      pr_number: 1,
      base_sha: sha("synthetic base").slice(0, 40),
      head_sha: rev,
      merge_base_sha: sha("synthetic merge base").slice(0, 40),
    },
    title: `Fixture ${o.label}`,
    state: "open",
    repository: "local/fixture-only",
    head_repository: "local/fixture-only",
    sources: [o.source],
    baseline_sources: [b.source],
    diff: o.source.content,
    context: {
      included: [
        {
          evidence_id: o.source.evidence_id,
          path: o.source.path,
          start_line: o.source.start_line,
          end_line: o.source.end_line,
        },
      ],
      omissions: [],
      coverage: "complete_within_scope",
    },
    changed_lines: o.source.content
      .split("\n")
      .map((_, i) => ({ path: o.source.path, line: i + 1 })),
  };
}
for (const [name, o] of [
  ["base", b],
  ["broken", head],
  ["fixed", fix],
] as const) {
  const snap = snapshot(o, name),
    id = sha(`${name}:${o.source.hash}`),
    regression = classify(b.result, o.result);
  const bundle = {
    schema_version: "1",
    id,
    snapshot: snap,
    contract: o.contract,
    contract_hash: hash(o.contract),
    baseline_sha: "LOCAL_FIXTURE_ONLY",
    baseline: b.result,
    verification: o.result,
    ai_review: {
      status: "disabled",
      findings: [],
      omissions: ["AI review not run; local fixture mode"],
      model_id: "",
      prompt_hash: "",
      input_tokens: null,
      output_tokens: null,
      duration_ms: 0,
      cost_usd: null,
      reason: "Fixture mode; no Cerebras call",
    },
    explanation: {
      status: "disabled",
      text: "",
      reason: "Fixture mode; no Cerebras call",
      input_tokens: null,
      output_tokens: null,
      duration_ms: 0,
      cost_usd: null,
    },
    regression,
    execution: "completed",
    freshness: "current_as_of_check",
    last_checked_at: new Date().toISOString(),
    publication: "not_requested",
    created_at: new Date().toISOString(),
    limitations: [
      "Synthetic identities and local fixture source only",
      "Solver outcomes reflect the current verifier runtime; source replay is unavailable",
    ],
  };
  await writeFile(
    `artifacts/demo/${name}.json`,
    JSON.stringify(bundle, null, 2) + "\n",
  );
}
const esc = (x: string) => `"${x.replaceAll('"', '""')}"`;
const headers = Object.keys(rows[0]!);
await writeFile(
  "artifacts/evaluation.csv",
  [
    headers.join(","),
    ...rows.map((r) =>
      headers.map((k) => esc(String(r[k as keyof typeof r]))).join(","),
    ),
  ].join("\n") + "\n",
);
await writeFile(
  "artifacts/evaluation.json",
  JSON.stringify(
    {
      provenance: "local fixture only",
      generated_at: new Date().toISOString(),
      baseline_and_contextual_ai: "not run; no fabricated comparison",
      results: rows.map((r) => ({
        fixture: r.fixture,
        label: r.label,
        source_hash: r.source_hash,
        contract_hash: r.contract_hash,
        solver_status: r.solver_status,
        replay_status: r.replay_status,
        solver_ms: r.solver_ms,
      })),
    },
    null,
    2,
  ) + "\n",
);
console.log(
  `Wrote artifacts/evaluation.csv with ${rows.length} local fixture outcomes; AI baselines are explicitly unrun.`,
);
