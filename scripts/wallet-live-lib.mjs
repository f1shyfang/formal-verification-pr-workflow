import {
  readFileSync,
  writeFileSync,
  renameSync,
  mkdirSync,
  existsSync,
} from "node:fs";
import { resolve, dirname } from "node:path";
export const repository = "f1shyfang/formal-verification-pr-workflow";
export const repositoryId = 1456470319;
export const baseBranch = "MichaelF/wallet-demo";
export const fixedSource =
  "export function remaining(balance: bigint, amount: bigint): bigint {\n  return balance - amount;\n}\n";
export const buggySource = fixedSource.replace(
  "balance - amount;",
  "balance - amount - 1n;",
);
export function atomicJSON(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  renameSync(temp, path);
}
export function runDirectory(root, id) {
  if (!/^[a-zA-Z0-9-]+$/.test(id)) throw Error("Invalid run ID");
  return resolve(root, "artifacts/wallet-live/runs", id);
}
export function readActive(root) {
  const pointer = resolve(root, "artifacts/wallet-live/active.json");
  if (!existsSync(pointer)) return null;
  const { id } = JSON.parse(readFileSync(pointer, "utf8"));
  return JSON.parse(
    readFileSync(resolve(runDirectory(root, id), "state.json"), "utf8"),
  );
}
export function validateEvidence(detail, state, phase) {
  const b = detail.bundle,
    sha = phase === "bug" ? state.bug_sha : state.fix_sha;
  if (
    !b ||
    b.snapshot.identity.head_sha !== sha ||
    Number(b.snapshot.identity.pr_number) !== state.pr_number ||
    Number(b.snapshot.identity.repository_id) !== repositoryId
  )
    throw Error(
      "Evidence does not match this run’s repository, PR and exact head",
    );
  if (
    b.contract_hash !== state.contract_hash ||
    b.baseline.status !== "verified"
  )
    throw Error("Approved contract changed or baseline did not verify");
  if (
    b.verification.status !== (phase === "bug" ? "violated" : "verified") ||
    (phase === "bug" && b.verification.replay.status !== "confirmed")
  )
    throw Error(
      `Unexpected ${phase} outcome: ${b.verification.status}, replay ${b.verification.replay.status}`,
    );
  if (detail.review.publication !== "published")
    throw Error("Advisory publication is not confirmed");
  return {
    observed_at: new Date().toISOString(),
    pr_url: state.pr_url,
    review_id: detail.review.id,
    publication: detail.review.publication,
    bundle: b,
  };
}
