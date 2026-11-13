import test from "node:test";
import assert from "node:assert/strict";
import { cents, money, purchaseInputs } from "./money.mjs";
import { createWalletServer } from "./server.mjs";
test("money parsing preserves exact cents and enforces contract inputs", () => {
  assert.equal(cents("0.29"), 29n);
  assert.equal(cents("10000.00"), 1000000n);
  assert.equal(money(-1n), "−$0.01");
  assert.deepEqual(purchaseInputs("10.00", "10.00"), [1000n, 1000n]);
  for (const input of ["-1", "1e2", "0.001", "10000.01", "NaN", ""])
    assert.throws(() => cents(input));
  assert.throws(() => purchaseInputs("1.00", "1.01"));
});
test("wallet serves the exact reviewed source and rejects unknown routes", async () => {
  const server = createWalletServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const response = await fetch(base + "/api/revisions");
    assert.equal(response.status, 200);
    const revisions = await response.json();
    assert.ok(revisions.length);
    for (const r of revisions) {
      const code = await (
        await fetch(`${base}/revision/${r.phase}.mjs`)
      ).text();
      const module = await import(
        "data:text/javascript;base64," + Buffer.from(code).toString("base64")
      );
      assert.equal(typeof module.remaining, "function");
      if (r.bundle?.verification.counterexample) {
        const c = r.bundle.verification.counterexample;
        assert.equal(
          String(module.remaining(BigInt(c.balance), BigInt(c.amount))),
          r.bundle.verification.replay.actual,
        );
      }
    }
    assert.equal((await fetch(base + "/revision/arbitrary.mjs")).status, 404);
    assert.equal(
      (await fetch(base + "/api/revisions", { method: "POST" })).status,
      405,
    );
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test("captured stages preserve the contract and the actual bug-to-fix outcome", async () => {
  const { readFile } = await import("node:fs/promises");
  const bug = JSON.parse(
    await readFile(
      new URL("../../docs/wallet/evidence/bug.json", import.meta.url),
    ),
  );
  const fix = JSON.parse(
    await readFile(
      new URL("../../docs/wallet/evidence/fix.json", import.meta.url),
    ),
  );
  assert.equal(bug.bundle.contract_hash, fix.bundle.contract_hash);
  assert.deepEqual(bug.bundle.contract, fix.bundle.contract);
  assert.notEqual(
    bug.bundle.snapshot.identity.head_sha,
    fix.bundle.snapshot.identity.head_sha,
  );
  assert.equal(bug.bundle.verification.status, "violated");
  assert.equal(bug.bundle.verification.replay.status, "confirmed");
  assert.equal(fix.bundle.verification.status, "verified");
  assert.equal(bug.bundle.baseline.status, "verified");
  assert.equal(fix.bundle.baseline.status, "verified");
});
