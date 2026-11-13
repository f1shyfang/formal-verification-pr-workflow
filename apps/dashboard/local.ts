import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dashboardFetch, type DashboardEnv } from "./worker.js";
import { dashboardHTML } from "./page.js";
const fixture = process.argv.includes("--fixtures");
const port = Number(process.env.DASHBOARD_PORT ?? 4318);
if (!fixture && !process.env.LOCAL_DASHBOARD_TOKEN)
  throw Error("LOCAL_DASHBOARD_TOKEN is required for the local proxy");
const server = createServer(async (req, res) => {
  try {
    let response: Response;
    const path = new URL(req.url ?? "/", `http://127.0.0.1:${port}`).pathname;
    if (fixture) {
      const bundle = JSON.parse(
        await readFile("artifacts/demo/broken.json", "utf8"),
      );
      if (path === "/")
        response = new Response(dashboardHTML, {
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      else if (path === "/api/reviews")
        response = Response.json({
          mode: "fixture",
          reviews: [
            {
              id: bundle.id,
              ...bundle.snapshot.identity,
              execution: bundle.execution,
              freshness: bundle.freshness,
            },
          ],
        });
      else if (path === "/api/reviews/" + bundle.id)
        response = Response.json(bundle);
      else response = new Response("Not found", { status: 404 });
      response.headers.set("cache-control", "no-store");
    } else {
      const h = new Headers();
      if (req.headers.authorization)
        h.set("authorization", req.headers.authorization);
      response = await dashboardFetch(
        new Request(`http://127.0.0.1:${port}${req.url ?? "/"}`, {
          method: req.method,
          headers: h,
        }),
        process.env as DashboardEnv,
      );
    }
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(await response.text());
  } catch {
    res.writeHead(503, { "content-type": "application/json" });
    res.end('{"error":"Run npm run demo to generate local fixture evidence"}');
  }
});
server.listen(port, "127.0.0.1", () =>
  console.log(
    `Local ${fixture ? "FIXTURE" : "authenticated proxy"} dashboard: http://127.0.0.1:${port}`,
  ),
);
