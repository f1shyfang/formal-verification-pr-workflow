import { test } from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import { randomUUID, createHmac } from "node:crypto";
import { Store } from "../apps/engine/store.js";
import { processNext } from "../apps/engine/orchestrator.js";
import { startServer } from "../apps/engine/server.js";
import { verifyFunction } from "../packages/verifier/index.js";
import {
  hash,
  type ApprovedContract,
  type ReviewSnapshot,
  type SourceArtifact,
} from "../packages/contracts/index.js";
import { readFile } from "node:fs/promises";
const db = process.env.TEST_DATABASE_URL;
test(
  "actual persisted snapshot -> solver -> saved bundle retains evidence through AI failure",
  { skip: !db },
  async () => {
    const admin = new Pool({ connectionString: db }),
      schema = "formal_pr_test_" + randomUUID().replaceAll("-", "");
    await admin.query("CREATE SCHEMA " + schema);
    const store = new Store(db, { options: "-c search_path=" + schema });
    try {
      await store.migrate();
      const contract: ApprovedContract = JSON.parse(
        await readFile("config/demo-contract.json", "utf8"),
      );
      const source = (content: string, sha: string): SourceArtifact => ({
        path: contract.path,
        sha,
        content,
        hash: hash(content),
        start_line: 1,
        end_line: 3,
        evidence_id: hash(content),
      });
      const baseline = source(
        "export function remaining(balance: bigint, amount: bigint): bigint { return balance - amount; }",
        "a".repeat(40),
      );
      const head = source(
        "export function remaining(balance: bigint, amount: bigint): bigint { return amount < balance ? balance - amount : balance; }",
        "b".repeat(40),
      );
      const snapshot: ReviewSnapshot = {
        schema_version: "1",
        identity: {
          repository_id: 1,
          head_repository_id: 2,
          pr_number: 1,
          base_sha: "c".repeat(40),
          head_sha: head.sha,
          merge_base_sha: baseline.sha,
        },
        title: "acceptance fixture",
        state: "open",
        repository: "fixture/base",
        head_repository: "fixture/fork",
        sources: [head],
        baseline_sources: [baseline],
        diff: "+ return buggy;",
        changed_lines: [{ path: contract.path, line: 1 }],
        context: {
          included: [
            {
              evidence_id: head.evidence_id,
              path: head.path,
              start_line: 1,
              end_line: 3,
            },
          ],
          omissions: [],
          coverage: "complete_within_scope",
        },
      };
      const job = {
        id: hash(snapshot),
        repository_id: 1,
        pr_number: 1,
        base_sha: snapshot.identity.base_sha,
        head_sha: head.sha,
        merge_base_sha: baseline.sha,
        configuration_hash: hash(contract),
      };
      await store.acceptDelivery(
        {
          repository_id: 1,
          delivery_id: "event-1",
          payload_hash: "test-hash",
          event: "pull_request",
          action: "opened",
          pr_number: 1,
        },
        job,
        snapshot,
      );
      await processNext(store, {
        configurationHash: job.configuration_hash,
        publish: false,
        fetchSnapshot: async () => {
          throw Error("worker must never refetch moving PR");
        },
        contractFor: async () => contract,
        verify: async (s, c) => verifyFunction(s as SourceArtifact, c),
        review: async () => {
          throw Error("synthetic provider outage");
        },
        explain: async () => {
          throw Error("synthetic explanation outage");
        },
      });
      const d = await store.detail(job.id);
      const b = d!.bundle as any;
      assert.equal(d!.review.execution, "completed");
      assert.equal(b.baseline.status, "verified");
      assert.equal(b.verification.status, "violated");
      assert.equal(b.ai_review.status, "failed");
      assert.equal(b.explanation.status, "failed");
      assert.equal(b.baseline.contract_hash, b.verification.contract_hash);
      assert.equal(b.baseline_sha, baseline.sha);
      assert.equal(b.verification.source_sha, head.sha);
      assert.equal(
        b.regression,
        b.verification.replay.status === "confirmed" ? "regression" : "unknown",
      );
    } finally {
      await store.close();
      await admin.query("DROP SCHEMA " + schema + " CASCADE");
      await admin.end();
    }
  },
);
test("HTTP signature and repository authorization reject before any storage operation", async () => {
  const previous = { ...process.env };
  process.env.GITHUB_WEBHOOK_SECRET = "acceptance-secret";
  process.env.ALLOWED_REPOSITORY_ID = "123";
  process.env.ENGINE_READ_TOKEN = "read-secret";
  let writes = 0;
  const server = startServer({
    acceptDelivery: async () => {
      writes++;
      throw Error("should not be reached");
    },
  } as unknown as Store);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const address = server.address() as { port: number };
  const base = "http://127.0.0.1:" + address.port;
  try {
    const body = JSON.stringify({
        repository: { id: 999 },
        action: "opened",
        pull_request: { number: 1 },
      }),
      sig =
        "sha256=" +
        createHmac("sha256", "acceptance-secret").update(body).digest("hex");
    assert.equal(
      (
        await fetch(base + "/webhooks/github", {
          method: "POST",
          body,
          headers: { "x-hub-signature-256": "sha256=" + "0".repeat(64) },
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await fetch(base + "/webhooks/github", {
          method: "POST",
          body,
          headers: {
            "x-hub-signature-256": sig,
            "x-github-event": "pull_request",
            "x-github-delivery": "acceptance",
          },
        })
      ).status,
      403,
    );
    assert.equal(
      (await fetch(base + "/v1/reviews?repository_id=123")).status,
      401,
    );
    assert.equal(
      (
        await fetch(base + "/v1/reviews?repository_id=999", {
          headers: { authorization: "Bearer read-secret" },
        })
      ).status,
      403,
    );
    assert.equal(writes, 0);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    for (const k of Object.keys(process.env))
      if (!(k in previous)) delete process.env[k];
    Object.assign(process.env, previous);
  }
});

test("duplicate delivery returns durably accepted result without fetching a moving PR", async () => {
  const { acceptPR } = await import("../apps/engine/orchestrator.js");
  const store = {
    delivery: async () => ({ payload_hash: "original" }),
  } as unknown as Store;
  const gh = {
    request: async () => {
      throw Error("duplicate must not fetch moving revision");
    },
  } as any;
  assert.deepEqual(
    await acceptPR(
      store,
      1,
      "same",
      "original",
      "pull_request",
      "synchronize",
      1,
      "cfg",
      gh,
    ),
    { duplicate: true },
  );
  await assert.rejects(
    () =>
      acceptPR(
        store,
        1,
        "same",
        "different",
        "pull_request",
        "synchronize",
        1,
        "cfg",
        gh,
      ),
    /different payload/,
  );
});
