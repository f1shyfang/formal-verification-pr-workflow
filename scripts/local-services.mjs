import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile, unlink, access } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launchAgentDefinition } from "./lib/service-state.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), ".."),
  serviceHome = homedir(),
  domain = "gui/" + process.getuid();
const logs = join(serviceHome, "Library/Logs/ScopedPRReview"),
  agents = join(serviceHome, "Library/LaunchAgents");
const jobs = [
  {
    label: "dev.michaelf.formal-pr.engine",
    script: "scripts/local-demo.mjs",
    engine: true,
  },
  {
    label: "dev.michaelf.formal-pr.webhook",
    script: "scripts/live-webhook.mjs",
    engine: false,
  },
];
const path = [
  dirname(process.execPath),
  "/opt/homebrew/bin",
  "/usr/local/bin",
  "/usr/bin",
  "/bin",
  "/usr/sbin",
  "/sbin",
].join(":");
function command(binary, args) {
  return execFileSync(binary, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}
function status(job) {
  let text;
  try {
    text = command("/bin/launchctl", ["print", domain + "/" + job.label]);
  } catch {
    return { label: job.label, loaded: false };
  }
  return {
    label: job.label,
    loaded: true,
    state: text.match(/^\s*state = (.+)$/m)?.[1],
    pid: Number(text.match(/^\s*pid = (\d+)$/m)?.[1]) || null,
    runs: Number(text.match(/^\s*runs = (\d+)$/m)?.[1]) || null,
    last_exit_code: text.match(/^\s*last exit code = (.+)$/m)?.[1] ?? null,
  };
}
async function verifyOwned(job) {
  const file = join(agents, job.label + ".plist");
  try {
    await access(file);
  } catch (e) {
    if (e.code === "ENOENT") return;
    throw e;
  }
  const script = command("/usr/bin/plutil", [
    "-extract",
    "ProgramArguments.1",
    "raw",
    "-o",
    "-",
    file,
  ]).trim();
  if (script !== join(root, job.script))
    throw Error(
      "Refusing to replace a launch agent belonging to another checkout: " +
        job.label,
    );
}
async function unload(job) {
  await verifyOwned(job);
  if (status(job).loaded)
    command("/bin/launchctl", ["bootout", domain + "/" + job.label]);
}
async function main() {
  if (process.platform !== "darwin")
    throw Error("Local login agents require macOS");
  const action = process.argv[2] ?? "status";
  if (action === "status") {
    console.log(
      JSON.stringify({ domain, logs, jobs: jobs.map(status) }, null, 2),
    );
    return;
  }
  if (action === "install") {
    command("/usr/bin/which", ["gh"]);
    command("/usr/bin/which", ["cloudflared"]);
    await access(join(root, "node_modules/tsx"));
    await access(join(root, ".env.local"));
    await access(join(root, ".env.runtime"));
    await mkdir(agents, { recursive: true });
    await mkdir(logs, { recursive: true, mode: 0o700 });
    for (const job of jobs) await verifyOwned(job);
    for (const job of [...jobs].reverse()) await unload(job);
    for (const job of jobs) {
      const plist = launchAgentDefinition({
        label: job.label,
        node: process.execPath,
        script: join(root, job.script),
        root,
        path,
        logs,
        engine: job.engine,
      });
      const file = join(agents, job.label + ".plist");
      const xml = execFileSync(
        "/usr/bin/python3",
        [
          "-c",
          "import sys,json,plistlib;sys.stdout.buffer.write(plistlib.dumps(json.load(sys.stdin),fmt=plistlib.FMT_XML))",
        ],
        { input: JSON.stringify(plist), stdio: ["pipe", "pipe", "pipe"] },
      );
      await writeFile(file, xml, { mode: 0o600 });
      command("/usr/bin/plutil", ["-lint", file]);
      command("/bin/launchctl", ["enable", domain + "/" + job.label]);
      command("/bin/launchctl", ["bootstrap", domain, file]);
    }
  } else if (action === "stop" || action === "uninstall") {
    for (const job of [...jobs].reverse()) {
      await unload(job);
      if (action === "uninstall")
        await unlink(join(agents, job.label + ".plist")).catch((e) => {
          if (e.code !== "ENOENT") throw e;
        });
    }
  } else if (action === "restart") {
    const selected = process.argv[3];
    for (const job of jobs.filter(
      (x) => !selected || x.label.endsWith("." + selected),
    )) {
      await verifyOwned(job);
      command("/bin/launchctl", ["kickstart", "-k", domain + "/" + job.label]);
    }
  } else
    throw Error(
      "Commands: install, status, restart [engine|webhook], stop, uninstall",
    );
  console.log(
    JSON.stringify({ action, domain, logs, jobs: jobs.map(status) }, null, 2),
  );
}
await main().catch((e) => {
  console.error("Local service operation failed: " + e.message);
  process.exitCode = 1;
});
