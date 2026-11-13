import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { Store } from "./store.js";
import { reserveModelBudget } from "./model-billing.js";

test(
  "automatic reclaim blocks an already reserved request across Store instances",
  {
    skip: !process.env.TEST_DATABASE_URL,
  },
  async () => {
    const admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    const schema = `billing_test_${randomUUID().replaceAll("-", "")}`;
    await admin.query(`CREATE SCHEMA ${schema}`);
    const options = { options: `-c search_path=${schema}` };
    const first = new Store(process.env.TEST_DATABASE_URL, options);
    const recovered = new Store(process.env.TEST_DATABASE_URL, options);
    const previousCap = process.env.SESSION_BUDGET_USD;
    process.env.SESSION_BUDGET_USD = "0.5";
    try {
      await first.migrate();
      await first.acceptDelivery(
        {
          repository_id: 1,
          delivery_id: "real",
          payload_hash: "x",
          event: "pull_request",
          action: "synchronize",
          pr_number: 1,
        },
        {
          id: "logical-review",
          repository_id: 1,
          pr_number: 1,
          base_sha: "base",
          head_sha: "head",
          merge_base_sha: "base",
          configuration_hash: "cfg",
        },
      );
      const claim = await first.claim();
      assert.ok(claim);
      const reservation = (
        fence: number,
        kind: "review" | "explanation" = "review",
      ) => ({
        key: `request:logical-review:${fence}:${kind}:0`,
        reviewKey: "group",
        maximumUsd: 0.001,
        maxTotalUsd: 0.05,
        kind,
      });
      assert.equal(
        await reserveModelBudget(first, "logical-review:1", reservation(1)),
        true,
      );
      await first.pool.query(
        "UPDATE reviews SET lease_until=now()-interval '1 second'",
      );
      const next = await recovered.claim();
      assert.equal(Number(next?.fence), 2);
      await assert.rejects(
        reserveModelBudget(recovered, "logical-review:2", reservation(2)),
        /response is unavailable.*resend blocked/,
      );
    assert.equal(
      (await first.pool.query("SELECT state FROM budget_reservations"))
        .rows[0].state,
      "uncertain",
    );
      await assert.rejects(
        reserveModelBudget(first, "logical-review:1", reservation(1)),
        /Stale model worker/,
      );
      assert.equal(
        await reserveModelBudget(
          recovered,
          "logical-review:2",
          reservation(2, "explanation"),
        ),
        true,
      );
      assert.equal(
        (await first.pool.query("SELECT count(*) FROM budget_reservations"))
          .rows[0].count,
        "2",
      );
      // An explicit user retry has its own billing identity; automatic recovery does not.
      await first.pool.query("UPDATE reviews SET execution='failed'");
      await recovered.retry("logical-review");
      const manual = await recovered.claim();
      assert.equal(Number(manual?.fence), 3);
      assert.equal(
        await reserveModelBudget(recovered, "logical-review:3", reservation(3)),
        true,
      );
      assert.equal(
        (await first.pool.query("SELECT count(*) FROM budget_reservations"))
          .rows[0].count,
        "3",
      );
      await assert.rejects(
        reserveModelBudget(recovered, "logical-review:3", {
          ...reservation(3),
          key: "unrelated:review:0",
        }),
        /does not match/,
      );
    } finally {
      if (previousCap === undefined) delete process.env.SESSION_BUDGET_USD;
      else process.env.SESSION_BUDGET_USD = previousCap;
      await first.close();
      await recovered.close();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  },
);
