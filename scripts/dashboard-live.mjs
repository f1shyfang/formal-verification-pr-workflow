import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
try {
  process.loadEnvFile(".env.local");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
let runtime;
try {
  runtime = JSON.parse(await readFile(".env.runtime", "utf8"));
} catch {
  throw new Error(
    "Local runtime credentials are missing. Start npm run local:demo first.",
  );
}
const env = {
  ...process.env,
  ENGINE_URL: process.env.ENGINE_URL ?? "http://127.0.0.1:3000",
  ENGINE_READ_TOKEN: runtime.ENGINE_READ_TOKEN,
  LOCAL_DASHBOARD_TOKEN:
    process.env.LOCAL_DASHBOARD_TOKEN ?? runtime.LOCAL_DASHBOARD_TOKEN,
  ALLOWED_REPOSITORY_ID: process.env.ALLOWED_REPOSITORY_ID ?? "1456470319",
  DASHBOARD_PORT: process.env.DASHBOARD_PORT ?? "4387",
};
if (!env.ENGINE_READ_TOKEN || !env.LOCAL_DASHBOARD_TOKEN)
  throw new Error("Local engine and dashboard credentials are required.");

const child = spawn(
  process.execPath,
  ["--import", "tsx", "apps/dashboard/local.ts", "--dashboard-root"],
  { cwd: root, env, stdio: "inherit" },
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => child.kill(signal));
child.on("error", () => {
  console.error("Could not start the dashboard.");
  process.exitCode = 1;
});
child.on("exit", (code) => {
  process.exitCode = code ?? 0;
});
