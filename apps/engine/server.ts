import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { verifyGitHubSignature } from "../../packages/github/index.js";
import { Store } from "./store.js";
import { enqueueWebhook } from "./webhook-inbox.js";
const json = (res: any, status: number, data: unknown) => {
  res.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(data));
};
const bearerMatches = (header: string | undefined, secret: string) => {
  const a = Buffer.from(header ?? ""),
    b = Buffer.from(`Bearer ${secret}`);
  return !!secret && a.length === b.length && timingSafeEqual(a, b);
};
export function startServer(store: Store) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET ?? "",
    allowed = Number(process.env.ALLOWED_REPOSITORY_ID),
    readToken = process.env.ENGINE_READ_TOKEN ?? "",
    config = process.env.CONFIGURATION_HASH ?? "development";
  return createServer(async (req, res) => {
    try {
      const url = new URL(
        req.url ?? "/",
        `http://${req.headers.host ?? "localhost"}`,
      );
      if (req.method === "GET" && url.pathname === "/healthz")
        return json(res, 200, { ok: true });
      if (req.method === "POST" && url.pathname === "/webhooks/github") {
        if (!secret)
          return json(res, 503, { error: "webhook secret unavailable" });
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const c of req) {
          size += c.length;
          if (size > 1_000_000)
            return json(res, 413, { error: "payload too large" });
          chunks.push(Buffer.from(c));
        }
        const raw = Buffer.concat(chunks);
        if (
          !verifyGitHubSignature(
            raw,
            req.headers["x-hub-signature-256"] as string | undefined,
            secret,
          )
        )
          return json(res, 401, { error: "invalid signature" });
        const payload = JSON.parse(raw.toString("utf8"));
        const event = String(req.headers["x-github-event"] ?? ""),
          delivery = String(req.headers["x-github-delivery"] ?? "");
        if (!delivery || Number(payload.repository?.id) !== allowed)
          return json(res, 403, { error: "repository not authorized" });
        const action = String(payload.action ?? "");
        if (
          event === "pull_request" &&
          ["opened", "reopened", "synchronize", "edited"].includes(action) &&
          payload.pull_request?.number
        ) {
          const pr = Number(payload.pull_request.number);
          if (!Number.isSafeInteger(pr) || pr < 1 || delivery.length > 200)
            return json(res, 400, { error: "invalid PR identity" });
          const result = await enqueueWebhook(store.pool, {
            repository_id: allowed,
            delivery_id: delivery,
            payload_hash: createHash("sha256").update(raw).digest("hex"),
            event,
            action,
            pr_number: pr,
            configuration_hash: config,
          });
          return json(res, 202, result);
        }
        const result = await store.acceptDelivery({
          repository_id: allowed,
          delivery_id: delivery,
          payload_hash: createHash("sha256").update(raw).digest("hex"),
          event,
          action,
          pr_number: payload.pull_request?.number,
        });
        return json(res, 202, result);
      }
      const run = /^\/v1\/reviews\/([a-f0-9]{64})\/run$/.exec(url.pathname);
      if (req.method === "POST" && run) {
        const runToken =
          process.env.ENGINE_RUN_TOKEN ??
          process.env.LOCAL_DASHBOARD_TOKEN ??
          "";
        if (!bearerMatches(req.headers.authorization, runToken))
          return json(res, 401, { error: "unauthorized" });
        const detail = await store.detail(run[1]);
        if (!detail || Number(detail.review.repository_id) !== allowed)
          return json(res, 404, { error: "not found" });
        if (
          detail.review.head_sha !== detail.review.latest_known_head_sha ||
          detail.review.freshness === "superseded"
        )
          return json(res, 409, {
            error: "Select the latest PR revision to run the workflow",
          });
        if (["queued", "running"].includes(String(detail.review.execution)))
          return json(res, 202, { execution: detail.review.execution });
        try {
          await store.retry(run[1]);
        } catch {
          return json(res, 409, {
            error: "Workflow state changed; refresh and try again",
          });
        }
        return json(res, 202, { execution: "queued" });
      }
      if (req.method === "GET" && url.pathname.startsWith("/v1/reviews")) {
        if (!bearerMatches(req.headers.authorization, readToken))
          return json(res, 401, { error: "unauthorized" });
        if (url.pathname === "/v1/reviews") {
          const id = Number(url.searchParams.get("repository_id"));
          if (id !== allowed)
            return json(res, 403, { error: "repository not authorized" });
          return json(res, 200, { reviews: await store.list(id) });
        }
        const id = decodeURIComponent(
          url.pathname.slice("/v1/reviews/".length),
        );
        const detail = await store.detail(id);
        if (!detail || Number(detail.review.repository_id) !== allowed)
          return json(res, 404, { error: "not found" });
        return json(res, 200, detail);
      }
      return json(res, 404, { error: "not found" });
    } catch (e) {
      if (e instanceof SyntaxError)
        return json(res, 400, { error: "invalid JSON" });
      if ((e as { status?: number })?.status === 409)
        return json(res, 409, {
          error: "revision or delivery changed; retry or reconcile",
        });
      return json(res, 500, { error: "internal error" });
    }
  });
}
