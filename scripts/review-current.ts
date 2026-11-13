import { execFileSync } from "node:child_process";
import { Store, type Job } from "../apps/engine/store.js";
import { loadAdapters, processNext } from "../apps/engine/orchestrator.js";
import { hash } from "../packages/contracts/index.js";
import { reviewBatches } from "../packages/reviewer/index.js";

process.loadEnvFile(".env.local");
process.env.ALLOWED_REPOSITORY_ID ??= "1456470319";
process.env.ALLOWED_REPOSITORY ??= "f1shyfang/formal-verification-pr-workflow";
process.env.APPROVED_CONTRACT_PATH ??= "config/demo-contract.json";
process.env.SESSION_BUDGET_USD = "0.50";
process.env.PER_RUN_BUDGET_USD = "0.10";
process.env.PUBLISH_ADVISORY = "false";
process.env.GITHUB_TOKEN ??= execFileSync("gh", ["auth", "token"], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "pipe"],
}).trim();
const pr = Number(process.argv[2]);
if (!Number.isSafeInteger(pr) || pr < 1)
  throw Error("Usage: review-current.ts <PR number> [--run]");
const store = new Store();
try {
  await store.migrate();
  const loaded = await loadAdapters(store);
  const snapshot = await loaded.adapters.fetchSnapshot(loaded.repo, pr);
  const id = hash({
    identity: snapshot.identity,
    configurationHash: loaded.cfgHash,
  });
  console.log(
    JSON.stringify({
      id,
      head: snapshot.identity.head_sha,
      files: snapshot.sources.length,
      batches: reviewBatches(snapshot).length,
      omissions: snapshot.context.omissions,
    }),
  );
  if (process.argv.includes("--run")) {
    const c = await store.pool.connect();
    let job: Job;
    try {
      await c.query("BEGIN");
      const r = await c.query(
        `INSERT INTO reviews(id,repository_id,pr_number,base_sha,head_sha,merge_base_sha,configuration_hash,execution,freshness,attempt_count,fence,lease_until) VALUES($1,$2,$3,$4,$5,$6,$7,'running','current_as_of_check',1,1,now()+interval '90 seconds') ON CONFLICT(repository_id,pr_number,base_sha,head_sha,configuration_hash) DO UPDATE SET execution='running',publication='not_requested',progress='{}',attempt_count=reviews.attempt_count+1,fence=reviews.fence+1,manual_retry_count=reviews.manual_retry_count+1,lease_until=now()+interval '90 seconds' WHERE reviews.execution IN ('completed','failed') RETURNING *`,
        [
          id,
          loaded.repo,
          pr,
          snapshot.identity.base_sha,
          snapshot.identity.head_sha,
          snapshot.identity.merge_base_sha,
          loaded.cfgHash,
        ],
      );
      if (!r.rowCount) throw Error("Review is already active");
      job = r.rows[0];
      await c.query(
        "UPDATE reviews SET freshness='superseded' WHERE repository_id=$1 AND pr_number=$2 AND id<>$3",
        [loaded.repo, pr, id],
      );
      await store.artifact(c, id, "snapshot", snapshot);
      await c.query("COMMIT");
    } catch (error) {
      await c.query("ROLLBACK");
      throw error;
    } finally {
      c.release();
    }
    store.claim = async () => job;
    await processNext(store, { ...loaded.adapters, publish: false });
    const result = await store.detail(id);
    console.log(
      JSON.stringify(
        {
          review: result?.review,
          solver: result?.bundle?.verification?.status,
          ai: result?.bundle?.ai_review,
        },
        null,
        2,
      ),
    );
    if (
      result?.review.execution !== "completed" ||
      result?.bundle?.ai_review?.status !== "complete"
    )
      process.exitCode = 1;
  }
} finally {
  await store.close();
}
