import { quokkaHTML } from "../quokkas/page.js";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dashboardFetch, type DashboardEnv } from "./worker.js";
import { dashboardHTML } from "./page.js";
const fixture = process.argv.includes("--fixtures");
const dashboardRoot = process.argv.includes("--dashboard-root");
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
      if (path === "/" || path === "/dashboard")
        response = new Response(path === "/" ? quokkaHTML : dashboardHTML, {
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      else if (path === "/api/reviews")
        response = Response.json({
          mode: "fixture",
          reviews: [
            {
              id: bundle.id,
              ...bundle.snapshot.identity,
              title: bundle.snapshot.title,
              verification_status: bundle.verification.status,
              replay_status: bundle.verification.replay.status,
              ai_status: bundle.ai_review.status,
              ai_findings_count: bundle.ai_review.findings.length,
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
      for (const name of ["origin", "x-dashboard-action"]) {
        const value = req.headers[name];
        if (typeof value === "string") h.set(name, value);
      }
      response = await dashboardFetch(
        new Request(
          `http://127.0.0.1:${port}${dashboardRoot && path === "/" ? "/dashboard" : (req.url ?? "/")}`,
          {
            method: req.method,
            headers: h,
          },
        ),
        process.env as DashboardEnv,
      );
    }
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(await response.text());
  } catch {
    res.writeHead(503, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        error: fixture
          ? "Run npm run demo to generate local fixture evidence"
          : "Dashboard service unavailable",
      }),
    );
  }
});
server.listen(port, "127.0.0.1", () =>
  console.log(
    `Local ${fixture ? "FIXTURE" : "authenticated proxy"} dashboard: http://127.0.0.1:${port}`,
  ),
);
