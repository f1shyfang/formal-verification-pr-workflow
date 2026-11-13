import { dashboardHTML } from "./page.js";
export interface DashboardEnv {
  ENGINE_URL?: string;
  ENGINE_READ_TOKEN?: string;
  ALLOWED_REPOSITORY_ID?: string;
  ALLOWED_VIEWER_IDS?: string;
  LOCAL_DASHBOARD_TOKEN?: string;
}
const headers = {
  "cache-control": "no-store, private",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'self'",
};
const response = (
  body: string,
  status = 200,
  contentType = "application/json",
) =>
  new Response(body, {
    status,
    headers: { ...headers, "content-type": contentType },
  });
async function equal(a: string, b: string) {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  let d = 0;
  const aa = new Uint8Array(x),
    bb = new Uint8Array(y);
  for (let i = 0; i < aa.length; i++) d |= aa[i] ^ bb[i];
  return d === 0;
}
export async function dashboardFetch(
  request: Request,
  env: DashboardEnv,
): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== "GET")
    return response('{"error":"Method not allowed"}', 405);
  // Hosted identity is trusted only behind Sites dispatch. The local adapter strips incoming identity headers.
  let authorized = false;
  if (env.LOCAL_DASHBOARD_TOKEN) {
    const value = request.headers.get("authorization") ?? "";
    const expected = "Basic " + btoa("viewer:" + env.LOCAL_DASHBOARD_TOKEN);
    authorized = await equal(value, expected);
  } else {
    const user = request.headers.get("oai-authenticated-user-id");
    authorized =
      !!user &&
      !!env.ALLOWED_VIEWER_IDS?.split(",")
        .map((x) => x.trim())
        .includes(user);
  }
  if (!authorized) {
    const r = response('{"error":"Unauthorized"}', 401);
    if (env.LOCAL_DASHBOARD_TOKEN)
      r.headers.set(
        "www-authenticate",
        'Basic realm="Private local PR evidence", charset="UTF-8"',
      );
    return r;
  }
  if (url.pathname === "/")
    return response(dashboardHTML, 200, "text/html; charset=utf-8");
  const match = /^\/api\/reviews(?:\/([a-f0-9]{64}))?$/.exec(url.pathname);
  if (!match) return response('{"error":"Not found"}', 404);
  if (!env.ENGINE_URL || !env.ENGINE_READ_TOKEN || !env.ALLOWED_REPOSITORY_ID)
    return response('{"error":"Engine is not configured"}', 503);
  const base = new URL(env.ENGINE_URL);
  if (
    base.protocol !== "https:" &&
    !["localhost", "127.0.0.1"].includes(base.hostname)
  )
    return response('{"error":"Engine requires TLS"}', 503);
  const target = new URL(
    match[1] ? "/v1/reviews/" + match[1] : "/v1/reviews",
    base,
  );
  target.searchParams.set("repository_id", env.ALLOWED_REPOSITORY_ID);
  try {
    const upstream = await fetch(target, {
      headers: { authorization: "Bearer " + env.ENGINE_READ_TOKEN },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!upstream.ok)
      return response(
        '{"error":"Engine unavailable"}',
        upstream.status === 401 || upstream.status === 403 ? 403 : 502,
      );
    const text = await upstream.text();
    if (text.length > 2_000_000)
      return response('{"error":"Response too large"}', 502);
    return response(text);
  } catch {
    return response('{"error":"Engine unavailable"}', 502);
  }
}
export default { fetch: dashboardFetch };
