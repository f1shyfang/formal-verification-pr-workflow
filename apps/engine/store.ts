import { Pool, type PoolClient, type PoolConfig } from "pg";
import { hash } from "../../packages/contracts/index.js";
export type Job = {
  id: string;
  repository_id: number;
  pr_number: number;
  base_sha: string;
  head_sha: string;
  merge_base_sha: string;
  configuration_hash: string;
  fence: number;
};
export class Store {
  readonly pool: Pool;
  constructor(
    connectionString = process.env.DATABASE_URL,
    options: Omit<PoolConfig, "connectionString"> = {},
  ) {
    if (!connectionString) throw new Error("DATABASE_URL is required");
    this.pool = new Pool({ connectionString, ...options });
  }
  async migrate() {
    const fs = await import("node:fs/promises");
    const directory = new URL("../../db/", import.meta.url);
    for (const file of (await fs.readdir(directory))
      .filter((x) => /^\d+.*\.sql$/.test(x))
      .sort())
      await this.pool.query(
        await fs.readFile(new URL(file, directory), "utf8"),
      );
  }

  async delivery(repositoryId: number, deliveryId: string) {
    return (
      (
        await this.pool.query(
          "SELECT payload_hash FROM deliveries WHERE repository_id=$1 AND delivery_id=$2",
          [repositoryId, deliveryId],
        )
      ).rows[0] ?? null
    );
  }
  async acceptDelivery(
    d: {
      repository_id: number;
      delivery_id: string;
      payload_hash: string;
      event: string;
      action: string;
      pr_number?: number;
    },
    review?: Omit<Job, "fence">,
    artifact?: unknown,
    intake?: { repository_id: number; delivery_id: string; fence: number },
  ) {
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN");
      if (intake) {
        const active = await c.query(
          `SELECT delivery_id FROM webhook_inbox WHERE repository_id=$1 AND delivery_id=$2 AND fence=$3 AND state='running' AND lease_until>now() FOR UPDATE`,
          [intake.repository_id, intake.delivery_id, intake.fence],
        );
        if (!active.rowCount) throw new Error("stale webhook intake fence");
      }
      const ins = await c.query(
        `INSERT INTO deliveries(repository_id,delivery_id,payload_hash,event,action,pr_number) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(repository_id,delivery_id) DO NOTHING RETURNING id`,
        [
          d.repository_id,
          d.delivery_id,
          d.payload_hash,
          d.event,
          d.action,
          d.pr_number ?? null,
        ],
      );
      if (!ins.rowCount) {
        const previous = await c.query(
          "SELECT payload_hash FROM deliveries WHERE repository_id=$1 AND delivery_id=$2",
          [d.repository_id, d.delivery_id],
        );
        if (previous.rows[0]?.payload_hash !== d.payload_hash)
          throw Object.assign(
            new Error("delivery ID reused with a different payload"),
            { status: 409 },
          );
        await c.query("COMMIT");
        return { duplicate: true };
      }
      let reviewId: string | undefined;
      if (review) {
        const r = await c.query(
          `INSERT INTO reviews(id,repository_id,pr_number,base_sha,head_sha,merge_base_sha,configuration_hash) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(repository_id,pr_number,base_sha,head_sha,configuration_hash) DO UPDATE SET updated_at=reviews.updated_at RETURNING id`,
          [
            review.id,
            review.repository_id,
            review.pr_number,
            review.base_sha,
            review.head_sha,
            review.merge_base_sha,
            review.configuration_hash,
          ],
        );
        reviewId = r.rows[0].id;
        await c.query(
          `UPDATE reviews SET freshness='superseded',publication=CASE WHEN publication IN ('pending','uncertain') THEN 'suppressed' ELSE publication END,updated_at=now() WHERE repository_id=$1 AND pr_number=$2 AND (base_sha<>$3 OR head_sha<>$4)`,
          [
            review.repository_id,
            review.pr_number,
            review.base_sha,
            review.head_sha,
          ],
        );
        await c.query(
          `UPDATE publications SET state='suppressed' WHERE repository_id=$1 AND pr_number=$2 AND desired_review_id IN (SELECT id FROM reviews WHERE freshness='superseded')`,
          [review.repository_id, review.pr_number],
        );
        if (artifact && reviewId)
          await this.artifact(c, reviewId, "snapshot", artifact);
      }
      await c.query("COMMIT");
      return { duplicate: false, reviewId };
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  }
  async claim(): Promise<Job | null> {
    await this.pool.query(
      `UPDATE reviews SET execution='failed',lease_until=NULL,updated_at=now() WHERE execution='running' AND lease_until<now() AND attempt_count>=retry_limit`,
    );
    const r = await this.pool.query(
      `WITH candidate AS (SELECT id FROM reviews WHERE next_attempt_at<=now() AND (execution='queued' OR (execution='running' AND lease_until<now())) AND attempt_count<retry_limit ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) UPDATE reviews SET execution='running',progress='{}'::jsonb,attempt_count=attempt_count+1,fence=fence+1,lease_until=now()+interval '90 seconds',updated_at=now() WHERE id=(SELECT id FROM candidate) RETURNING *`,
    );
    return r.rows[0] ?? null;
  }
  async progress(
    job: Job,
    stage: "solver" | "ai" | "explanation",
    status: string,
    counts?: { completed: number; total: number },
  ) {
    await this.pool.query(
      `UPDATE reviews SET progress=progress || jsonb_build_object($3::text,jsonb_build_object('status',$4::text,'updated_at',now()) || $5::jsonb),updated_at=now() WHERE id=$1 AND fence=$2 AND execution='running' AND lease_until>now()`,
      [job.id, job.fence, stage, status, JSON.stringify(counts ?? {})],
    );
  }
  async renew(job: Job) {
    return (
      (
        await this.pool.query(
          `UPDATE reviews SET lease_until=now()+interval '90 seconds' WHERE id=$1 AND fence=$2 AND execution='running'`,
          [job.id, job.fence],
        )
      ).rowCount === 1
    );
  }
  async artifact(c: PoolClient, id: string, kind: string, content: unknown) {
    const h = hash(content);
    await c.query(
      `INSERT INTO review_artifacts(review_id,kind,content_hash,content) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
      [id, kind, h, JSON.stringify(content)],
    );
    return h;
  }
  async complete(
    job: Job,
    artifacts: Record<string, unknown>,
    publish: boolean,
  ) {
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN");
      const lock = await c.query(
        `SELECT id FROM reviews WHERE id=$1 AND fence=$2 AND execution='running' AND lease_until>now() FOR UPDATE`,
        [job.id, job.fence],
      );
      if (!lock.rowCount) throw new Error("stale worker fence");
      let resultHash = "";
      for (const [kind, value] of Object.entries(artifacts)) {
        const h = await this.artifact(c, job.id, kind, value);
        if (kind === "bundle") resultHash = h;
      }
      if (!resultHash) throw new Error("bundle artifact required");
      await c.query(
        `UPDATE reviews SET execution='completed',lease_until=NULL,latest_result_hash=$3,publication=$4,updated_at=now() WHERE id=$1 AND fence=$2`,
        [job.id, job.fence, resultHash, publish ? "pending" : "not_requested"],
      );
      if (publish) {
        const pub = await c.query(
          `INSERT INTO publications(repository_id,pr_number,desired_review_id,desired_hash,state) VALUES($1,$2,$3,$4,'pending') ON CONFLICT(repository_id,pr_number) DO UPDATE SET desired_review_id=EXCLUDED.desired_review_id,desired_hash=EXCLUDED.desired_hash,state='pending',retry_at=now(),updated_at=now() WHERE (SELECT created_at FROM reviews WHERE id=publications.desired_review_id)<=(SELECT created_at FROM reviews WHERE id=EXCLUDED.desired_review_id) RETURNING desired_review_id`,
          [job.repository_id, job.pr_number, job.id, resultHash],
        );
        if (!pub.rowCount)
          await c.query(
            `UPDATE reviews SET publication='suppressed' WHERE id=$1`,
            [job.id],
          );
      }
      await c.query("COMMIT");
      return resultHash;
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  }
  async fail(job: Job, error: unknown, transient = true) {
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN");
      const owned = await c.query(
        `SELECT id FROM reviews WHERE id=$1 AND fence=$2 AND execution='running' FOR UPDATE`,
        [job.id, job.fence],
      );
      if (!owned.rowCount) {
        await c.query("ROLLBACK");
        return;
      }
      await this.artifact(c, job.id, "worker_failure", {
        at: new Date().toISOString(),
        transient,
        reason:
          error instanceof Error ? error.message : String(error).slice(0, 1000),
      });
      await c.query(
        `UPDATE reviews SET execution=CASE WHEN $3 AND attempt_count<retry_limit THEN 'queued' ELSE 'failed' END,next_attempt_at=now()+CASE WHEN $3 THEN (attempt_count*interval '5 seconds') ELSE interval '0' END,lease_until=NULL,updated_at=now() WHERE id=$1 AND fence=$2`,
        [job.id, job.fence, transient],
      );
      await c.query("COMMIT");
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  }
  async retry(id: string) {
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN");
      const r = await c.query(
        `UPDATE reviews SET execution='queued',progress='{}'::jsonb,retry_limit=retry_limit+3,manual_retry_count=manual_retry_count+1,next_attempt_at=now(),lease_until=NULL,updated_at=now() WHERE id=$1 AND execution IN ('failed','completed') RETURNING id,manual_retry_count`,
        [id],
      );
      if (!r.rowCount) throw new Error("review not found or not retryable");
      await this.artifact(c, id, "operator_retry", {
        at: new Date().toISOString(),
        manual_retry_count: r.rows[0].manual_retry_count,
        attempt_count_preserved: true,
      });
      await c.query("COMMIT");
      return r.rows[0];
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  }
  async reserveBudget(r: {
    key: string;
    reviewKey: string;
    maxTotalUsd: number;
    maximumUsd: number;
    kind: "review" | "explanation";
  }) {
    const sessionLimit = Number(process.env.SESSION_BUDGET_USD ?? 3);
    if (
      !Number.isFinite(sessionLimit) ||
      sessionLimit <= 0 ||
      !Number.isFinite(r.maximumUsd) ||
      r.maximumUsd <= 0 ||
      !Number.isFinite(r.maxTotalUsd) ||
      r.maxTotalUsd <= 0
    )
      return false;
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN");
      await c.query(
        `SELECT pg_advisory_xact_lock(hashtext('cerebras-budget'))`,
      );
      const existing = await c.query(
        `SELECT 1 FROM budget_reservations WHERE key=$1 AND kind=$2`,
        [r.key, r.kind],
      );
      if (existing.rowCount) {
        await c.query("COMMIT");
        return false;
      }
      const amounts = await c.query(
        `SELECT COALESCE(sum(COALESCE(actual_usd,maximum_usd)),0) session_total,COALESCE(sum(COALESCE(actual_usd,maximum_usd)) FILTER(WHERE review_key=$1),0) review_total FROM budget_reservations`,
        [r.reviewKey],
      );
      const session = Number(amounts.rows[0].session_total),
        review = Number(amounts.rows[0].review_total),
        sessionCap = sessionLimit;
      if (
        session + r.maximumUsd > sessionCap ||
        review + r.maximumUsd > r.maxTotalUsd
      ) {
        await c.query("ROLLBACK");
        return false;
      }
      await c.query(
        `INSERT INTO budget_reservations(key,kind,maximum_usd,review_key) VALUES($1,$2,$3,$4)`,
        [r.key, r.kind, r.maximumUsd, r.reviewKey],
      );
      await c.query("COMMIT");
      return true;
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  }
  async settleBudget(
    key: string,
    kind: "review" | "explanation",
    actualUsd: number,
  ) {
    if (!Number.isFinite(actualUsd) || actualUsd < 0)
      throw Error("Invalid actual model cost");
    const result = await this.pool.query(
      `UPDATE budget_reservations SET actual_usd=$3,state='settled' WHERE key=$1 AND kind=$2 AND actual_usd IS NULL AND maximum_usd >= $3 RETURNING key`,
      [key, kind, actualUsd],
    );
    if (!result.rowCount)
      throw Error(
        "Model cost settlement missing, duplicated, or exceeds reservation",
      );
  }
  async duePublications() {
    return (
      await this.pool.query(
        `SELECT p.*,a.content bundle FROM publications p JOIN review_artifacts a ON a.review_id=p.desired_review_id AND a.content_hash=p.desired_hash AND a.kind='bundle' WHERE p.state IN ('pending','uncertain') AND p.retry_at<=now() ORDER BY p.updated_at LIMIT 20`,
      )
    ).rows;
  }
  async artifactContent(reviewId: string, kind: string) {
    return (
      (
        await this.pool.query(
          `SELECT content FROM review_artifacts WHERE review_id=$1 AND kind=$2 ORDER BY created_at DESC LIMIT 1`,
          [reviewId, kind],
        )
      ).rows[0]?.content ?? null
    );
  }
  async setPublication(
    repo: number,
    pr: number,
    state: string,
    commentId?: number,
    desiredHash?: string,
  ) {
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN");
      const r = await c.query(
        `UPDATE publications SET state=$3,comment_id=COALESCE($4,comment_id),retry_at=CASE WHEN $3 IN ('pending','uncertain') THEN now()+interval '30 seconds' ELSE retry_at END,updated_at=now() WHERE repository_id=$1 AND pr_number=$2 AND ($5::text IS NULL OR desired_hash=$5) RETURNING desired_review_id`,
        [repo, pr, state, commentId ?? null, desiredHash ?? null],
      );
      if (r.rowCount)
        await c.query(
          `UPDATE reviews SET publication=$1,last_checked_at=CASE WHEN $1 IN ('published','suppressed') THEN now() ELSE last_checked_at END,freshness=CASE WHEN $1='suppressed' THEN 'superseded' ELSE freshness END WHERE id=$2`,
          [state, r.rows[0].desired_review_id],
        );
      await c.query("COMMIT");
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  }

  async list(repositoryId: number) {
    return (
      await this.pool.query(
        `SELECT r.id,r.pr_number,r.base_sha,r.head_sha,r.execution,r.freshness,
          r.publication,r.last_checked_at,r.created_at,
          first_value(r.head_sha) OVER(PARTITION BY r.repository_id,r.pr_number ORDER BY r.created_at DESC,r.id) latest_known_head_sha,
          a.content #>> '{snapshot,title}' AS title,
          a.content #>> '{verification,status}' AS verification_status,
          a.content #>> '{verification,replay,status}' AS replay_status,
          a.content #>> '{ai_review,status}' AS ai_status,
          jsonb_array_length(a.content #> '{ai_review,findings}') AS ai_findings_count
        FROM reviews r LEFT JOIN review_artifacts a ON a.review_id=r.id
          AND a.kind='bundle' AND a.content_hash=r.latest_result_hash
        WHERE r.repository_id=$1 ORDER BY r.created_at DESC,r.id`,
        [repositoryId],
      )
    ).rows;
  }
  async detail(id: string) {
    const r = await this.pool.query(
      `SELECT r.*,(SELECT head_sha FROM reviews latest WHERE latest.repository_id=r.repository_id AND latest.pr_number=r.pr_number ORDER BY created_at DESC LIMIT 1) latest_known_head_sha,a.kind,a.content_hash,a.content FROM reviews r LEFT JOIN review_artifacts a ON a.review_id=r.id WHERE r.id=$1`,
      [id],
    );
    if (!r.rowCount) return null;
    const artifacts = r.rows
      .filter((x) => x.kind)
      .map((x) => ({ kind: x.kind, hash: x.content_hash, content: x.content }));
    const review = Object.fromEntries(
      Object.entries(r.rows[0]).filter(
        ([k]) => !["kind", "content_hash", "content"].includes(k),
      ),
    );
    const latest = artifacts.find(
      (a) => a.kind === "bundle" && a.hash === review.latest_result_hash,
    );
    return { review, bundle: latest?.content ?? null, artifacts };
  }
  async close() {
    await this.pool.end();
  }
}
