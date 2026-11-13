import { test } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./server.js";
import type { Store } from "./store.js";

test("workflow endpoint scopes authorization and refuses stale revisions while coalescing active runs", async () => {
  const saved = { ...process.env };
  process.env.ENGINE_RUN_TOKEN = "run";
  process.env.ENGINE_READ_TOKEN = "read";
  process.env.ALLOWED_REPOSITORY_ID = "123";
  let retries = 0;
  const review = {
    repository_id: "123",
    head_sha: "h",
    latest_known_head_sha: "h",
    freshness: "current_as_of_check",
    execution: "completed",
  };
  const server = startServer({
    detail: async () => ({ review }),
    retry: async () => {
      retries++;
      review.execution = "queued";
    },
  } as unknown as Store);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const url = `http://127.0.0.1:${address.port}/v1/reviews/${"a".repeat(64)}/run`;
  const run = (token = "run") =>
    fetch(url, {
      method: "POST",
      headers: { authorization: "Bearer " + token },
    });
  try {
    assert.equal((await run("read")).status, 401);
    review.repository_id = "999";
    assert.equal((await run()).status, 404);
    review.repository_id = "123";
    review.freshness = "superseded";
    assert.equal((await run()).status, 409);
    review.freshness = "current_as_of_check";
    assert.equal((await run()).status, 202);
    assert.equal((await run()).status, 202);
    assert.equal(retries, 1);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((e) => (e ? reject(e) : resolve())),
    );
    for (const key of Object.keys(process.env))
      if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});
