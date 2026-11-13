import { test } from "node:test";
import assert from "node:assert/strict";
import { Pool } from "pg";
import { randomUUID, createHmac } from "node:crypto";
import { Store } from "./store.js";
import { startServer } from "./server.js";
import { processNextWebhook, enqueueWebhook } from "./webhook-inbox.js";
import { hash, type ReviewSnapshot } from "../../packages/contracts/index.js";
import type { EngineAdapters } from "./orchestrator.js";
test(
  "signed webhook is durably acknowledged before network work, deduplicates, and survives a stale intake worker",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const env = { ...process.env };
    Object.assign(process.env, {
      GITHUB_WEBHOOK_SECRET: "inbox-test-secret",
      ALLOWED_REPOSITORY_ID: "123",
      CONFIGURATION_HASH: "approved-config",
      ENGINE_READ_TOKEN: "test-read",
    });
    delete process.env.GITHUB_TOKEN;
    const admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL }),
      schema = "formal_pr_test_" + randomUUID().replaceAll("-", "");
    await admin.query("CREATE SCHEMA " + schema);
    const store = new Store(process.env.TEST_DATABASE_URL, {
      options: "-c search_path=" + schema,
    });
    await store.migrate();
    const server = startServer(store);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url =
      "http://127.0.0.1:" +
      (server.address() as { port: number }).port +
      "/webhooks/github";
    try {
      const body = JSON.stringify({
          action: "synchronize",
          repository: { id: 123 },
          pull_request: { number: 1 },
        }),
        signature =
          "sha256=" +
          createHmac("sha256", "inbox-test-secret").update(body).digest("hex");
      const send = () =>
        fetch(url, {
          method: "POST",
          body,
          headers: {
            "x-hub-signature-256": signature,
            "x-github-event": "pull_request",
            "x-github-delivery": "real-guid",
          },
        });
      const received = await send();
      assert.equal(received.status, 202);
      assert.equal((await received.json()).duplicate, false);
      assert.equal(
        (await store.pool.query("SELECT state FROM webhook_inbox")).rows[0]
          .state,
        "queued",
      );
      assert.equal(
        Number(
          (await store.pool.query("SELECT count(*) FROM reviews")).rows[0]
            .count,
        ),
        0,
      );
      assert.equal(
        Number(
          (await store.pool.query("SELECT count(*) FROM deliveries")).rows[0]
            .count,
        ),
        0,
      );
      assert.equal((await (await send()).json()).duplicate, true);
      assert.equal(
        Number(
          (await store.pool.query("SELECT count(*) FROM webhook_inbox")).rows[0]
            .count,
        ),
        1,
      );
      const content =
        "export function remaining(balance: bigint, amount: bigint): bigint { return balance - amount; }";
      const src = {
        path: "demo/remaining.ts",
        sha: "b".repeat(40),
        hash: hash(content),
        content,
        start_line: 1,
        end_line: 1,
        evidence_id: "source",
      };
      const snapshot: ReviewSnapshot = {
        schema_version: "1",
        identity: {
          repository_id: 123,
          head_repository_id: 123,
          pr_number: 1,
          base_sha: "a".repeat(40),
          head_sha: src.sha,
          merge_base_sha: "a".repeat(40),
        },
        title: "webhook fixture",
        state: "open",
        repository: "fixture/repo",
        head_repository: "fixture/repo",
        sources: [src],
        baseline_sources: [{ ...src, sha: "a".repeat(40) }],
        diff: "",
        context: {
          included: [],
          omissions: [],
          coverage: "complete_within_scope",
        },
        changed_lines: [],
      };
      let stale = true,
        fetches = 0;
      const forbidden = async (): Promise<never> => {
        throw Error("intake must not call a model or solver");
      };
      const adapters: EngineAdapters = {
        configurationHash: "approved-config",
        fetchSnapshot: async () => {
          fetches++;
          if (stale)
            await store.pool.query(
              `UPDATE webhook_inbox SET fence=fence+1,state='queued',lease_until=NULL WHERE delivery_id='real-guid'`,
            );
          return snapshot;
        },
        verify: forbidden,
        review: forbidden,
        explain: forbidden,
        contractFor: forbidden,
      };
      await processNextWebhook(store, adapters);
      assert.equal(
        Number(
          (await store.pool.query("SELECT count(*) FROM reviews")).rows[0]
            .count,
        ),
        0,
      );
      assert.equal(
        (await store.pool.query("SELECT state FROM webhook_inbox")).rows[0]
          .state,
        "queued",
      );
      stale = false;
      await processNextWebhook(store, adapters);
      assert.equal(fetches, 2);
      const intent = (
        await store.pool.query("SELECT state,review_id FROM webhook_inbox")
      ).rows[0];
      assert.equal(intent.state, "completed");
      assert.ok(intent.review_id);
      assert.equal(
        Number(
          (await store.pool.query("SELECT count(*) FROM reviews")).rows[0]
            .count,
        ),
        1,
      );
      assert.equal((await (await send()).json()).duplicate, true);
      assert.equal(await processNextWebhook(store, adapters), false);
      assert.equal(fetches, 2);
      await assert.rejects(
        () =>
          enqueueWebhook(store.pool, {
            repository_id: 123,
            delivery_id: "real-guid",
            payload_hash: "changed",
            event: "pull_request",
            action: "synchronize",
            pr_number: 1,
            configuration_hash: "approved-config",
          }),
        /different payload/,
      );
      await enqueueWebhook(store.pool, {
        repository_id: 123,
        delivery_id: "crashed",
        payload_hash: "crash",
        event: "pull_request",
        action: "synchronize",
        pr_number: 1,
        configuration_hash: "approved-config",
      });
      await store.pool.query(
        `UPDATE webhook_inbox SET state='running',attempt_count=3,lease_until=now()-interval '1 second' WHERE delivery_id='crashed'`,
      );
      assert.equal(await processNextWebhook(store, adapters), false);
      assert.equal(
        (
          await store.pool.query(
            `SELECT state FROM webhook_inbox WHERE delivery_id='crashed'`,
          )
        ).rows[0].state,
        "failed",
      );
    } finally {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
      await store.close();
      await admin.query("DROP SCHEMA " + schema + " CASCADE");
      await admin.end();
      for (const k of Object.keys(process.env))
        if (!(k in env)) delete process.env[k];
      Object.assign(process.env, env);
    }
  },
);
