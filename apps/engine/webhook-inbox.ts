import type { Pool } from "pg";
import { hash } from "../../packages/contracts/index.js";
import type { Store } from "./store.js";
import type { EngineAdapters } from "./orchestrator.js";
export interface WebhookIntent {
  repository_id: number;
  delivery_id: string;
  payload_hash: string;
  event: string;
  action: string;
  pr_number: number;
  configuration_hash: string;
  fence: number;
}
export async function enqueueWebhook(
  pool: Pool,
  event: Omit<WebhookIntent, "fence">,
) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const accepted = await c.query(
      "SELECT payload_hash FROM deliveries WHERE repository_id=$1 AND delivery_id=$2",
      [event.repository_id, event.delivery_id],
    );
    if (accepted.rowCount) {
      if (accepted.rows[0].payload_hash !== event.payload_hash)
        throw Object.assign(
          new Error("delivery ID reused with a different payload"),
          { status: 409 },
        );
      await c.query("COMMIT");
      return {
        accepted: true,
        duplicate: true,
        delivery_id: event.delivery_id,
      };
    }
    const r = await c.query(
      `INSERT INTO webhook_inbox(repository_id,delivery_id,payload_hash,event,action,pr_number,configuration_hash) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING delivery_id`,
      [
        event.repository_id,
        event.delivery_id,
        event.payload_hash,
        event.event,
        event.action,
        event.pr_number,
        event.configuration_hash,
      ],
    );
    if (!r.rowCount) {
      const previous = await c.query(
        "SELECT payload_hash FROM webhook_inbox WHERE repository_id=$1 AND delivery_id=$2",
        [event.repository_id, event.delivery_id],
      );
      if (previous.rows[0]?.payload_hash !== event.payload_hash)
        throw Object.assign(
          new Error("delivery ID reused with a different payload"),
          { status: 409 },
        );
    }
    await c.query("COMMIT");
    return {
      accepted: true,
      duplicate: !r.rowCount,
      delivery_id: event.delivery_id,
    };
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
export async function processNextWebhook(
  store: Store,
  a: EngineAdapters,
): Promise<boolean> {
  await store.pool.query(
    `UPDATE webhook_inbox SET state='failed',lease_until=NULL,error='intake attempts exhausted',updated_at=now() WHERE state='running' AND lease_until<now() AND attempt_count>=3`,
  );
  const claimed = await store.pool.query(
    `WITH candidate AS (SELECT repository_id,delivery_id FROM webhook_inbox WHERE next_attempt_at<=now() AND attempt_count<3 AND (state='queued' OR (state='running' AND lease_until<now())) ORDER BY received_at FOR UPDATE SKIP LOCKED LIMIT 1) UPDATE webhook_inbox i SET state='running',attempt_count=attempt_count+1,fence=fence+1,lease_until=now()+interval '90 seconds',updated_at=now() FROM candidate c WHERE i.repository_id=c.repository_id AND i.delivery_id=c.delivery_id RETURNING i.*`,
  );
  const intent = claimed.rows[0] as WebhookIntent | undefined;
  if (!intent) return false;
  const heartbeat = setInterval(() => {
    void store.pool
      .query(
        `UPDATE webhook_inbox SET lease_until=now()+interval '90 seconds' WHERE repository_id=$1 AND delivery_id=$2 AND fence=$3 AND state='running'`,
        [intent.repository_id, intent.delivery_id, intent.fence],
      )
      .catch(() => undefined);
  }, 20_000);
  try {
    if (intent.configuration_hash !== a.configurationHash)
      throw Object.assign(
        new Error(
          "webhook configuration changed; reconcile under current approved configuration",
        ),
        { transient: false },
      );
    let reviewId: string | undefined;
    // A crash after saving the review but before finishing the inbox must not lose or duplicate work.
    const previous = await store.delivery(
      Number(intent.repository_id),
      intent.delivery_id,
    );
    if (previous && previous.payload_hash !== intent.payload_hash)
      throw Object.assign(new Error("delivery identity conflict"), {
        transient: false,
      });
    if (!previous) {
      const snapshot = await a.fetchSnapshot(
        Number(intent.repository_id),
        intent.pr_number,
      );
      if (
        snapshot.identity.repository_id !== Number(intent.repository_id) ||
        snapshot.identity.pr_number !== intent.pr_number
      )
        throw Object.assign(new Error("snapshot identity mismatch"), {
          transient: false,
        });
      const id = hash({
        identity: snapshot.identity,
        configurationHash: a.configurationHash,
      });
      const accepted = await store.acceptDelivery(
        {
          repository_id: Number(intent.repository_id),
          delivery_id: intent.delivery_id,
          payload_hash: intent.payload_hash,
          event: intent.event,
          action: intent.action,
          pr_number: intent.pr_number,
        },
        {
          id,
          repository_id: Number(intent.repository_id),
          pr_number: intent.pr_number,
          base_sha: snapshot.identity.base_sha,
          head_sha: snapshot.identity.head_sha,
          merge_base_sha: snapshot.identity.merge_base_sha,
          configuration_hash: a.configurationHash,
        },
        snapshot,
        {
          repository_id: Number(intent.repository_id),
          delivery_id: intent.delivery_id,
          fence: intent.fence,
        },
      );
      reviewId = accepted.reviewId;
    }
    await store.pool.query(
      `UPDATE webhook_inbox SET state='completed',review_id=COALESCE($4,review_id),lease_until=NULL,error=NULL,updated_at=now() WHERE repository_id=$1 AND delivery_id=$2 AND fence=$3 AND state='running'`,
      [
        intent.repository_id,
        intent.delivery_id,
        intent.fence,
        reviewId ?? null,
      ],
    );
  } catch (e) {
    const err = e as { status?: number; transient?: boolean; message?: string };
    const transient =
      err.transient !== false &&
      (!err.status ||
        err.status === 409 ||
        err.status === 429 ||
        err.status >= 500);
    await store.pool.query(
      `UPDATE webhook_inbox SET state=CASE WHEN $4 AND attempt_count<3 THEN 'queued' ELSE 'failed' END,lease_until=NULL,next_attempt_at=now()+interval '5 seconds',error=$5,updated_at=now() WHERE repository_id=$1 AND delivery_id=$2 AND fence=$3 AND state='running'`,
      [
        intent.repository_id,
        intent.delivery_id,
        intent.fence,
        transient,
        (err.message ?? "snapshot intake failed").slice(0, 1000),
      ],
    );
  } finally {
    clearInterval(heartbeat);
  }
  return true;
}
