import { createServer } from "node:http";
export function createWebhookGateway(
  engineOrigin = "http://127.0.0.1:3000",
  transport: typeof fetch = fetch,
) {
  const target = new URL(engineOrigin);
  if (
    !["127.0.0.1", "localhost", "[::1]"].includes(target.hostname) ||
    target.protocol !== "http:"
  )
    throw new Error("Webhook gateway requires a loopback engine");
  let active = 0;
  const server = createServer(async (req, res) => {
    const reply = (status: number, error: string) => {
      res.writeHead(status, {
        "content-type": "application/json",
        "cache-control": "no-store",
      });
      res.end(JSON.stringify({ error }));
    };
    if (req.url !== "/webhooks/github") return reply(404, "not found");
    if (req.method !== "POST") return reply(405, "method not allowed");
    if (active >= 4) return reply(503, "webhook gateway busy");
    active++;
    try {
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 1_000_000) {
          res.setHeader("connection", "close");
          return reply(413, "payload too large");
        }
        chunks.push(Buffer.from(chunk));
      }
      const headers: Record<string, string> = {
        "content-type": "application/json",
      };
      for (const name of [
        "x-github-event",
        "x-github-delivery",
        "x-hub-signature-256",
      ]) {
        const value = req.headers[name];
        if (typeof value === "string") headers[name] = value;
      }
      const upstream = await transport(new URL("/webhooks/github", target), {
        method: "POST",
        headers,
        body: new Uint8Array(Buffer.concat(chunks)).buffer,
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      });
      const body = await upstream.text();
      if (body.length > 10000) return reply(502, "invalid upstream response");
      res.writeHead(upstream.status, {
        "content-type": "application/json",
        "cache-control": "no-store",
      });
      res.end(body);
    } catch {
      return reply(502, "engine unavailable");
    } finally {
      active--;
    }
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  return server;
}
