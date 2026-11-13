import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHmac, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
const number = Number(process.argv[2]);
if (!Number.isSafeInteger(number) || number < 1)
  throw Error("Usage: node scripts/exercise-local.mjs PR_NUMBER [--duplicate]");
const secrets = JSON.parse(await readFile(".env.runtime", "utf8"));
const repository =
    process.env.ALLOWED_REPOSITORY ??
    "f1shyfang/formal-verification-pr-workflow",
  repositoryId = Number(process.env.ALLOWED_REPOSITORY_ID ?? 1456470319);
const pr = JSON.parse(
  execFileSync("gh", ["api", `repos/${repository}/pulls/${number}`], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }),
);
const body = JSON.stringify({
    action: "synchronize",
    repository: { id: repositoryId },
    pull_request: { number },
  }),
  delivery = "operator-local-demo-" + pr.head.sha;
const headers = { authorization: "Bearer " + secrets.ENGINE_READ_TOKEN };
const api = async (path) => {
  const r = await fetch("http://127.0.0.1:3000" + path, { headers });
  if (!r.ok) throw Error("Read API HTTP " + r.status);
  return r.json();
};
const before = await api("/v1/reviews?repository_id=" + repositoryId),
  started = Date.now();
const response = await fetch("http://127.0.0.1:3000/webhooks/github", {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-github-event": "pull_request",
    "x-github-delivery": delivery,
    "x-hub-signature-256":
      "sha256=" +
      createHmac("sha256", secrets.GITHUB_WEBHOOK_SECRET)
        .update(body)
        .digest("hex"),
  },
  body,
});
const accepted = await response.json();
if (response.status !== 202)
  throw Error(
    "Webhook HTTP " + response.status + " " + JSON.stringify(accepted),
  );
let detail;
while (Date.now() - started < 120000) {
  const list = await api("/v1/reviews?repository_id=" + repositoryId);
  const row = list.reviews.find(
    (x) => x.head_sha === pr.head.sha && x.pr_number === number,
  );
  if (row) {
    detail = await api("/v1/reviews/" + row.id);
    if (row.execution === "failed")
      throw Error("Review failed; inspect persisted failure artifact");
    if (
      row.execution === "completed" &&
      ["published", "not_requested", "suppressed"].includes(row.publication)
    )
      break;
  }
  await new Promise((r) => setTimeout(r, 500));
}
if (!detail?.bundle)
  throw Error("Review did not complete within local demo deadline");
const comments = JSON.parse(
  execFileSync(
    "gh",
    ["api", `repos/${repository}/issues/${number}/comments?per_page=100`],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ),
);
const summaries = comments.filter((c) =>
  c.body?.includes("<!-- scoped-pr-verification -->"),
);
const after = await api("/v1/reviews?repository_id=" + repositoryId);
if (
  process.argv.includes("--duplicate") &&
  (!accepted.duplicate || before.reviews.length !== after.reviews.length)
)
  throw Error("Duplicate delivery created additional review work");
if (summaries.length !== 1)
  throw Error(
    "Expected exactly one summary comment; observed " + summaries.length,
  );
const b = detail.bundle;
const evidence = {
  provenance:
    "Real controlled PR, local engine, operator-signed synthetic delivery; not GitHub webhook transport evidence",
  observed_at: new Date().toISOString(),
  elapsed_ms: Date.now() - started,
  delivery,
  payload_hash: createHash("sha256").update(body).digest("hex"),
  acceptance: accepted,
  review_id: detail.review.id,
  identity: b.snapshot.identity,
  baseline: b.baseline.status,
  verification: b.verification.status,
  replay: b.verification.replay,
  regression: b.regression,
  contract_hash: b.contract_hash,
  ai_review: b.ai_review.status,
  publication: detail.review.publication,
  comment_id: summaries[0].id,
  comment_url: summaries[0].html_url,
  review_count: after.reviews.length,
};
await mkdir("artifacts/live", { recursive: true });
await writeFile(
  `artifacts/live/${pr.head.sha}${process.argv.includes("--duplicate") ? "-duplicate" : ""}.json`,
  JSON.stringify({ evidence, bundle: b }, null, 2) + "\n",
);
console.log(JSON.stringify(evidence, null, 2));
