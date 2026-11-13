import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { validateReplay, verifyFunction } from "./index.js";
import {
  hash,
  type ApprovedContract,
  type SourceArtifact,
} from "../contracts/index.js";

const approval = {
  reference: "demo-approved-v1",
  approved_by: "demo",
  approved_at: "2026-01-01T00:00:00.000Z",
};
const source = (content: string): SourceArtifact => ({
  path: "balance.ts",
  sha: "a".repeat(40),
  content,
  hash: hash(content),
  start_line: 1,
  end_line: 3,
  evidence_id: "src",
});
const contract = (ensures: ApprovedContract["ensures"]): ApprovedContract => ({
  schema_version: "1",
  path: "balance.ts",
  function: "remaining",
  parameters: [
    { name: "balance", sort: "bigint", min: "0", max: "1000000" },
    { name: "amount", sort: "bigint", min: "0", max: "1000000" },
  ],
  return_sort: "bigint",
  requires: {
    op: "le",
    args: [
      { op: "var", name: "amount" },
      { op: "var", name: "balance" },
    ],
  },
  ensures,
  approval,
});
const result = { op: "var", name: "result" } as const;
test("proves correct remaining implementation and finds an actual solver counterexample for the bug", async () => {
  const good = await verifyFunction(
    source(
      "function remaining(balance: bigint, amount: bigint): bigint { return balance - amount; }",
    ),
    contract({
      op: "eq",
      args: [
        result,
        {
          op: "sub",
          args: [
            { op: "var", name: "balance" },
            { op: "var", name: "amount" },
          ],
        },
      ],
    }),
  );
  assert.equal(good.status, "verified");
  const bad = await verifyFunction(
    source(
      "function remaining(balance: bigint, amount: bigint): bigint { return amount < balance ? balance - amount : balance; }",
    ),
    contract({
      op: "eq",
      args: [
        result,
        {
          op: "sub",
          args: [
            { op: "var", name: "balance" },
            { op: "var", name: "amount" },
          ],
        },
      ],
    }),
  );
  assert.equal(bad.status, "violated");
  assert.equal(bad.solver_result, "sat");
  assert.equal(bad.replay.status, "confirmed");
  assert.equal(bad.counterexample?.amount, bad.counterexample?.balance);
});
test("macOS sandbox denies filesystem writes and network access", () => {
  if (process.platform !== "darwin") return;
  const home = homedir(),
    nodeRoot = process.execPath.split("/").slice(0, -2).join("/"),
    tsRoot = `${process.cwd()}/node_modules/typescript`;
  const profile = `(version 1)(deny default)(allow process*)(allow file-read*)(deny file-read* (subpath ${JSON.stringify(home)}))(allow file-read-metadata (subpath ${JSON.stringify(home)}))(allow file-read* (subpath ${JSON.stringify(nodeRoot)}))(allow file-read* (subpath ${JSON.stringify(tsRoot)}))(allow file-read* (subpath "/System"))(allow file-read* (subpath "/usr"))(allow file-read* (subpath "/dev"))(allow sysctl-read)(deny file-write*)(deny network*)`,
    target = "/tmp/verifier-sandbox-denial-test",
    secret = `${home}/verifier-private-sentinel-${process.pid}`;
  if (existsSync(target)) unlinkSync(target);
  writeFileSync(secret, "private");
  const write = spawnSync(
    "/usr/bin/sandbox-exec",
    [
      "-p",
      profile,
      process.execPath,
      "-e",
      `require('node:fs').writeFileSync(${JSON.stringify(target)},'escaped')`,
    ],
    { encoding: "utf8" },
  );
  assert.notEqual(write.status, 0);
  assert.equal(existsSync(target), false);
  const read = spawnSync(
    "/usr/bin/sandbox-exec",
    [
      "-p",
      profile,
      process.execPath,
      "-e",
      `require('node:fs').readFileSync(${JSON.stringify(secret)})`,
    ],
    { encoding: "utf8" },
  );
  assert.notEqual(read.status, 0);
  unlinkSync(secret);
  const network = spawnSync(
    "/usr/bin/sandbox-exec",
    [
      "-p",
      profile,
      process.execPath,
      "-e",
      "require('node:net').connect(9,'127.0.0.1').on('error',e=>process.exit(e.code==='EPERM'?0:1))",
    ],
    { encoding: "utf8", timeout: 2000 },
  );
  assert.equal(network.status, 0, network.stderr);
});
test("fails closed on unsupported syntax, mixed sorts, and contradictory assumptions", async () => {
  const c = contract({ op: "bool", value: true });
  assert.equal(
    (
      await verifyFunction(
        source(
          "function remaining(balance: bigint, amount: bigint): bigint { return foo(balance); }",
        ),
        c,
      )
    ).status,
    "unsupported",
  );
  assert.equal(
    (
      await verifyFunction(
        source(
          "function remaining(balance: bigint, amount: bigint): bigint { const x = balance; return x; }",
        ),
        c,
      )
    ).status,
    "unsupported",
  );
  const impossible = {
    ...c,
    requires: {
      op: "and",
      args: [
        {
          op: "lt",
          args: [
            { op: "var", name: "balance" },
            { op: "int", value: "0" },
          ],
        },
        {
          op: "ge",
          args: [
            { op: "var", name: "balance" },
            { op: "int", value: "0" },
          ],
        },
      ],
    },
  } as ApprovedContract;
  assert.equal(
    (
      await verifyFunction(
        source(
          "function remaining(balance: bigint, amount: bigint): bigint { return balance; }",
        ),
        impossible,
      )
    ).status,
    "invalid_contract",
  );
});
test("handles bigint counterexamples beyond Number safe precision exactly", async () => {
  const c: ApprovedContract = {
    ...contract({ op: "eq", args: [result, { op: "int", value: "0" }] }),
    parameters: [
      {
        name: "balance",
        sort: "bigint" as const,
        min: "9007199254740993",
        max: "9007199254740993",
      },
      { name: "amount", sort: "bigint" as const, min: "0", max: "0" },
    ],
    requires: { op: "bool", value: true },
  };
  const got = await verifyFunction(
    source(
      "function remaining(balance: bigint, amount: bigint): bigint { return balance - 1n; }",
    ),
    c,
  );
  assert.equal(got.status, "violated");
  assert.equal(got.counterexample?.balance, "9007199254740993");
});
test("supports Boolean input, nested conditionals, negation, equality, and negative intermediates", async () => {
  const c: ApprovedContract = {
    schema_version: "1",
    path: "balance.ts",
    function: "remaining",
    parameters: [
      { name: "flag", sort: "boolean" },
      { name: "x", sort: "bigint", min: "-2", max: "2" },
    ],
    return_sort: "bigint",
    requires: { op: "bool", value: true },
    ensures: {
      op: "eq",
      args: [
        result,
        {
          op: "ite",
          args: [
            { op: "var", name: "flag" },
            {
              op: "ite",
              args: [
                {
                  op: "eq",
                  args: [
                    { op: "var", name: "x" },
                    { op: "int", value: "0" },
                  ],
                },
                { op: "neg", args: [{ op: "var", name: "x" }] },
                {
                  op: "sub",
                  args: [
                    { op: "int", value: "0" },
                    { op: "int", value: "1" },
                  ],
                },
              ],
            },
            { op: "var", name: "x" },
          ],
        },
      ],
    },
    approval,
  };
  const got = await verifyFunction(
    source(
      "function remaining(flag: boolean, x: bigint): bigint { return flag ? (x === 0n ? -x : 0n - 1n) : x; }",
    ),
    c,
  );
  assert.equal(got.status, "verified");
});
test("rejects hexadecimal bigint and optional parameters, and reports a missing target", async () => {
  const c = contract({ op: "bool", value: true });
  assert.equal(
    (
      await verifyFunction(
        source(
          "function remaining(balance: bigint, amount: bigint): bigint { return 0x10n; }",
        ),
        c,
      )
    ).status,
    "unsupported",
  );
  assert.equal(
    (
      await verifyFunction(
        source(
          "function remaining(balance?: bigint, amount: bigint): bigint { return 0n; }",
        ),
        c,
      )
    ).status,
    "unsupported",
  );
  assert.equal(
    (
      await verifyFunction(
        source(
          "function other(balance: bigint, amount: bigint): bigint { return balance; }",
        ),
        c,
      )
    ).status,
    "unsupported",
  );
});
test("rejects the unsupported syntax matrix and returns inconclusive on a hard child timeout", async () => {
  const c = contract({ op: "bool", value: true });
  const rejected = [
    'import x from "x"; function remaining(balance: bigint, amount: bigint): bigint { return balance; }',
    "function remaining(balance: number, amount: bigint): bigint { return balance; }",
    "function remaining(balance: bigint, amount: bigint): bigint { return balance as bigint; }",
    "function remaining(balance: bigint, amount: bigint): bigint { return balance; const x = 0n; }",
    "function remaining(balance: bigint, amount: bigint): bigint { return balance + true; }",
    "function remaining(balance: bigint, amount: bigint): bigint { return missing; }",
    "function remaining(balance: bigint = 1n, amount: bigint): bigint { return balance; }",
    "function remaining(...balance: bigint[]): bigint { return 0n; }",
    "async function remaining(balance: bigint, amount: bigint): Promise<bigint> { return balance; }",
    "function* remaining(balance: bigint, amount: bigint): Generator<bigint> { return balance; }",
    "function remaining({balance}: {balance: bigint}, amount: bigint): bigint { return balance; }",
    "function remaining(balance: bigint, amount: bigint): bigint { return balance + ; }",
  ];
  for (const code of rejected)
    assert.equal(
      (await verifyFunction(source(code), c)).status,
      "unsupported",
      code,
    );
  const slow = await verifyFunction(
    source(
      "function remaining(balance: bigint, amount: bigint): bigint { return balance - amount; }",
    ),
    contract({
      op: "eq",
      args: [
        result,
        {
          op: "sub",
          args: [
            { op: "var", name: "balance" },
            { op: "var", name: "amount" },
          ],
        },
      ],
    }),
    { solverProcessTimeoutMs: 1 },
  );
  assert.equal(slow.status, "inconclusive");
  assert.equal(slow.solver_result, "unknown");
  const memory = await verifyFunction(
    source(
      "function remaining(balance: bigint, amount: bigint): bigint { return balance; }",
    ),
    c,
    { maxSolverMemoryMb: 1 },
  );
  assert.equal(memory.status, "inconclusive");
  const invalid = contract({ op: "var", name: "balance" } as any);
  assert.equal(
    (
      await verifyFunction(
        source(
          "function remaining(balance: bigint, amount: bigint): bigint { return balance; }",
        ),
        invalid,
      )
    ).status,
    "invalid_contract",
  );
  const cyclic: any = contract({ op: "bool", value: true });
  cyclic.requires.args = [cyclic.requires];
  assert.equal(
    (
      await verifyFunction(
        source(
          "function remaining(balance: bigint, amount: bigint): bigint { return balance; }",
        ),
        cyclic,
      )
    ).status,
    "invalid_contract",
  );
});
test("refuses a replay mismatch", () => {
  assert.deepEqual(validateReplay(7n, { value: "8" }), {
    status: "mismatch",
    expected: "7",
    actual: "8",
    reason: "sandboxed source replay differed from translated expression",
  });
});
test("differentially checks twelve accepted forms against concrete evaluation on small finite domains", async () => {
  const cases: [string, (x: bigint) => bigint][] = [
    ["x", (x) => x],
    ["x - 1n", (x) => x - 1n],
    ["x + 2n", (x) => x + 2n],
    ["x < 0n ? -x : x", (x) => (x < 0n ? -x : x)],
    ["-x", (x) => -x],
    ["0n - x", (x) => 0n - x],
    ["x === 0n ? 4n : x", (x) => (x === 0n ? 4n : x)],
    ["x <= 1n ? x + 1n : x", (x) => (x <= 1n ? x + 1n : x)],
    ["x < -1n ? -2n : x", (x) => (x < -1n ? -2n : x)],
    ["x > 1n ? 0n : x", (x) => (x > 1n ? 0n : x)],
    ["x >= -1n ? x - 1n : x", (x) => (x >= -1n ? x - 1n : x)],
    ["x < 0n ? x - 1n : x + 1n", (x) => (x < 0n ? x - 1n : x + 1n)],
  ];
  for (const [body, evaluate] of cases) {
    const obligation: ApprovedContract = {
      schema_version: "1",
      path: "balance.ts",
      function: "remaining",
      parameters: [{ name: "x", sort: "bigint", min: "-2", max: "2" }],
      return_sort: "bigint",
      requires: {
        op: "and",
        args: [
          {
            op: "ge",
            args: [
              { op: "var", name: "x" },
              { op: "int", value: "-2" },
            ],
          },
          {
            op: "le",
            args: [
              { op: "var", name: "x" },
              { op: "int", value: "2" },
            ],
          },
        ],
      },
      ensures: { op: "eq", args: [result, { op: "var", name: "x" }] },
      approval,
    };
    const got = await verifyFunction(
      source(`function remaining(x: bigint): bigint { return ${body}; }`),
      obligation,
    );
    const enumeratedHolds = [-2n, -1n, 0n, 1n, 2n].every(
      (x) => evaluate(x) === x,
    );
    assert.equal(got.status, enumeratedHolds ? "verified" : "violated", body);
    if (!enumeratedHolds) assert.equal(got.replay.status, "confirmed", body);
  }
});

test("independent counterexample validation checks bounds as well as requires and ensures", async () => {
  const { checkCounterexample } = await import("./index.js");
  const c = contract({ op: "eq", args: [result, { op: "int", value: "0" }] });
  assert.equal(checkCounterexample(c, { balance: 1n, amount: 1n }, 1n), true);
  assert.equal(
    checkCounterexample(c, { balance: -1n, amount: -1n }, 1n),
    false,
  );
  assert.equal(
    checkCounterexample(c, { balance: 1000001n, amount: 1n }, 1n),
    false,
  );
  assert.equal(checkCounterexample(c, { balance: 1n, amount: 2n }, 1n), false);
  assert.equal(checkCounterexample(c, { balance: 1n, amount: 1n }, 0n), false);
});

test("concurrent head and baseline checks allow cold startup separately from the solver check budget", async () => {
  const input = source(
    "function remaining(balance: bigint, amount: bigint): bigint { return balance - amount; }",
  );
  const approved = contract({
    op: "eq",
    args: [
      result,
      {
        op: "sub",
        args: [
          { op: "var", name: "balance" },
          { op: "var", name: "amount" },
        ],
      },
    ],
  });
  const results = await Promise.all(
    [0, 1].map(() =>
      verifyFunction(input, approved, { solverTimeoutMs: 1000 }),
    ),
  );
  for (const outcome of results)
    assert.equal(outcome.status, "verified", outcome.reason);
});
