import { Store } from "../apps/engine/store.js";
// Recover unused estimates only when one immutable result accounts for every
// reservation in a first execution, with no retries or uncertain requests.
const store = new Store();
try {
  await store.migrate();
  const c = await store.pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(hashtext('cerebras-budget'))");
    const reviews = await c.query(
      `SELECT r.id,r.latest_result_hash,a.content FROM reviews r JOIN review_artifacts a ON a.review_id=r.id AND a.kind='bundle' AND a.content_hash=r.latest_result_hash WHERE r.execution='completed' AND r.manual_retry_count=0 AND (SELECT count(*) FROM review_artifacts b WHERE b.review_id=r.id AND b.kind='bundle')=1`,
    );
    for (const review of reviews.rows) {
      for (const kind of ["review", "explanation"] as const) {
        const result =
          review.content[kind === "review" ? "ai_review" : "explanation"];
        const count =
          kind === "review"
            ? result?.coverage?.completed_batches
            : result?.status === "complete"
              ? 1
              : 0;
        const cost = result?.cost_usd;
        if (!count || !Number.isFinite(cost) || cost < 0) continue;
        const reservations = (
          await c.query(
            "SELECT * FROM budget_reservations WHERE key LIKE $1 AND kind=$2 FOR UPDATE",
            [`%:${review.id}:manual-0:${kind}:%`, kind],
          )
        ).rows;
        if (
          reservations.length !== count ||
          reservations.some(
            (r) =>
              !r.key.endsWith(`:${kind}:0`) ||
              r.state !== "reserved" ||
              r.actual_usd !== null,
          )
        )
          continue;
        const maximum = reservations.reduce(
          (n, r) => n + Number(r.maximum_usd),
          0,
        );
        if (cost > maximum) continue;
        const keys = reservations.map((r) => r.key);
        // Proportional allocation is accounting only; the immutable receipt is
        // the authoritative aggregate provider usage, not per-request usage.
        await c.query(
          "UPDATE budget_reservations SET actual_usd=$1::numeric * maximum_usd / (SELECT sum(maximum_usd) FROM budget_reservations WHERE key=ANY($2)),state='settled_from_aggregate' WHERE key=ANY($2)",
          [cost, keys],
        );
        await store.artifact(c, review.id, "budget_settlement", {
          result_hash: review.latest_result_hash,
          kind,
          actual_usd: cost,
          reservation_keys: keys,
          allocation: "proportional; aggregate usage receipt",
        });
        console.log(
          JSON.stringify({
            review: review.id,
            kind,
            requests: count,
            reserved: maximum,
            actual: cost,
          }),
        );
      }
    }
    await c.query("COMMIT");
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  } finally {
    c.release();
  }
} finally {
  await store.close();
}
