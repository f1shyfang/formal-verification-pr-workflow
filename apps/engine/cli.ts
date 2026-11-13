import { Store } from "./store.js";
import { GitHubClient } from "../../packages/github/index.js";
import { loadAdapters, reconcile } from "./orchestrator.js";
const command = process.argv[2],
  store = new Store();
try {
  if (command === "migrate") {
    await store.migrate();
    console.log("migration complete");
  } else if (command === "reconcile") {
    const repo = process.env.ALLOWED_REPOSITORY;
    if (!repo) throw new Error("ALLOWED_REPOSITORY is required");
    const loaded = await loadAdapters(store);
    await reconcile(
      store,
      loaded.gh,
      repo,
      loaded.repo,
      loaded.cfgHash,
      loaded.contract.path,
    );
    console.log("reconciliation complete");
  } else if (command === "retry") {
    const id = process.argv[3];
    if (!id) throw new Error("usage: retry <review-id>");
    await store.retry(id);
    console.log(`queued ${id}; attempt history and reservations preserved`);
  } else throw new Error("commands: migrate, reconcile, retry <review-id>");
} finally {
  await store.close();
}
