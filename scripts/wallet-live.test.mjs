import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import {
  atomicJSON,
  readActive,
  runDirectory,
  validateEvidence,
} from "./wallet-live-lib.mjs";
test("active pointer changes preserve earlier run state", () => {
  const root = mkdtempSync(resolve(tmpdir(), "wallet-live-"));
  try {
    assert.equal(readActive(root), null);
    for (const id of ["first", "second"]) {
      atomicJSON(resolve(runDirectory(root, id), "state.json"), {
        id,
        phase: "bug_pushed",
      });
      atomicJSON(resolve(root, "artifacts/wallet-live/active.json"), { id });
    }
    assert.equal(readActive(root).id, "second");
    assert.equal(
      JSON.parse(
        readFileSync(resolve(runDirectory(root, "first"), "state.json")),
      ).id,
      "first",
    );
    assert.throws(() => runDirectory(root, "../escape"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("only exact-head, same-contract, confirmed results advance the live demo", () => {
  const saved = JSON.parse(
    readFileSync(new URL("../docs/wallet/evidence/bug.json", import.meta.url)),
  );
  const state = {
    bug_sha: saved.bundle.snapshot.identity.head_sha,
    pr_number: saved.bundle.snapshot.identity.pr_number,
    contract_hash: saved.bundle.contract_hash,
    pr_url: saved.pr_url,
  };
  const detail = {
    bundle: saved.bundle,
    review: { id: saved.review_id, publication: "published" },
  };
  assert.equal(
    validateEvidence(detail, state, "bug").bundle.verification.status,
    "violated",
  );
  for (const patch of [
    { bug_sha: "0".repeat(40) },
    { contract_hash: "changed" },
    { pr_number: 999 },
  ])
    assert.throws(() =>
      validateEvidence(detail, { ...state, ...patch }, "bug"),
    );
  const bad = structuredClone(detail);
  bad.bundle.verification.replay.status = "unavailable";
  assert.throws(() => validateEvidence(bad, state, "bug"));
  const unpublished = structuredClone(detail);
  unpublished.review.publication = "uncertain";
  assert.throws(() => validateEvidence(unpublished, state, "bug"));
});

test("progress never confuses a running review or solver candidate with a confirmed bug", async () => {
  const { workflowProgress: p } = await import("../apps/wallet/progress.mjs");
  const run = {
    phase: "bug_pushed",
    pr_url: "https://example.test/pr",
    observed: { bug: { execution: "running" } },
  };
  assert.equal(p(run).steps[1].state, "active");
  assert.equal(p(run).steps[2].state, "waiting");
  run.observed.bug.result_status = "violated";
  assert.equal(p(run).steps[2].state, "active");
  run.observed.bug.confirmed = true;
  assert.equal(p(run).steps[2].state, "done");
  assert.equal(p(run).steps[3].state, "waiting");
  run.phase = "bug_confirmed";
  assert.equal(p(run).steps[3].state, "ready");
  run.phase = "fix_pushed";
  run.observed.fix = { execution: "running" };
  assert.equal(p(run).steps[4].state, "active");
  assert.equal(p(run).steps[5].state, "waiting");
  run.observed.fix.verified = true;
  assert.equal(p(run).steps[4].state, "done");
  assert.equal(p(run).steps[5].state, "active");
  run.phase = "passed";
  assert.ok(p(run).steps.every((s) => s.state === "done"));
});

test("failed or inconclusive engine stages remain attention states, never passes", async () => {
  const { workflowProgress: p } = await import("../apps/wallet/progress.mjs");
  const progress = p({
    phase: "fix_pushed",
    pr_url: "https://example.test/pr",
    observed: {
      fix: {
        execution: "running",
        progress: { solver: { status: "inconclusive" } },
      },
    },
  });
  assert.equal(progress.steps[4].state, "attention");
  assert.equal(progress.steps[5].state, "waiting");
  assert.ok(p(null).steps.every((step) => step.state === "waiting"));
});
