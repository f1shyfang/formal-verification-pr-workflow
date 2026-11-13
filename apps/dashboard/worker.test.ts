import { test } from "node:test";
import assert from "node:assert/strict";
import { dashboardFetch } from "./worker.js";
test("dashboard denies anonymous, unknown viewer, and missing identity on every route", async () => {
  for (const path of ["/", "/api/reviews", "/api/reviews/" + "a".repeat(64)]) {
    assert.equal(
      (await dashboardFetch(new Request("https://dashboard.test" + path), {}))
        .status,
      401,
    );
    assert.equal(
      (
        await dashboardFetch(
          new Request("https://dashboard.test" + path, {
            headers: { "oai-authenticated-user-id": "stranger" },
          }),
          { ALLOWED_VIEWER_IDS: "owner" },
        )
      ).status,
      401,
    );
  }
});
test("authorized page contains no engine token and cannot be cached", async () => {
  const r = await dashboardFetch(
    new Request("https://dashboard.test/", {
      headers: { "oai-authenticated-user-id": "owner" },
    }),
    { ALLOWED_VIEWER_IDS: "owner", ENGINE_READ_TOKEN: "secret-sentinel" },
  );
  assert.equal(r.status, 200);
  assert.match(r.headers.get("cache-control")!, /no-store/);
  assert.ok(!(await r.text()).includes("secret-sentinel"));
});
test("local auth overrides spoofed hosted identity", async () => {
  const r = await dashboardFetch(
    new Request("http://localhost/", {
      headers: { "oai-authenticated-user-id": "owner" },
    }),
    { ALLOWED_VIEWER_IDS: "owner", LOCAL_DASHBOARD_TOKEN: "local-secret" },
  );
  assert.equal(r.status, 401);
});
test("proxy fixes repository scope and keeps scoped credential on server", async () => {
  const original = globalThis.fetch;
  let seen: Request | undefined;
  globalThis.fetch = async (input, init) => {
    seen = new Request(input, init);
    return Response.json({ reviews: [] });
  };
  try {
    const r = await dashboardFetch(
      new Request("https://dashboard.test/api/reviews?repository_id=999", {
        headers: { "oai-authenticated-user-id": "owner" },
      }),
      {
        ALLOWED_VIEWER_IDS: "owner",
        ENGINE_URL: "https://engine.test",
        ENGINE_READ_TOKEN: "server-secret",
        ALLOWED_REPOSITORY_ID: "123",
      },
    );
    assert.equal(r.status, 200);
    assert.equal(new URL(seen!.url).searchParams.get("repository_id"), "123");
    assert.equal(seen!.headers.get("authorization"), "Bearer server-secret");
    assert.equal((await r.text()).includes("server-secret"), false);
  } finally {
    globalThis.fetch = original;
  }
});

test("workflow requests require same origin and use a separate server-side run credential", async () => {
  const original = globalThis.fetch;
  let seen: Request | undefined;
  globalThis.fetch = async (input, init) => {
    seen = new Request(input, init);
    return Response.json({ execution: "queued" }, { status: 202 });
  };
  const env = {
    LOCAL_DASHBOARD_TOKEN: "local",
    ENGINE_READ_TOKEN: "read",
    ENGINE_RUN_TOKEN: "run",
    ENGINE_URL: "http://127.0.0.1:3000",
    ALLOWED_REPOSITORY_ID: "123",
  };
  const url = "https://dashboard.test/api/reviews/" + "a".repeat(64) + "/run";
  try {
    for (const origin of ["https://evil.test", ""]) {
      const r = await dashboardFetch(
        new Request(url, {
          method: "POST",
          headers: {
            authorization: "Basic " + btoa("viewer:local"),
            origin,
            "x-dashboard-action": "run",
          },
        }),
        env,
      );
      assert.equal(r.status, 403);
      assert.equal(seen, undefined);
    }
    assert.equal(
      (await dashboardFetch(new Request(url, { method: "POST" }), env)).status,
      401,
    );
    const r = await dashboardFetch(
      new Request(url, {
        method: "POST",
        headers: {
          authorization: "Basic " + btoa("viewer:local"),
          origin: "https://dashboard.test",
          "x-dashboard-action": "run",
        },
      }),
      env,
    );
    assert.equal(r.status, 202);
    assert.equal(seen!.method, "POST");
    assert.equal(seen!.headers.get("authorization"), "Bearer run");
    assert.equal(
      new URL(seen!.url).pathname,
      "/v1/reviews/" + "a".repeat(64) + "/run",
    );
  } finally {
    globalThis.fetch = original;
  }
});
