import type { Store } from "./store.js";

type Reservation = Parameters<Store["reserveBudget"]>[0];

// Worker fences change after crashes. Billing identity changes only for an
// explicit operator retry, never for automatic lease recovery.
export async function reserveModelBudget(
  store: Pick<Store, "pool" | "reserveBudget">,
  executionId: string,
  reservation: Reservation,
) {
  const split = executionId.lastIndexOf(":"),
    id = executionId.slice(0, split),
    fence = executionId.slice(split + 1);
  if (split < 1 || !/^\d+$/.test(fence))
    throw new Error("Invalid model execution identity");
  const current = await store.pool.query(
    `SELECT manual_retry_count FROM reviews WHERE id=$1 AND fence=$2
     AND execution='running' AND lease_until>now()`,
    [id, fence],
  );
  if (!current.rowCount) throw new Error("Stale model worker fence");
  const suffix = new RegExp(`:${reservation.kind}:(\\d+)$`),
    attempt = reservation.key.match(suffix)?.[1],
    executionSuffix = `:${executionId}:${reservation.kind}:${attempt}`;
  if (attempt === undefined || !reservation.key.endsWith(executionSuffix))
    throw new Error("Model reservation does not match execution identity");
  const key =
    reservation.key.slice(0, -executionSuffix.length) +
    `:${id}:manual-${current.rows[0].manual_retry_count}:${reservation.kind}:${attempt}`;
  const accepted = await store.reserveBudget({ ...reservation, key });
  if (!accepted) {
    const prior = await store.pool.query(
      "SELECT 1 FROM budget_reservations WHERE key=$1 AND kind=$2",
      [key, reservation.kind],
    );
    if (prior.rowCount) {
      await store.pool.query(
        "UPDATE budget_reservations SET state='uncertain' WHERE key=$1 AND kind=$2",
        [key, reservation.kind],
      );
      throw new Error(
        "Prior AI request may have been charged; its response is unavailable. Automatic resend blocked to prevent duplicate charges.",
      );
    }
  }
  return accepted;
}

export async function settleModelBudget(
  store: Pick<Store, "pool" | "settleBudget">,
  executionId: string,
  key: string,
  kind: "review" | "explanation",
  actualUsd: number,
) {
  const split = executionId.lastIndexOf(":"),
    id = executionId.slice(0, split),
    fence = executionId.slice(split + 1);
  const current = await store.pool.query(
    "SELECT manual_retry_count FROM reviews WHERE id=$1 AND fence=$2 AND execution='running' AND lease_until>now()",
    [id, fence],
  );
  if (!current.rowCount) throw Error("Stale model settlement fence");
  const attempt = key.match(/:(review|explanation):(\d+)$/)?.[2];
  const suffix = `:${executionId}:${kind}:${attempt}`;
  if (attempt === undefined || !key.endsWith(suffix))
    throw Error("Model settlement identity mismatch");
  await store.settleBudget(
    key.slice(0, -suffix.length) +
      `:${id}:manual-${current.rows[0].manual_retry_count}:${kind}:${attempt}`,
    kind,
    actualUsd,
  );
}
