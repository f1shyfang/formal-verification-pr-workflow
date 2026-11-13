// Sites dispatch authenticates visitors and enforces the owner-only access policy.
// This entry also checks the trusted identity email as defense in depth.
export default {
  async fetch(request, env) {
    const headers = {
      "cache-control": "no-store, private",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    };
    const error = (message, status) => Response.json({ error: message }, { status, headers });
    if (!env.OWNER_EMAIL || request.headers.get("oai-authenticated-user-email")?.toLowerCase() !== env.OWNER_EMAIL.toLowerCase())
      return error("Unauthorized", 401);
    const url = new URL(request.url);
    const run = request.method === "POST" && /^\/api\/reviews\/[a-f0-9]{64}\/run$/.test(url.pathname);
    if (request.method !== "GET" && !run) return error("Method not allowed", 405);
    if (!/^\/(?:dashboard|api\/reviews(?:\/[a-f0-9]{64}(?:\/run)?)?)?$/.test(url.pathname))
      return error("Not found", 404);
    if (run && (request.headers.get("origin") !== url.origin || request.headers.get("x-dashboard-action") !== "run"))
      return error("Invalid request origin", 403);
    if (!env.DASHBOARD_ORIGIN || !env.DASHBOARD_PASSWORD) return error("Dashboard connection is not configured", 503);
    const target = new URL(env.DASHBOARD_ORIGIN);
    if (target.protocol !== "https:") return error("Dashboard requires TLS", 503);
    target.pathname = url.pathname === "/" ? "/dashboard" : url.pathname;
    target.search = "";
    const upstreamHeaders = { authorization: "Basic " + btoa("viewer:" + env.DASHBOARD_PASSWORD) };
    if (run) {
      upstreamHeaders.origin = "http://127.0.0.1:4318";
      upstreamHeaders["x-dashboard-action"] = "run";
    }
    try {
      const upstream = await fetch(target, {
        method: request.method, headers: upstreamHeaders, redirect: "error", signal: AbortSignal.timeout(15000),
      });
      if (![200, 202, 404, 409].includes(upstream.status)) return error("Dashboard engine unavailable", 503);
      const body = await upstream.arrayBuffer();
      if (body.byteLength > 8_000_000) return error("Response too large", 502);
      const outgoing = new Headers(headers);
      for (const key of ["content-type", "content-security-policy"]) {
        const value = upstream.headers.get(key);
        if (value) outgoing.set(key, value);
      }
      return new Response(body, { status: upstream.status, headers: outgoing });
    } catch {
      return error("Dashboard engine unavailable. The Mac must be awake and online.", 503);
    }
  },
};
