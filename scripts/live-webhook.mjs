import {
  writeStateAtomic,
  readState,
  managedHook,
  pendingHookState,
  activeHookState,
} from "./lib/service-state.mjs";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, writeFile } from "node:fs/promises";
const run = promisify(execFile),
  repository =
    process.env.ALLOWED_REPOSITORY ??
    "f1shyfang/formal-verification-pr-workflow";
if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository))
  throw Error("Invalid repository name");
const port = Number(process.env.WEBHOOK_GATEWAY_PORT ?? 4319);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw Error("Invalid webhook gateway port");
const secret = JSON.parse(
  await readFile(".env.runtime", "utf8"),
).GITHUB_WEBHOOK_SECRET;
if (typeof secret !== "string" || secret.length < 32)
  throw Error("Existing local webhook secret is required");
// Login agents can start before PostgreSQL and the engine. Wait without creating a tunnel first.
let engineReady = false;
for (let attempt = 0; attempt < 120; attempt++) {
  try {
    const health = await fetch("http://127.0.0.1:3000/healthz", {
      signal: AbortSignal.timeout(2000),
    });
    if (health.ok) {
      engineReady = true;
      break;
    }
  } catch {}
  if (attempt === 0)
    console.log("Waiting for the local engine before starting the tunnel.");
  await new Promise((r) => setTimeout(r, 1000));
}
if (!engineReady)
  throw Error("Local engine is unavailable; service manager may retry");
const statePath = ".env.webhook-state.json";
let previous = await readState(statePath);
if (previous && previous.repository !== repository)
  throw Error("Saved webhook belongs to a different repository");
const api = async (path) => {
  try {
    const { stdout } = await run("gh", ["api", path], {
      encoding: "utf8",
      timeout: 20000,
      signal: abort.signal,
    });
    return stdout ? JSON.parse(stdout) : null;
  } catch {
    throw Error("GitHub webhook API request failed");
  }
};
// Use stdin for hook configuration; neither the HMAC secret nor API credentials enter command arguments or output.
async function mutate(path, method, data) {
  return await new Promise((resolve, reject) => {
    const p = spawn("gh", ["api", "--method", method, path, "--input", "-"], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "";
    p.stdout.setEncoding("utf8").on("data", (s) => (out += s));
    p.stderr.resume();
    const timer = setTimeout(() => p.kill("SIGTERM"), 20000);
    p.on("error", () => {
      clearTimeout(timer);
      reject(Error("GitHub webhook API unavailable"));
    });
    p.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0)
        return reject(Error("GitHub webhook configuration failed"));
      try {
        resolve(out ? JSON.parse(out) : null);
      } catch {
        reject(Error("Invalid GitHub webhook receipt"));
      }
    });
    p.stdin.end(JSON.stringify(data));
  });
}
const childEnv = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  TMPDIR: process.env.TMPDIR,
  WEBHOOK_GATEWAY_PORT: String(port),
};
const tunnelConfig = ".env.webhook-tunnel.json";
await writeFile(tunnelConfig, "{}\n", { mode: 0o600 });
const gateway = spawn(
  process.execPath,
  ["--import", "tsx", "apps/engine/webhook-gateway-main.ts"],
  { env: childEnv, stdio: ["ignore", "inherit", "inherit"] },
);
const tunnel = spawn(
  "cloudflared",
  [
    "tunnel",
    "--config",
    tunnelConfig,
    "--no-autoupdate",
    "--protocol",
    "http2",
    "--url",
    "http://127.0.0.1:" + port,
  ],
  { env: childEnv, stdio: ["ignore", "pipe", "pipe"] },
);
let stopping = false,
  setup = false,
  desiredBase,
  configuredBase,
  logTail = "",
  hookId,
  endpoint;
const abort = new AbortController();
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  abort.abort();
  gateway.kill("SIGTERM");
  tunnel.kill("SIGTERM");
  if (hookId)
    try {
      await mutate(`repos/${repository}/hooks/${hookId}`, "PATCH", {
        active: false,
      });
      console.log(
        "Managed webhook deactivated because its local tunnel stopped.",
      );
    } catch {
      console.error(
        "Could not deactivate the managed webhook; rerun setup or disable it in repository settings.",
      );
    }
  process.exitCode = code;
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    void stop(0);
  });
for (const p of [gateway, tunnel]) {
  p.on("error", () => {
    console.error(
      "Cannot start webhook gateway or cloudflared. Install cloudflared and rerun.",
    );
    void stop(1);
  });
  p.on("exit", () => {
    if (!stopping) void stop(1);
  });
}
process.once("exit", () => {
  gateway.kill("SIGTERM");
  tunnel.kill("SIGTERM");
});
async function configure(base) {
  endpoint = base + "/webhooks/github";
  const deadline = Date.now() + 90000;
  let ready = false;
  while (!stopping && base === desiredBase && Date.now() < deadline) {
    try {
      const r = await fetch(endpoint, {
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(5000)]),
        redirect: "error",
      });
      if (r.status === 405) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (base !== desiredBase) return;
  if (!ready) throw Error("Public webhook tunnel did not become ready");
  const repo = await api("repos/" + repository);
  if (repo.id !== 1456470319)
    throw Error(
      "Only the approved demo repository is supported by this helper",
    );
  const hooks = await api(`repos/${repository}/hooks?per_page=100`);
  const existing = managedHook(hooks, previous, repository);
  if (stopping || base !== desiredBase) return;
  hookId = existing?.id;
  previous = pendingHookState(repository, repo.id, endpoint, existing);
  await writeStateAtomic(statePath, previous);
  const data = {
    active: true,
    events: ["pull_request"],
    config: { url: endpoint, content_type: "json", insecure_ssl: "0", secret },
  };
  const receipt = await mutate(
    `repos/${repository}/hooks${existing ? "/" + existing.id : ""}`,
    existing ? "PATCH" : "POST",
    existing ? data : { name: "web", ...data },
  );
  hookId = receipt.id;
  previous = activeHookState(repository, repo.id, endpoint, receipt);
  await writeStateAtomic(statePath, previous);
  if (stopping) {
    await mutate(`repos/${repository}/hooks/${hookId}`, "PATCH", {
      active: false,
    });
    return;
  }
  console.log(
    JSON.stringify({
      webhook_ready: true,
      repository,
      hook_id: hookId,
      public_url: endpoint,
      events: receipt.events,
      active: receipt.active,
      gateway_port: port,
      read_api_exposed: false,
    }),
  );
}
async function updateDesiredTunnel() {
  if (setup || stopping) return;
  setup = true;
  try {
    while (!stopping && desiredBase !== configuredBase) {
      const base = desiredBase;
      await configure(base);
      if (base === desiredBase) configuredBase = base;
    }
  } catch (e) {
    if (!stopping) console.error(e.message);
    void stop(1);
  } finally {
    setup = false;
  }
}
function logs(data) {
  const line = data.toString();
  process.stdout.write(line);
  logTail = (logTail + line).slice(-8192);
  const matches = [
    ...logTail.matchAll(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/gi),
  ];
  const base = matches.at(-1)?.[0];
  if (base && base !== desiredBase && !stopping) {
    desiredBase = base;
    void updateDesiredTunnel();
  }
}
tunnel.stdout.on("data", logs);
tunnel.stderr.on("data", logs);
