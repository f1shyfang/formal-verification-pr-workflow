import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createWebhookGateway } from "./webhook-gateway.js";
test("public gateway forwards only the webhook POST, preserving signed bytes and excluding credentials", async () => {
  const seen: Request[] = [];
  const gateway = createWebhookGateway(
    "http://127.0.0.1:3000",
    async (input, init) => {
      seen.push(new Request(input, init));
      return Response.json({ accepted: true }, { status: 202 });
    },
  );
  await new Promise<void>((r) => gateway.listen(0, "127.0.0.1", r));
  const base =
    "http://127.0.0.1:" + (gateway.address() as { port: number }).port;
  try {
    for (const path of [
      "/",
      "/healthz",
      "/v1/reviews?repository_id=1",
      "/webhooks/github?redirect=/v1/reviews",
    ])
      assert.equal(
        (
          await fetch(base + path, {
            headers: { authorization: "Bearer private-read-token" },
          })
        ).status,
        404,
      );
    assert.equal((await fetch(base + "/webhooks/github")).status, 405);
    assert.equal(seen.length, 0);
    const body = Buffer.from('{"title":"é boundary","repository":{"id":1}}'),
      signature =
        "sha256=" + createHmac("sha256", "secret").update(body).digest("hex");
    const response = await fetch(base + "/webhooks/github", {
      method: "POST",
      body,
      headers: {
        authorization: "Bearer private-read-token",
        "x-hub-signature-256": signature,
        "x-github-event": "pull_request",
        "x-github-delivery": "delivery-1",
      },
    });
    assert.equal(response.status, 202);
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.url, "http://127.0.0.1:3000/webhooks/github");
    assert.equal(seen[0]!.headers.get("authorization"), null);
    assert.equal(seen[0]!.headers.get("x-hub-signature-256"), signature);
    assert.deepEqual(Buffer.from(await seen[0]!.arrayBuffer()), body);
    assert.equal(
      (
        await fetch(base + "/webhooks/github", {
          method: "POST",
          body: "x".repeat(1_000_001),
        })
      ).status,
      413,
    );
    assert.equal(seen.length, 1);
  } finally {
    gateway.closeAllConnections();
    await new Promise<void>((r) => gateway.close(() => r()));
  }
});
test("gateway refuses external engine origins", () =>
  assert.throws(
    () => createWebhookGateway("https://external.test"),
    /loopback/,
  ));
