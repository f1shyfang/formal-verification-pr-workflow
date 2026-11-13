import { open, rename, unlink, readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
export async function writeStateAtomic(path, value) {
  const temporary = path + ".tmp-" + process.pid + "-" + randomUUID();
  let handle;
  try {
    handle = await open(temporary, "wx", 0o600);
    await handle.writeFile(JSON.stringify(value, null, 2) + "\n");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporary, path);
  } finally {
    if (handle) await handle.close();
    await unlink(temporary).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
  }
}
export async function readState(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return undefined;
    throw e;
  }
}
export function managedHook(hooks, previous, repository) {
  if (!previous) return undefined;
  if (
    previous.repository !== repository ||
    previous.managed_by !== "scoped-pr-demo-local"
  )
    throw Error("Saved webhook belongs to a different service or repository");
  const urls = [previous.public_url, previous.pending_url].filter(Boolean);
  const byId = previous.hook_id
    ? hooks.find((h) => h.id === previous.hook_id)
    : undefined;
  if (byId) {
    if (!urls.includes(byId.config.url))
      throw Error(
        "Managed webhook was changed externally; refusing to overwrite it",
      );
    return byId;
  }
  const matches = hooks.filter((h) => urls.includes(h.config.url));
  if (matches.length > 1)
    throw Error(
      "Webhook recovery is ambiguous; refusing to create a duplicate",
    );
  return matches[0];
}
export function pendingHookState(repository, repositoryId, endpoint, existing) {
  return {
    managed_by: "scoped-pr-demo-local",
    repository,
    repository_id: repositoryId,
    hook_id: existing?.id ?? null,
    public_url: existing?.config.url ?? endpoint,
    pending_url: endpoint,
    phase: "updating",
    updated_at: new Date().toISOString(),
  };
}
export function activeHookState(repository, repositoryId, endpoint, receipt) {
  return {
    managed_by: "scoped-pr-demo-local",
    repository,
    repository_id: repositoryId,
    hook_id: receipt.id,
    public_url: endpoint,
    phase: "active",
    events: receipt.events,
    active: receipt.active,
    updated_at: new Date().toISOString(),
  };
}
export function launchAgentDefinition({
  label,
  node,
  script,
  root,
  path,
  logs,
  engine,
}) {
  return {
    Label: label,
    ProgramArguments: [node, script],
    WorkingDirectory: root,
    RunAtLoad: true,
    KeepAlive: true,
    ThrottleInterval: 15,
    ExitTimeOut: 30,
    AbandonProcessGroup: false,
    ProcessType: "Background",
    Umask: 0o077,
    StandardOutPath: logs + "/" + label + ".out.log",
    StandardErrorPath: logs + "/" + label + ".err.log",
    EnvironmentVariables: {
      PATH: path,
      ...(engine
        ? {
            DATABASE_URL: "postgresql://localhost/formal_pr_demo",
            SESSION_BUDGET_USD: "0.50",
            PER_RUN_BUDGET_USD: "0.05",
          }
        : {}),
    },
  };
}
