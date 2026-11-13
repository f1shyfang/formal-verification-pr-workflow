import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";
import ts from "typescript";
import { readActive, runDirectory } from "../../scripts/wallet-live-lib.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const git = (args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" }).trimEnd();
function revisions() {
  const result = [];
  for (const phase of ["bug", "fix"]) {
    const file = resolve(root, `docs/wallet/evidence/${phase}.json`);
    if (!existsSync(file)) continue;
    const saved = JSON.parse(readFileSync(file, "utf8"));
    const b = saved.bundle;
    const sha = b.snapshot.identity.head_sha;
    if (!/^[a-f0-9]{40}$/.test(sha)) throw Error("Invalid recorded revision");
    const source = execFileSync("git", ["show", `${sha}:demo/remaining.ts`], {
      cwd: root,
      encoding: "utf8",
    });
    const artifact = b.snapshot.sources.find(
      (s) => s.path === "demo/remaining.ts",
    );
    if (
      !artifact ||
      artifact.hash !== sha256(source) ||
      artifact.content !== source ||
      b.verification.source_sha !== sha
    )
      throw Error("Recorded evidence does not match the Git source");
    result.push({
      phase,
      sha,
      source,
      bundle: b,
      observed_at: saved.observed_at,
      publication: saved.publication,
      pr_url: saved.pr_url,
      review_id: saved.review_id,
    });
  }
  if (!result.length)
    result.push({
      phase: "working",
      sha: git(["rev-parse", "HEAD"]),
      source: readFileSync(resolve(root, "demo/remaining.ts"), "utf8"),
      bundle: null,
    });
  return result;
}
function liveData() {
  const run = readActive(root);
  if (!run) return { run: null, revisions: [] };
  const items = [];
  for (const phase of ["bug", "fix"]) {
    const sha = run[`${phase}_sha`];
    if (!sha) continue;
    if (!/^[a-f0-9]{40}$/.test(sha)) throw Error("Invalid live revision");
    const source = execFileSync("git", ["show", `${sha}:demo/remaining.ts`], {
      cwd: root,
      encoding: "utf8",
    });
    const file = resolve(runDirectory(root, run.id), `${phase}.json`);
    const saved = existsSync(file)
      ? JSON.parse(readFileSync(file, "utf8"))
      : null;
    const artifact = saved?.bundle.snapshot.sources.find(
      (s) => s.path === "demo/remaining.ts",
    );
    if (
      saved &&
      (saved.bundle.snapshot.identity.head_sha !== sha ||
        artifact?.hash !== sha256(source) ||
        artifact.content !== source)
    )
      throw Error("Live evidence/source mismatch");
    items.push({
      phase,
      sha,
      source,
      bundle: saved?.bundle ?? null,
      observed_at: saved?.observed_at,
      publication: saved?.publication ?? "Not captured",
      pr_url: run.pr_url,
      review_id: saved?.review_id,
      module_path: `/live-source/${sha}.mjs`,
    });
  }
  return {
    run: {
      id: run.id,
      phase: run.phase,
      message: run.message,
      pr_url: run.pr_url,
      last_checked_at: run.last_checked_at,
    },
    revisions: items,
  };
}
export function createWalletServer() {
  return createServer((req, res) => {
    const send = (status, type, body) => {
      res.writeHead(status, {
        "content-type": type,
        "cache-control": "no-store",
        "content-security-policy":
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        "x-content-type-options": "nosniff",
      });
      res.end(body);
    };
    try {
      if (req.method !== "GET")
        return send(405, "text/plain", "Method not allowed");
      const path = new URL(req.url, "http://localhost").pathname;
      const files = {
        "/": "index.html",
        "/client.mjs": "client.mjs",
        "/money.mjs": "money.mjs",
      };
      if (files[path])
        return send(
          200,
          path === "/" ? "text/html; charset=utf-8" : "text/javascript",
          readFileSync(resolve(root, "apps/wallet", files[path])),
        );
      if (path === "/api/revisions")
        return send(200, "application/json", JSON.stringify(revisions()));
      if (path === "/api/live")
        return send(200, "application/json", JSON.stringify(liveData()));
      const liveMatch = /^\/live-source\/([a-f0-9]{40})\.mjs$/.exec(path);
      if (liveMatch) {
        const revision = liveData().revisions.find(
          (r) => r.sha === liveMatch[1],
        );
        if (!revision)
          return send(404, "text/plain", "Revision not in the active run");
        return send(
          200,
          "text/javascript",
          ts.transpileModule(revision.source, {
            compilerOptions: {
              target: ts.ScriptTarget.ES2022,
              module: ts.ModuleKind.ES2022,
            },
          }).outputText,
        );
      }
      const match = /^\/revision\/(bug|fix|working)\.mjs$/.exec(path);
      if (match) {
        const revision = revisions().find((r) => r.phase === match[1]);
        if (!revision) return send(404, "text/plain", "Revision not recorded");
        // Compile the exact reviewed Git source; never substitute a second wallet implementation.
        return send(
          200,
          "text/javascript",
          ts.transpileModule(revision.source, {
            compilerOptions: {
              target: ts.ScriptTarget.ES2022,
              module: ts.ModuleKind.ES2022,
            },
          }).outputText,
        );
      }
      return send(404, "text/plain", "Not found");
    } catch (error) {
      console.error(error.message);
      send(
        503,
        "application/json",
        JSON.stringify({
          error:
            "Evidence unavailable or source identity mismatch. Check the server log.",
        }),
      );
    }
  });
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const port = Number(process.env.WALLET_PORT ?? 4324);
  createWalletServer().listen(port, "127.0.0.1", () =>
    console.log(`Wallet PR demo: http://127.0.0.1:${port}`),
  );
}
