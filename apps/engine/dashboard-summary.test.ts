import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { Store } from "./store.js";

test(
  "dashboard summaries use only the published bundle pointer and repository scope",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const admin = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    const schema = `dashboard_test_${randomUUID().replaceAll("-", "")}`;
    await admin.query(`CREATE SCHEMA ${schema}`);
    const store = new Store(process.env.TEST_DATABASE_URL, {
      options: `-c search_path=${schema}`,
    });
    try {
      await store.migrate();
      await store.pool
        .query(`INSERT INTO reviews(id,repository_id,pr_number,base_sha,head_sha,merge_base_sha,configuration_hash,latest_result_hash) VALUES
      ('visible',1,7,'base','head','merge','cfg','current'),
      ('pending',1,8,'base','queued','merge','cfg',NULL),
      ('private',2,9,'base','private','merge','cfg','current')`);
      const artifact = (status: string) => ({
        snapshot: {
          title: "Boundary correction",
          sources: ["source-must-not-leak-into-list"],
        },
        verification: { status, replay: { status: "confirmed" } },
        ai_review: { status: "complete", findings: [{ trigger: "boundary" }] },
      });
      await store.pool.query(
        `INSERT INTO review_artifacts(review_id,kind,content_hash,content) VALUES
      ('visible','bundle','old',$1),('visible','bundle','current',$2),('private','bundle','current',$2)`,
        [artifact("verified"), artifact("violated")],
      );
      const rows = await store.list(1);
      assert.equal(rows.length, 2);
      const visible = rows.find((r) => r.id === "visible");
      assert.equal(visible.title, "Boundary correction");
      assert.equal(visible.verification_status, "violated");
      assert.equal(visible.replay_status, "confirmed");
      assert.equal(visible.ai_findings_count, 1);
      assert.equal(
        rows.find((r) => r.id === "pending").verification_status,
        null,
      );
      assert.ok(
        !JSON.stringify(rows).includes("source-must-not-leak-into-list"),
      );
    } finally {
      await store.close();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  },
);
