import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { Store, type Job } from "../apps/engine/store.js";
import { loadAdapters, processNext } from "../apps/engine/orchestrator.js";
import {
  hash,
  type SourceArtifact,
  type ReviewSnapshot,
} from "../packages/contracts/index.js";
import { reviewBatches } from "../packages/reviewer/index.js";

process.loadEnvFile(".env.local");
process.env.DATABASE_URL ??= "postgresql://localhost/formal_pr_demo";
process.env.ALLOWED_REPOSITORY_ID ??= "1456470319";
process.env.ALLOWED_REPOSITORY ??= "f1shyfang/formal-verification-pr-workflow";
process.env.APPROVED_CONTRACT_PATH ??= "config/demo-contract.json";
process.env.SESSION_BUDGET_USD = "0.50";
process.env.PER_RUN_BUDGET_USD = "0.05";
process.env.PUBLISH_ADVISORY = "false";
process.env.GITHUB_TOKEN ??= execFileSync("gh", ["auth", "token"], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "pipe"],
}).trim();
const head = process.argv[2];
if (!/^[a-f0-9]{40}$/.test(head ?? ""))
  throw Error("Usage: review-historical.ts <full head SHA> [--run]");
const git = (...args: string[]) =>
  execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 10_000_000,
    stdio: ["ignore", "pipe", "pipe"],
  });
const store = new Store();
try {
  const prior = (
    await store.pool.query(
      "SELECT id,created_at FROM reviews WHERE head_sha=$1 AND repository_id=$2 ORDER BY created_at LIMIT 1",
      [head, process.env.ALLOWED_REPOSITORY_ID],
    )
  ).rows[0];
  if (!prior)
    throw Error(
      "Historical revision must already belong to the authorized repository's review history",
    );
  const original = (await store.artifactContent(
    prior.id,
    "snapshot",
  )) as ReviewSnapshot;
  if (!original || original.identity.head_sha !== head)
    throw Error("Exact historical snapshot missing");
  const loaded = await loadAdapters(store);
  const base = original.identity.merge_base_sha;
  const entries = git("diff", "--name-status", "--no-renames", "-z", base, head)
    .split("\0")
    .filter(Boolean);
  const sources: SourceArtifact[] = [],
    baseline_sources: SourceArtifact[] = [];
  const changed_lines: ReviewSnapshot["changed_lines"] = [];
  const omissions: string[] = [];
  let diff = "";
  const source = (path: string, sha: string): SourceArtifact => {
    const content = git("show", `${sha}:${path}`);
    if (content.includes("\0") || content.includes("\ufffd"))
      throw Error("Non-text source requires separate review: " + path);
    const digest = createHash("sha256").update(content).digest("hex");
    return {
      path,
      sha,
      content,
      hash: digest,
      start_line: 1,
      end_line: content.split("\n").length,
      evidence_id: `src-${digest.slice(0, 16)}`,
    };
  };
  for (let i = 0; i < entries.length; i += 2) {
    const status = entries[i],
      path = entries[i + 1];
    if (status !== "D") sources.push(source(path, head));
    else
      omissions.push(
        `${path}: deleted source requires deletion-aware finding anchors`,
      );
    if (status !== "A") baseline_sources.push(source(path, base));
    const raw = git(
      "diff",
      "--no-ext-diff",
      "--no-renames",
      "--unified=3",
      base,
      head,
      "--",
      path,
    );
    const hunk = raw.indexOf("@@ ");
    if (hunk < 0) {
      omissions.push(`${path}: no text patch available`);
      continue;
    }
    const patch = raw.slice(hunk).replace(/\n$/, "");
    diff += `\n--- ${path}\n${patch}`;
    let lineNo = 1;
    for (const line of patch.split("\n")) {
      const header = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (header) {
        lineNo = Number(header[1]);
        continue;
      }
      if (line.startsWith("+")) changed_lines.push({ path, line: lineNo++ });
      else if (line.startsWith(" ")) lineNo++;
    }
  }
  if (!sources.some((s) => s.path === loaded.contract.path)) {
    sources.push(source(loaded.contract.path, head));
    baseline_sources.push(source(loaded.contract.path, base));
  }
  const snapshot: ReviewSnapshot = {
    ...original,
    sources,
    baseline_sources,
    diff,
    changed_lines,
    context: {
      included: sources.map(({ path, start_line, end_line, evidence_id }) => ({
        path,
        start_line,
        end_line,
        evidence_id,
      })),
      omissions,
      coverage: omissions.length ? "incomplete" : "complete_within_scope",
    },
  };
  const id = hash({
    identity: snapshot.identity,
    configurationHash: loaded.cfgHash,
  });
  console.log(
    JSON.stringify({
      id,
      head,
      changedFiles: entries.length / 2,
      sourceFiles: sources.length,
      changedLines: changed_lines.length,
      batches: reviewBatches(snapshot).length,
      omissions,
    }),
  );
  if (process.argv.includes("--run")) {
    const c = await store.pool.connect();
    let job: Job;
    try {
      await c.query("BEGIN");
      const r = await c.query(
        `INSERT INTO reviews(id,repository_id,pr_number,base_sha,head_sha,merge_base_sha,configuration_hash,execution,freshness,created_at,attempt_count,fence,lease_until) VALUES($1,$2,$3,$4,$5,$6,$7,'running','superseded',$8,1,1,now()+interval '90 seconds') ON CONFLICT(repository_id,pr_number,base_sha,head_sha,configuration_hash) DO UPDATE SET execution='running',freshness='superseded',publication='not_requested',progress='{}',attempt_count=reviews.attempt_count+1,fence=reviews.fence+1,manual_retry_count=reviews.manual_retry_count+1,lease_until=now()+interval '90 seconds' WHERE reviews.execution IN ('completed','failed') RETURNING *`,
        [
          id,
          loaded.repo,
          snapshot.identity.pr_number,
          snapshot.identity.base_sha,
          head,
          base,
          loaded.cfgHash,
          prior.created_at,
        ],
      );
      if (!r.rowCount) throw Error("Historical review is already active");
      job = r.rows[0];
      await store.artifact(c, id, "snapshot", snapshot);
      await store.artifact(c, id, "historical_run", {
        head,
        base,
        reconstructed_from: "local immutable Git objects",
        at: new Date().toISOString(),
        publication: "not_requested",
      });
      await c.query("COMMIT");
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
    // Claim only this already-leased historical job; normal engine work continues independently.
    store.claim = async () => job;
    await processNext(store, { ...loaded.adapters, publish: false });
    const result = await store.detail(id);
    console.log(
      JSON.stringify(
        {
          review: result?.review,
          solver: result?.bundle?.verification,
          ai: result?.bundle?.ai_review,
        },
        null,
        2,
      ),
    );
    if (result?.review.execution !== "completed") process.exitCode = 1;
  }
} finally {
  await store.close();
}
