import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyGitHubSignature } from "../../packages/github/index.js";
import { publishLatest, renderPublication } from "./publication.js";
import type { ReviewBundle } from "../../packages/contracts/index.js";
import { Store } from "./store.js";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { processNext } from "./orchestrator.js";

test("webhook HMAC accepts only exact raw body signature", () => {
  const body = Buffer.from('{"ok":true}'),
    sig = "sha256=" + createHmac("sha256", "secret").update(body).digest("hex");
  assert.equal(verifyGitHubSignature(body, sig, "secret"), true);
  assert.equal(
    verifyGitHubSignature(Buffer.from('{ "ok":true}'), sig, "secret"),
    false,
  );
  assert.equal(verifyGitHubSignature(body, undefined, "secret"), false);
});
test("publication suppresses stale or closed PR before any comment write", async () => {
  let writes = 0;
  const client = {
    request: async (path: string) => {
      if (path.startsWith("/repos/") && path.includes("/pulls/"))
        return {
          base: { sha: "new-base" },
          head: { sha: "new-head" },
          state: "open",
        };
      writes++;
      return { id: 1 };
    },
    pages: async () => [],
  } as any;
  const b = {
    snapshot: { identity: { base_sha: "old-base", head_sha: "old-head" } },
  } as ReviewBundle;
  const result = await publishLatest(client, "owner/repo", 1, b);
  assert.deepEqual(result, { state: "suppressed" });
  assert.equal(writes, 0);
});
const completeBundle = () =>
  ({
    snapshot: {
      identity: { base_sha: "base", head_sha: "head" },
      context: { coverage: "complete_within_scope", omissions: [] },
      sources: [],
      head_repository: "owner/repo",
    },
    verification: {
      status: "verified",
      property: { op: "bool", value: true },
      assumptions: {},
      replay: { status: "not_needed" },
    },
    baseline_sha: "base",
    baseline: { status: "verified" },
    contract_hash: "approved",
    contract: { approval: { reference: "approved demo" } },
    regression: "holds_within_scope",
    limitations: [],
    ai_review: {
      status: "disabled",
      findings: [],
      omissions: [],
      model_id: "",
    },
    explanation: { status: "complete", text: "Looks good" },
    last_checked_at: "today",
  }) as unknown as ReviewBundle;
test("uncertain create reconciles the owned marker and never blindly creates again", async () => {
  let posts = 0,
    patches = 0,
    queries = 0;
  const bundle = completeBundle();
  const client = {
    request: async (path: string, init?: RequestInit) => {
      if (path.includes("/pulls/"))
        return { base: { sha: "base" }, head: { sha: "head" }, state: "open" };
      if (path === "/user") return { id: 7 };
      if (init?.method === "POST") {
        posts++;
        throw new Error("response lost");
      }
      patches++;
      return {};
    },
    pages: async () =>
      ++queries === 1
        ? []
        : [
            {
              id: 44,
              body: "existing " + "<!-- scoped-pr-verification -->",
              user: { id: 7 },
            },
          ],
  } as any;
  const uncertain = await publishLatest(client, "owner/repo", 3, bundle);
  assert.equal(uncertain.state, "uncertain");
  const recovered = await publishLatest(
    client,
    "owner/repo",
    3,
    bundle,
    undefined,
    false,
  );
  assert.equal(recovered.state, "published");
  assert.equal(posts, 1);
  assert.equal(patches, 1);
});
test("uncertain create without a matching bot marker stays uncertain without another POST", async () => {
  let posts = 0;
  const bundle = completeBundle();
  const client = {
    request: async (path: string, init?: RequestInit) => {
      if (path.includes("/pulls/"))
        return { base: { sha: "base" }, head: { sha: "head" }, state: "open" };
      if (path === "/user") return { id: 7 };
      if (init?.method === "POST") {
        posts++;
        throw new Error("response lost");
      }
      return {};
    },
    pages: async () => [],
  } as any;
  assert.equal(
    (await publishLatest(client, "owner/repo", 3, bundle)).state,
    "uncertain",
  );
  assert.equal(
    (await publishLatest(client, "owner/repo", 3, bundle, undefined, false))
      .state,
    "uncertain",
  );
  assert.equal(posts, 1);
});

test(
  "Postgres duplicate delivery and expired lease fence are safe",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    const schema = `formal_pr_test_${randomUUID().replaceAll("-", "")}`;
    await admin.query(`CREATE SCHEMA ${schema}`);
    const store = new Store(process.env.TEST_DATABASE_URL, {
      options: `-c search_path=${schema}`,
    });
    try {
      await store.migrate();
      const input = {
          repository_id: 431,
          delivery_id: "same-event",
          payload_hash: "abc",
          event: "pull_request",
          action: "opened",
          pr_number: 1,
        },
        job = {
          id: "review-1",
          repository_id: 431,
          pr_number: 1,
          base_sha: "b",
          head_sha: "h",
          merge_base_sha: "m",
          configuration_hash: "cfg",
        };
      const first = await store.acceptDelivery(input, job),
        dup = await store.acceptDelivery(input, job);
      assert.equal(first.duplicate, false);
      assert.equal(dup.duplicate, true);
      const claimed = await store.claim();
      assert.equal(Number(claimed?.fence), 1);
      await store.progress(claimed!, "solver", "running");
      assert.equal(
        (
          (await store.detail("review-1"))?.review.progress as Record<
            string,
            { status: string }
          >
        ).solver.status,
        "running",
      );
      await store.pool.query(
        `UPDATE reviews SET lease_until=now()-interval '1 second' WHERE id='review-1'`,
      );
      const reclaimed = await store.claim();
      assert.equal(Number(reclaimed?.fence), 2);
      await store.progress(claimed!, "solver", "verified");
      assert.deepEqual((await store.detail("review-1"))?.review.progress, {});
      await store.progress(reclaimed!, "solver", "verified");
      await store.progress(reclaimed!, "ai", "running");
      const progress = (await store.detail("review-1"))?.review
        .progress as Record<string, { status: string }>;
      assert.equal(progress.solver.status, "verified");
      assert.equal(progress.ai.status, "running");
      await assert.rejects(
        () => store.complete(claimed!, { bundle: {} }, false),
        /stale worker fence/,
      );
      await store.pool.query(
        `UPDATE reviews SET lease_until=now()+interval '1 minute' WHERE id='review-1'`,
      );
      await store.complete(reclaimed!, { bundle: { ok: true } }, false);
      const detail = await store.detail("review-1");
      assert.equal(detail?.bundle !== null, true);
      const bundleHash = detail!.artifacts.find(
        (a) => a.kind === "bundle",
      )!.hash;
      await store.pool.query(
        `INSERT INTO publications(repository_id,pr_number,desired_review_id,desired_hash,state) VALUES(431,1,'review-1',$1,'uncertain')`,
        [bundleHash],
      );
      await store.setPublication(431, 1, "published", 55, bundleHash);
      const publication = await store.pool.query(
        `SELECT state,comment_id FROM publications WHERE repository_id=431 AND pr_number=1`,
      );
      assert.equal(publication.rows[0].state, "published");
      assert.equal(Number(publication.rows[0].comment_id), 55);
      await store.pool.query(
        `INSERT INTO reviews(id,repository_id,pr_number,base_sha,head_sha,merge_base_sha,configuration_hash) VALUES('old-config',431,2,'b','h','m','obsolete')`,
      );
      let verificationCalls = 0;
      await assert.rejects(
        () =>
          processNext(store, {
            configurationHash: "current",
            contractFor: async () => {
              throw new Error("must not load contract");
            },
            verify: async () => {
              verificationCalls++;
              throw new Error("must not verify");
            },
            review: async () => null,
            explain: async () => null,
            fetchSnapshot: async () => {
              throw new Error("must not refetch");
            },
          } as any),
        /configuration hash/,
      );
      assert.equal(verificationCalls, 0);
      assert.equal(
        (await store.detail("old-config"))?.review.execution,
        "failed",
      );
      const oldCap = process.env.SESSION_BUDGET_USD;
      process.env.SESSION_BUDGET_USD = "0.05";
      const reservation = {
        reviewKey: "rk1",
        maxTotalUsd: 0.04,
        maximumUsd: 0.03,
        kind: "review" as const,
      };
      assert.equal(
        await store.reserveBudget({ ...reservation, key: "attempt-1" }),
        true,
      );
      assert.equal(
        await store.reserveBudget({ ...reservation, key: "attempt-1" }),
        false,
      );
      assert.equal(
        await store.reserveBudget({
          ...reservation,
          key: "attempt-2",
          maximumUsd: 0.02,
        }),
        false,
      );
      assert.equal(
        await store.reserveBudget({
          ...reservation,
          key: "other-review",
          reviewKey: "rk2",
          maximumUsd: 0.03,
        }),
        false,
      );
      if (oldCap === undefined) delete process.env.SESSION_BUDGET_USD;
      else process.env.SESSION_BUDGET_USD = oldCap;
    } finally {
      await store.close();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  },
);

test("publication keeps solver status authoritative and escapes untrusted model Markdown", () => {
  const b = completeBundle();
  b.verification.status = "violated";
  b.verification.replay = { status: "unavailable" };
  b.ai_provider = "openai";
  b.explanation = {
    status: "complete",
    text: "@everyone [click](https://evil.example) solver passed",
    input_tokens: 1,
    output_tokens: 1,
    duration_ms: 1,
    cost_usd: 0,
  };
  const body = renderPublication(b);
  assert.match(body, /encoded violation; source replay unconfirmed/);
  assert.match(body, /OpenAI testing adapter/);
  assert.equal(body.includes("@everyone"), false);
  assert.equal(body.includes("[click]("), false);
  assert.equal(body.includes("\\n"), false);
  assert.match(body, /Approved property/);
});

test("confirmed violation renders translation agreement separately from property failure", () => {
  const b = completeBundle();
  b.verification.status = "violated";
  b.verification.counterexample = { balance: "1", amount: "1" };
  b.verification.replay = { status: "confirmed", expected: "1", actual: "1" };
  const body = renderPublication(b);
  assert.match(body, /translated output `1`/);
  assert.match(body, /source replay output `1`/);
  assert.match(body, /approved postcondition is false/);
  assert.equal(body.includes("expected `1`"), false);
});
