import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  writeStateAtomic,
  readState,
  managedHook,
  pendingHookState,
  activeHookState,
  launchAgentDefinition,
} from "../scripts/lib/service-state.mjs";
const repo = "owner/demo",
  url = "https://old.trycloudflare.com/webhooks/github",
  next = "https://new.trycloudflare.com/webhooks/github";
const hook = {
  id: 711,
  config: { url },
  active: true,
  events: ["pull_request"],
};
test("launch agents start at login, always restart, clean up children and keep credentials out of the plist", () => {
  const input = {
    label: "dev.michaelf.formal-pr.engine",
    node: "/node",
    script: "/repo/scripts/local-demo.mjs",
    root: "/repo",
    path: "/bin",
    logs: "/logs",
    engine: true,
  };
  const d = launchAgentDefinition(input);
  assert.equal(d.RunAtLoad, true);
  assert.equal(d.KeepAlive, true);
  assert.equal(d.AbandonProcessGroup, false);
  assert.equal(d.ThrottleInterval, 15);
  assert.equal(
    d.EnvironmentVariables.DATABASE_URL,
    "postgresql://localhost/formal_pr_demo",
  );
  assert.equal(d.EnvironmentVariables.SESSION_BUDGET_USD, "0.50");
  assert.equal(d.EnvironmentVariables.PER_RUN_BUDGET_USD, "0.05");
  assert.equal(d.Umask, 0o077);
  assert.equal(JSON.stringify(d).includes("API_KEY"), false);
  assert.equal(JSON.stringify(d).includes("TOKEN"), false);
  assert.equal(
    launchAgentDefinition({ ...input, engine: false }).EnvironmentVariables
      .DATABASE_URL,
    undefined,
  );
});
test("atomic state replacements remain valid private JSON without temporary files", async () => {
  const directory = await mkdtemp(join(tmpdir(), "formal-service-state-"));
  try {
    const file = join(directory, "state.json");
    await writeStateAtomic(file, { phase: "active" });
    await writeStateAtomic(file, { phase: "updating", pending_url: next });
    assert.deepEqual(await readState(file), {
      phase: "updating",
      pending_url: next,
    });
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.equal((await readdir(directory)).length, 1);
    assert.equal(await readState(join(directory, "missing")), undefined);
  } finally {
    await rm(directory, { recursive: true });
  }
});
test("interrupted URL update recovers the same hook both before and after the remote PATCH", () => {
  const state = pendingHookState(repo, 1, next, hook);
  assert.equal(managedHook([hook], state, repo).id, 711);
  assert.equal(
    managedHook([{ ...hook, config: { url: next } }], state, repo).id,
    711,
  );
  const active = activeHookState(repo, 1, next, hook);
  assert.equal(active.phase, "active");
  assert.equal(active.pending_url, undefined);
  assert.equal(
    managedHook([{ ...hook, config: { url: next } }], active, repo).id,
    711,
  );
});
test("lost create response reconciles URL instead of creating another webhook", () => {
  const pending = pendingHookState(repo, 1, next, undefined);
  assert.equal(
    managedHook([{ ...hook, config: { url: next } }], pending, repo).id,
    711,
  );
  assert.equal(managedHook([], pending, repo), undefined);
  assert.throws(
    () =>
      managedHook(
        [
          { ...hook, config: { url: next } },
          { id: 712, config: { url: next } },
        ],
        pending,
        repo,
      ),
    /ambiguous/,
  );
});
test("a changed remote hook or different repository cannot be overwritten", () => {
  const previous = activeHookState(repo, 1, url, hook);
  assert.throws(
    () =>
      managedHook(
        [{ ...hook, config: { url: "https://unrelated.example" } }],
        previous,
        repo,
      ),
    /externally/,
  );
  assert.throws(() => managedHook([hook], previous, "other/repo"), /different/);
});
