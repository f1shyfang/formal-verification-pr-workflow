import { Store } from "./store.js";
import { startServer } from "./server.js";
import { loadAdapters, runLoops } from "./orchestrator.js";
const store = new Store();
const loaded = await loadAdapters(store);
process.env.CONFIGURATION_HASH = loaded.cfgHash;
process.env.APPROVED_CONTRACT_TARGET = loaded.contract.path;
const server = startServer(store);
server.listen(
  Number(process.env.PORT ?? 3000),
  process.env.HOST ?? "127.0.0.1",
);
const abort = new AbortController();
void runLoops(
  store,
  loaded.gh,
  process.env.ALLOWED_REPOSITORY ?? "",
  loaded.adapters,
  abort.signal,
);
process.on("SIGTERM", () => {
  abort.abort();
  server.close();
  void store.close();
});
process.on("SIGINT", () => {
  abort.abort();
  server.close();
  void store.close();
});
