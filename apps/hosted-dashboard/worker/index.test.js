import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "./index.js";
const env = { OWNER_EMAIL: "owner@example.test", DASHBOARD_ORIGIN: "https://backend.test", DASHBOARD_PASSWORD: "private-sentinel" };
const request = (path = "/", init = {}) => new Request("https://private.test" + path, { ...init, headers: { "oai-authenticated-user-email": "owner@example.test", ...init.headers } });
test("all data routes reject absent or different owner identity before contacting backend", async () => {
  for (const path of ["/", "/dashboard", "/api/reviews", "/api/reviews/" + "a".repeat(64)]) {
    for (const email of ["", "other@example.test"]) {
      assert.equal((await worker.fetch(request(path, { headers: { "oai-authenticated-user-email": email } }), env)).status, 401);
    }
  }
});
test("proxy discards client credentials and scope, keeps backend credential server-side, and does not cache", async () => {
  const original = globalThis.fetch;
  let seen;
  globalThis.fetch = async (url, init) => { seen = new Request(url, init); return Response.json({ reviews: [] }); };
  try {
    const result = await worker.fetch(request("/api/reviews?repository_id=other", { headers: { authorization: "Bearer attacker" } }), env);
    assert.equal(result.status, 200);
    assert.equal(seen.url, "https://backend.test/api/reviews");
    assert.equal(seen.headers.get("authorization"), "Basic " + btoa("viewer:private-sentinel"));
    assert.match(result.headers.get("cache-control"), /no-store/);
    assert.ok(!(await result.text()).includes("private-sentinel"));
  } finally { globalThis.fetch = original; }
});
test("root opens actual dashboard; cross-origin workflow requests are rejected", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url) => { calls++; assert.equal(new URL(url).pathname, "/dashboard"); return new Response("dashboard"); };
  try {
    assert.equal(await (await worker.fetch(request(), env)).text(), "dashboard");
    assert.equal((await worker.fetch(request("/api/reviews/" + "a".repeat(64) + "/run", { method: "POST", headers: { origin: "https://attacker.test", "x-dashboard-action": "run" } }), env)).status, 403);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = original; }
});
