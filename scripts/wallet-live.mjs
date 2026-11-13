import { execFileSync } from "node:child_process";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  unlinkSync,
  openSync,
  closeSync,
} from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, createHash } from "node:crypto";
import {
  atomicJSON,
  readActive,
  runDirectory,
  validateEvidence,
  repository,
  repositoryId,
  baseBranch,
  fixedSource,
  buggySource,
} from "./wallet-live-lib.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const home = resolve(root, "artifacts/wallet-live");
const command = process.argv[2] ?? "status";
const git = (args, cwd = root) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const gh = (args) =>
  execFileSync("gh", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const ghJSON = (args) => JSON.parse(gh(args));
const save = (s) =>
  atomicJSON(resolve(runDirectory(root, s.id), "state.json"), s);
const hash = (x) =>
  createHash("sha256")
    .update(JSON.stringify(canonical(x)))
    .digest("hex");
function canonical(x) {
  if (Array.isArray(x)) return x.map(canonical);
  if (x && typeof x === "object")
    return Object.fromEntries(
      Object.keys(x)
        .sort()
        .map((k) => [k, canonical(x[k])]),
    );
  return x;
}
let token, origin;
function credentials() {
  origin = process.env.ENGINE_URL ?? "http://127.0.0.1:3000";
  const url = new URL(origin);
  if (
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    url.username ||
    url.password
  )
    throw Error("ENGINE_URL must point to the local engine");
  const candidates = process.env.WALLET_RUNTIME_FILE
    ? [process.env.WALLET_RUNTIME_FILE]
    : [
        resolve(root, ".env.runtime"),
        ...git(["worktree", "list", "--porcelain"])
          .split("\n")
          .filter((x) => x.startsWith("worktree "))
          .map((x) => resolve(x.slice(9), ".env.runtime")),
      ];
  const file = candidates.find(existsSync);
  if (!file)
    throw Error(
      "Set WALLET_RUNTIME_FILE to the engine’s private .env.runtime file",
    );
  token = JSON.parse(readFileSync(file, "utf8")).ENGINE_READ_TOKEN;
  if (!token) throw Error("Runtime file has no engine read token");
}
async function get(path) {
  const r = await fetch(origin + path, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10000),
    redirect: "error",
  });
  if (!r.ok) throw Error(`Engine HTTP ${r.status}`);
  return r.json();
}
async function preflight() {
  const remote = git(["remote", "get-url", "origin"]);
  if (
    ![
      `https://github.com/${repository}.git`,
      `https://github.com/${repository}`,
      `git@github.com:${repository}.git`,
    ].includes(remote)
  )
    throw Error("origin does not point to the controlled demo repository");
  const seconds = Number(process.env.WALLET_WAIT_SECONDS ?? 180);
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 3600)
    throw Error("WALLET_WAIT_SECONDS must be between 1 and 3600");
  credentials();
  await get(`/v1/reviews?repository_id=${repositoryId}`);
  gh(["auth", "status"]);
  const r = ghJSON(["api", `repos/${repository}`]);
  if (r.id !== repositoryId) throw Error("Repository identity mismatch");
}
function lock() {
  mkdirSync(home, { recursive: true });
  const path = resolve(home, "operation.lock");
  if (existsSync(path)) {
    const pid = Number(readFileSync(path, "utf8"));
    try {
      process.kill(pid, 0);
      throw Error(
        "Another wallet command is running. Stop it before starting a new command.",
      );
    } catch (e) {
      if (e.code !== "ESRCH") throw e;
      unlinkSync(path);
    }
  }
  const fd = openSync(path, "wx", 0o600);
  writeFileSync(fd, String(process.pid));
  closeSync(fd);
  const release = () => {
    try {
      if (readFileSync(path, "utf8") === String(process.pid)) unlinkSync(path);
    } catch {}
  };
  process.once("exit", release);
  process.once("SIGINT", () => {
    console.log("\nRun saved. Resume with npm run wallet:watch.");
    process.exit(130);
  });
  process.once("SIGTERM", () => process.exit(143));
  return release;
}
function assertPR(s, expected) {
  const p = ghJSON([
    "pr",
    "view",
    String(s.pr_number),
    "--repo",
    repository,
    "--json",
    "headRefOid,state",
  ]);
  if (p.state !== "OPEN" || p.headRefOid !== expected)
    throw Error(
      "PR was closed or changed outside this demo. Reset to start a fresh run.",
    );
}
function worktree(s) {
  return resolve(runDirectory(root, s.id), "worktree");
}
function prepareSource(cwd, desired, session) {
  const notePath = "docs/wallet/live-run.md";
  const note = session
    ? `# Live wallet presentation\n\nSession: ${session.id}\n\nThis PR demonstrates the wallet purchase bug and its correction under the unchanged approved contract. This session note remains after the fix so the PR retains a visible change from its base.\n`
    : null;
  const changed = git(["diff", "--name-only", "HEAD"], cwd)
    .split("\n")
    .filter(Boolean);
  const untracked = git(["ls-files", "--others", "--exclude-standard"], cwd)
    .split("\n")
    .filter(Boolean);
  if (
    [...changed, ...untracked].some(
      (path) => path !== "demo/remaining.ts" && !(note && path === notePath),
    )
  )
    throw Error(
      "Demo worktree has unrelated edits; inspect it before resuming",
    );
  if (
    note &&
    existsSync(resolve(cwd, notePath)) &&
    readFileSync(resolve(cwd, notePath), "utf8") !== note
  )
    throw Error("Session note has unexpected edits");
  const path = resolve(cwd, "demo/remaining.ts"),
    current = readFileSync(path, "utf8");
  if (![fixedSource, buggySource].includes(current))
    throw Error("Demo calculation has unexpected edits");
  writeFileSync(path, desired);
  git(["add", "demo/remaining.ts"], cwd);
  if (note) {
    writeFileSync(resolve(cwd, notePath), note);
    git(["add", notePath], cwd);
  }
}
function ensureBug(s) {
  const cwd = worktree(s);
  if (!existsSync(resolve(cwd, ".git")))
    git(["worktree", "add", "-b", s.branch, cwd, s.base_sha]);
  if (!s.bug_sha) {
    const head = git(["rev-parse", "HEAD"], cwd);
    if (head === s.base_sha) {
      prepareSource(cwd, buggySource, s);
      git(["commit", "-m", "Demo: introduce the wallet extra-cent bug"], cwd);
    } else if (
      git(["rev-parse", "HEAD^"], cwd) !== s.base_sha ||
      readFileSync(resolve(cwd, "demo/remaining.ts"), "utf8") !== buggySource
    )
      throw Error("Unexpected demo worktree history");
    s.bug_sha = git(["rev-parse", "HEAD"], cwd);
    save(s);
  }
  git(["push", "-u", "origin", s.branch], cwd);
  let prs = ghJSON([
    "pr",
    "list",
    "--repo",
    repository,
    "--head",
    s.branch,
    "--state",
    "all",
    "--json",
    "number,url,state",
  ]);
  if (!prs.length) {
    const body = resolve(runDirectory(root, s.id), "pr-body.md");
    writeFileSync(
      body,
      `Live wallet demonstration ${s.id}.\n\nThe first revision deliberately subtracts one extra cent. The presenter will wait for actual solver evidence and source replay, then push exact subtraction as a separate commit. The approved contract stays unchanged.\n\nRun locally with npm run wallet; open http://127.0.0.1:4324/?live=1. Full demo controls are in docs/wallet/LIVE.md.\n`,
    );
    gh([
      "pr",
      "create",
      "--repo",
      repository,
      "--base",
      baseBranch,
      "--head",
      s.branch,
      "--title",
      `Live wallet: find the bug, then push the fix (${s.id})`,
      "--body-file",
      body,
    ]);
    prs = ghJSON([
      "pr",
      "list",
      "--repo",
      repository,
      "--head",
      s.branch,
      "--state",
      "all",
      "--json",
      "number,url,state",
    ]);
  }
  if (prs.length !== 1 || prs[0].state !== "OPEN")
    throw Error("Expected one open demo PR");
  s.pr_number = prs[0].number;
  s.pr_url = prs[0].url;
  s.phase = "bug_pushed";
  s.message = "Bug pushed. Waiting for the real GitHub webhook.";
  save(s);
  console.log(`\n${s.pr_url}\nLive wallet: http://127.0.0.1:4324/?live=1\n`);
}
async function start() {
  const old = readActive(root);
  if (old && ["preparing", "fix_preparing"].includes(old.phase))
    throw Error(
      "An interrupted operation exists. Run npm run wallet:watch before resetting.",
    );
  git(["fetch", "origin", baseBranch]);
  const base = git(["rev-parse", `origin/${baseBranch}`]);
  if (git(["show", `${base}:demo/remaining.ts`]) !== fixedSource.trim())
    throw Error("Demo base must contain the exact fixed function");
  const id =
    new Date()
      .toISOString()
      .replace(/[-:.]/g, "")
      .replace("T", "-")
      .replace("Z", "") +
    "-" +
    randomBytes(3).toString("hex");
  const s = {
    id,
    branch: `MichaelF/wallet-live-${id}`,
    base_sha: base,
    phase: "preparing",
    created_at: new Date().toISOString(),
    contract_hash: hash(
      JSON.parse(git(["show", `${base}:config/demo-contract.json`])),
    ),
    message: "Creating the buggy PR.",
  };
  save(s);
  atomicJSON(resolve(home, "active.json"), { id });
  ensureBug(s);
  await watch(s);
}
function pushFix(s) {
  if (s.phase === "passed" || s.phase === "fix_pushed") return;
  if (!["bug_confirmed", "fix_preparing"].includes(s.phase))
    throw Error("Wait for a confirmed bug first: npm run wallet:watch");
  assertPR(s, s.bug_sha);
  s.phase = "fix_preparing";
  s.message = "Preparing and pushing the correction.";
  save(s);
  const cwd = worktree(s),
    head = git(["rev-parse", "HEAD"], cwd);
  if (head === s.bug_sha) {
    prepareSource(cwd, fixedSource);
    git(
      ["commit", "-m", "Fix wallet to deduct exactly the purchase amount"],
      cwd,
    );
  } else if (
    git(["rev-parse", "HEAD^"], cwd) !== s.bug_sha ||
    readFileSync(resolve(cwd, "demo/remaining.ts"), "utf8") !== fixedSource
  )
    throw Error("Unexpected demo fix history");
  s.fix_sha = git(["rev-parse", "HEAD"], cwd);
  save(s);
  git(["push", "origin", s.branch], cwd);
  s.phase = "fix_pushed";
  s.message = "Fix pushed. Waiting for the real GitHub webhook.";
  save(s);
}
async function watch(s) {
  if (s.phase === "preparing") ensureBug(s);
  if (s.phase === "fix_preparing") {
    // A process can stop after a successful push but before recording the phase.
    const p = ghJSON([
      "pr",
      "view",
      String(s.pr_number),
      "--repo",
      repository,
      "--json",
      "headRefOid",
    ]);
    if (s.fix_sha && p.headRefOid === s.fix_sha) {
      s.phase = "fix_pushed";
      save(s);
    } else pushFix(s);
  }
  if (["bug_confirmed", "passed"].includes(s.phase)) {
    print(s);
    return;
  }
  const phase = s.phase === "bug_pushed" ? "bug" : "fix",
    sha = phase === "bug" ? s.bug_sha : s.fix_sha;
  const deadline =
    Date.now() + Number(process.env.WALLET_WAIT_SECONDS ?? 180) * 1000;
  let last = "";
  while (Date.now() < deadline) {
    try {
      const list = await get(`/v1/reviews?repository_id=${repositoryId}`);
      const row = list.reviews.find(
        (r) => Number(r.pr_number) === s.pr_number && r.head_sha === sha,
      );
      const detail = row ? await get(`/v1/reviews/${row.id}`) : null;
      const b = detail?.bundle;
      const matches =
        detail?.review.head_sha === sha &&
        Number(detail?.review.pr_number) === s.pr_number &&
        Number(detail?.review.repository_id) === repositoryId;
      const scoped =
        matches &&
        b?.contract_hash === s.contract_hash &&
        b?.baseline.status === "verified";
      s.observed ??= {};
      s.observed[phase] = {
        head_sha: sha,
        execution: row?.execution ?? "awaiting_webhook",
        publication: row?.publication ?? "not_requested",
        progress: matches ? (detail.review.progress ?? {}) : {},
        result_status: scoped ? b.verification.status : null,
        confirmed: !!(
          scoped &&
          b.verification.status === "violated" &&
          b.verification.replay.status === "confirmed"
        ),
        verified: !!(scoped && b.verification.status === "verified"),
        checked_at: new Date().toISOString(),
      };
      s.execution = row?.execution ?? "awaiting_webhook";
      s.publication = row?.publication ?? "not_requested";
      s.message = row
        ? `${phase === "bug" ? "Bug" : "Fix"} review: ${s.execution}; advisory: ${s.publication}`
        : "Waiting for GitHub delivery and review intake.";
      s.last_checked_at = new Date().toISOString();
      save(s);
      if (s.message !== last) {
        console.log(s.message);
        last = s.message;
      }
      if (row?.execution === "failed")
        throw Object.assign(
          Error(
            "Review failed. Inspect the engine; resume with wallet:watch after recovery.",
          ),
          { terminal: true },
        );
      if (row?.execution === "completed" && row.publication === "published") {
        let evidence;
        try {
          evidence = validateEvidence(detail, s, phase);
          assertPR(s, sha);
        } catch (e) {
          e.terminal = true;
          throw e;
        }
        atomicJSON(
          resolve(runDirectory(root, s.id), `${phase}.json`),
          evidence,
        );
        s.phase = phase === "bug" ? "bug_confirmed" : "passed";
        s.message =
          phase === "bug"
            ? "Bug confirmed by source replay. Ready to push the fix."
            : "Fix verified under the same contract. Advisory published.";
        save(s);
        print(s);
        return;
      }
    } catch (e) {
      if (e.terminal) {
        s.message = e.message;
        save(s);
        throw e;
      }
      s.message = `Could not refresh: ${e.message}. Retrying…`;
      save(s);
      if (s.message !== last) {
        console.log(s.message);
        last = s.message;
      }
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  s.message =
    "Still waiting. Run npm run wallet:watch to resume. If GitHub delivery failed, inspect/redeliver it in repository webhook settings.";
  save(s);
  throw Error(s.message);
}
function print(s) {
  console.log(
    `\n${s.pr_url ?? "PR creation pending"}\n${s.message}\nRun: ${s.id}\n${s.phase === "bug_confirmed" ? "Next: npm run wallet:fix" : s.phase === "passed" ? "Next demo: npm run wallet:reset" : "Resume: npm run wallet:watch"}`,
  );
}
try {
  if (!["reset", "fix", "watch", "status"].includes(command))
    throw Error("Commands: reset, fix, watch, status");
  if (command === "status") {
    const s = readActive(root);
    if (s) print(s);
    else console.log("No live run. Start with npm run wallet:reset.");
  } else {
    const release = lock();
    try {
      await preflight();
      if (command === "reset") await start();
      else {
        const s = readActive(root);
        if (!s) throw Error("Start with npm run wallet:reset");
        if (command === "fix") pushFix(s);
        await watch(s);
      }
    } finally {
      release();
    }
  }
} catch (e) {
  console.error(`Wallet demo: ${e.message}`);
  process.exitCode = 1;
}
