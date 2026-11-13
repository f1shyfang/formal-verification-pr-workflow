import { test } from "node:test";
import assert from "node:assert/strict";
import {
  boundedJSON,
  hash,
  parseApprovedContract,
  reviewKey,
  sourceSchema,
  type ApprovedContract,
} from "./index.js";
const contract: ApprovedContract = {
  schema_version: "1",
  path: "remaining.ts",
  function: "remaining",
  parameters: [{ name: "balance", sort: "bigint", min: "0", max: "1000000" }],
  return_sort: "bigint",
  requires: { op: "bool", value: true },
  ensures: {
    op: "eq",
    args: [
      { op: "var", name: "result" },
      { op: "var", name: "balance" },
    ],
  },
  approval: {
    approved_by: "fixture",
    approved_at: "2026-11-13T00:00:00.000Z",
    reference: "local fixture only",
  },
};
test("canonical hashes bind every obligation and approval independently of object key ordering", () => {
  assert.equal(hash({ a: 1, b: 2 }), hash({ b: 2, a: 1 }));
  assert.notEqual(
    hash(contract),
    hash({ ...contract, ensures: { op: "bool", value: true } }),
  );
  assert.notEqual(
    hash(contract),
    hash({
      ...contract,
      parameters: [{ ...contract.parameters[0]!, max: "1" }],
    }),
  );
  assert.notEqual(
    hash(contract),
    hash({
      ...contract,
      approval: { ...contract.approval, reference: "unapproved edit" },
    }),
  );
});
test("review key binds base and configuration as well as head", () => {
  const i = {
    repository_id: 1,
    head_repository_id: 2,
    pr_number: 3,
    base_sha: "a".repeat(40),
    head_sha: "b".repeat(40),
    merge_base_sha: "c".repeat(40),
  };
  assert.notEqual(
    reviewKey(i, "config"),
    reviewKey({ ...i, base_sha: "d".repeat(40) }, "config"),
  );
  assert.notEqual(reviewKey(i, "config"), reviewKey(i, "new-contract"));
});
test("approval loader rejects missing bounds, reserved params, cycles and path escapes", () => {
  assert.deepEqual(parseApprovedContract(contract), contract);
  assert.throws(() =>
    parseApprovedContract({ ...contract, path: "../unsafe.ts" }),
  );
  assert.throws(() =>
    parseApprovedContract({
      ...contract,
      parameters: [{ name: "result", sort: "bigint", min: "0", max: "1" }],
    }),
  );
  assert.throws(() =>
    parseApprovedContract({
      ...contract,
      parameters: [{ name: "balance", sort: "bigint" }],
    }),
  );
  const cycle: any = {};
  cycle.x = cycle;
  assert.equal(boundedJSON(cycle), false);
});
test("source artifacts are bound to exact hash and line range", () => {
  const content = "function f() {}";
  assert.equal(
    sourceSchema.safeParse({
      path: "f.ts",
      sha: "a".repeat(40),
      content,
      hash: hash(content),
      start_line: 1,
      end_line: 1,
      evidence_id: "source",
    }).success,
    true,
  );
  assert.equal(
    sourceSchema.safeParse({
      path: "f.ts",
      sha: "a".repeat(40),
      content,
      hash: hash("different"),
      start_line: 1,
      end_line: 1,
      evidence_id: "source",
    }).success,
    false,
  );
});

test("regression attribution requires the identical approved contract and semantics", async () => {
  const { classify } = await import("./index.js");
  const base = {
    status: "verified",
    contract_hash: "approved",
    translator_version: "v1",
    solver_version: "z3",
    replay: { status: "not_needed" },
  } as any;
  const head = { ...base, status: "violated", replay: { status: "confirmed" } };
  assert.equal(classify(base, head), "regression");
  assert.equal(
    classify({ ...base, contract_hash: "weakened" }, head),
    "unknown",
  );
  assert.equal(
    classify({ ...base, translator_version: "v0" }, head),
    "unknown",
  );
  assert.equal(
    classify({ ...base, solver_version: "different" }, head),
    "unknown",
  );
});
