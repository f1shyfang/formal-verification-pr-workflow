import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [phase, number, credentials] = process.argv.slice(2);
if (
  !["bug", "fix"].includes(phase) ||
  !/^\d+$/.test(number ?? "") ||
  !credentials
)
  throw Error(
    "Usage: node scripts/capture-wallet-evidence.mjs bug|fix PR_NUMBER /private/path/.env.runtime",
  );
const destination = resolve(root, `docs/wallet/evidence/${phase}.json`);
const runtime = JSON.parse(readFileSync(credentials, "utf8"));
const gh = (args) =>
  JSON.parse(execFileSync("gh", args, { cwd: root, encoding: "utf8" }));
const pr = gh(["pr", "view", number, "--json", "headRefOid,url"]);
const repository = gh([
  "api",
  "repos/f1shyfang/formal-verification-pr-workflow",
]);
const origin = process.env.ENGINE_URL ?? "http://127.0.0.1:3000";
if (!["localhost", "127.0.0.1"].includes(new URL(origin).hostname))
  throw Error("Capture credentials are restricted to the local engine");
async function get(path) {
  const r = await fetch(origin + path, {
    headers: { authorization: `Bearer ${runtime.ENGINE_READ_TOKEN}` },
  });
  if (!r.ok) throw Error(`Engine returned ${r.status}`);
  return r.json();
}
const deadline = Date.now() + 180000;
while (Date.now() < deadline) {
  const list = await get(`/v1/reviews?repository_id=${repository.id}`);
  const review = list.reviews.find(
    (r) =>
      Number(r.pr_number) === Number(number) &&
      r.head_sha === pr.headRefOid &&
      r.execution === "completed" &&
      r.publication === "published",
  );
  if (review) {
    const detail = await get(`/v1/reviews/${review.id}`),
      b = detail.bundle;
    const want = phase === "bug" ? "violated" : "verified";
    if (
      b?.verification.status !== want ||
      (phase === "bug" && b.verification.replay.status !== "confirmed")
    )
      throw Error(
        "Unexpected verification outcome; inspect the engine before proceeding",
      );
    if (b.baseline.status !== "verified")
      throw Error("Baseline must verify under the same contract");
    mkdirSync(dirname(destination), { recursive: true });
    // Exclusive write preserves the first captured immutable review for each phase.
    writeFileSync(
      destination,
      JSON.stringify(
        {
          observed_at: new Date().toISOString(),
          pr_url: pr.url,
          review_id: review.id,
          publication: detail.review.publication,
          bundle: b,
        },
        null,
        2,
      ) + "\n",
      { flag: "wx" },
    );
    console.log(
      JSON.stringify(
        {
          phase,
          head: pr.headRefOid,
          review_id: review.id,
          status: b.verification.status,
          replay: b.verification.replay,
          counterexample: b.verification.counterexample,
          baseline: b.baseline.status,
          contract_hash: b.contract_hash,
          publication: detail.review.publication,
        },
        null,
        2,
      ),
    );
    process.exit(0);
  }
  console.log("Waiting for real webhook review and advisory publication…");
  await new Promise((r) => setTimeout(r, 5000));
}
throw Error(
  "No completed published review for the current PR head within 180 seconds",
);
