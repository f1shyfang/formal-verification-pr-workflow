import { execFileSync, spawn } from "node:child_process";
import { readFile, writeFile, access } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { Pool } from "pg";
// Existing GitHub authorization is kept in memory; no token is written or logged.
try {
  process.loadEnvFile(".env.local");
} catch (e) {
  if (e.code !== "ENOENT") throw e;
}
let runtime;
try {
  runtime = JSON.parse(await readFile(".env.runtime", "utf8"));
} catch (e) {
  if (e.code !== "ENOENT") throw e;
  runtime = {
    GITHUB_WEBHOOK_SECRET: randomBytes(32).toString("hex"),
    ENGINE_READ_TOKEN: randomBytes(32).toString("hex"),
    LOCAL_DASHBOARD_TOKEN:
      process.env.LOCAL_DASHBOARD_TOKEN ?? randomBytes(24).toString("hex"),
  };
  await writeFile(".env.runtime", JSON.stringify(runtime), {
    mode: 0o600,
    flag: "wx",
  });
}
const env = {
  ...process.env,
  ...runtime,
  LOCAL_DASHBOARD_TOKEN:
    process.env.LOCAL_DASHBOARD_TOKEN ?? runtime.LOCAL_DASHBOARD_TOKEN,
  DATABASE_URL:
    process.env.DATABASE_URL ?? "postgresql://localhost/formal_pr_demo",
  ALLOWED_REPOSITORY_ID: process.env.ALLOWED_REPOSITORY_ID ?? "1456470319",
  ALLOWED_REPOSITORY:
    process.env.ALLOWED_REPOSITORY ??
    "f1shyfang/formal-verification-pr-workflow",
  APPROVED_CONTRACT_PATH:
    process.env.APPROVED_CONTRACT_PATH ?? "config/demo-contract.json",
  PUBLISH_ADVISORY: process.env.PUBLISH_ADVISORY ?? "true",
  ENGINE_URL: process.env.ENGINE_URL ?? "http://127.0.0.1:3000",
};
if (!env.GITHUB_TOKEN)
  env.GITHUB_TOKEN = execFileSync("gh", ["auth", "token"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
if (env.DATABASE_URL === "postgresql://localhost/formal_pr_demo") {
  const admin = new Pool({
    connectionString: "postgresql://localhost/postgres",
  });
  try {
    if (
      !(
        await admin.query(
          "SELECT 1 FROM pg_database WHERE datname='formal_pr_demo'",
        )
      ).rowCount
    )
      await admin.query("CREATE DATABASE formal_pr_demo");
  } finally {
    await admin.end();
  }
}
const migrate = spawn(
  process.execPath,
  ["--import", "tsx", "apps/engine/cli.ts", "migrate"],
  { env, stdio: "inherit" },
);
const status = await new Promise((resolve) => migrate.on("exit", resolve));
if (status !== 0) process.exit(Number(status ?? 1));
const children = [
  spawn(process.execPath, ["--import", "tsx", "apps/engine/main.ts"], {
    env,
    stdio: "inherit",
  }),
  spawn(process.execPath, ["--import", "tsx", "apps/dashboard/local.ts"], {
    env,
    stdio: "inherit",
  }),
];
console.log(
  "Local demo starts on engine :3000 and dashboard :4318. Runtime credentials are private in .env.runtime; dashboard username is viewer. No model calls run without credentials, prices and budget settings.",
);
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  for (const p of children) p.kill("SIGTERM");
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
for (const p of children) p.on("exit", () => stop());
await Promise.all(children.map((p) => new Promise((r) => p.on("exit", r))));
