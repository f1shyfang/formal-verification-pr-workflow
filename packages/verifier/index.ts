import ts from "typescript";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { homedir } from "node:os";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import {
  contractSchema,
  sourceSchema,
  parseApprovedContract,
  boundedJSON,
  hash,
  type ApprovedContract,
  type Expr,
  type SourceArtifact,
  type VerificationResult,
} from "../contracts/index.js";

export interface VerifyLimits {
  solverTimeoutMs?: number;
  solverProcessTimeoutMs?: number;
  maxSolverMemoryMb?: number;
  replayTimeoutMs?: number;
  maxSourceBytes?: number;
  maxLiteralDigits?: number;
  maxNodes?: number;
  maxDepth?: number;
}
const translator = "strict-ts-bigint-1";
const sha = (x: string) => createHash("sha256").update(x).digest("hex");
type Sort = "bigint" | "boolean";
class Unsupported extends Error {}

function parse(
  source: SourceArtifact,
  c: ApprovedContract,
  l: Required<VerifyLimits>,
) {
  if (Buffer.byteLength(source.content) > l.maxSourceBytes)
    throw new Unsupported("source exceeds byte limit");
  const sf = ts.createSourceFile(
    source.path,
    source.content,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  if ((sf as any).parseDiagnostics.length)
    throw new Unsupported("malformed TypeScript");
  if (sf.statements.some((s) => !ts.isFunctionDeclaration(s)))
    throw new Unsupported("unsupported top-level syntax");
  const all = sf.statements.filter(ts.isFunctionDeclaration),
    f = all.find((x) => x.name?.text === c.function);
  if (!f) throw new Unsupported("missing selected function");
  if (all.length !== 1)
    throw new Unsupported("module must contain exactly one function");
  if (
    f.asteriskToken ||
    !f.body ||
    !f.type ||
    f.typeParameters ||
    f.parameters.length > 3 ||
    f.modifiers?.some((m) => m.kind !== ts.SyntaxKind.ExportKeyword)
  )
    throw new Unsupported("unsupported function declaration");
  const sort = (t: ts.TypeNode): Sort =>
    t.kind === ts.SyntaxKind.BigIntKeyword
      ? "bigint"
      : t.kind === ts.SyntaxKind.BooleanKeyword
        ? "boolean"
        : (() => {
            throw new Unsupported(
              "only bigint and boolean types are supported",
            );
          })();
  const vars = new Map<string, Sort>();
  for (const p of f.parameters) {
    if (
      !p.type ||
      !ts.isIdentifier(p.name) ||
      p.initializer ||
      p.questionToken ||
      p.dotDotDotToken ||
      p.modifiers?.length
    )
      throw new Unsupported("unsupported parameter");
    const name = p.name.text;
    if (name === "result") throw new Unsupported("result is reserved");
    if (vars.has(name)) throw new Unsupported("duplicate parameter");
    vars.set(name, sort(p.type));
  }
  const ret = sort(f.type);
  if (
    f.body.statements.length !== 1 ||
    !ts.isReturnStatement(f.body.statements[0]) ||
    !f.body.statements[0].expression
  )
    throw new Unsupported("body must contain one return expression");
  let count = 0;
  const cv = (n: ts.Expression, d = 0): { ir: Expr; s: Sort } => {
    if (++count > l.maxNodes || d > l.maxDepth)
      throw new Unsupported("expression complexity limit exceeded");
    if (ts.isParenthesizedExpression(n)) return cv(n.expression, d + 1);
    if (ts.isIdentifier(n)) {
      const s = vars.get(n.text);
      if (!s) throw new Unsupported(`unknown identifier ${n.text}`);
      return { ir: { op: "var", name: n.text }, s };
    }
    if (ts.isBigIntLiteral(n)) {
      if (!/^(0|[1-9][0-9]*)n$/.test(n.getText(sf)))
        throw new Unsupported("only decimal bigint literals are supported");
      const v = n.text.slice(0, -1);
      if (v.length > l.maxLiteralDigits)
        throw new Unsupported("bigint literal too long");
      return { ir: { op: "int", value: BigInt(v).toString() }, s: "bigint" };
    }
    if (
      n.kind === ts.SyntaxKind.TrueKeyword ||
      n.kind === ts.SyntaxKind.FalseKeyword
    )
      return {
        ir: { op: "bool", value: n.kind === ts.SyntaxKind.TrueKeyword },
        s: "boolean",
      };
    if (ts.isPrefixUnaryExpression(n)) {
      const a = cv(n.operand, d + 1);
      if (n.operator === ts.SyntaxKind.MinusToken && a.s === "bigint")
        return { ir: { op: "neg", args: [a.ir] }, s: "bigint" };
      if (n.operator === ts.SyntaxKind.ExclamationToken && a.s === "boolean")
        return { ir: { op: "not", args: [a.ir] }, s: "boolean" };
      throw new Unsupported("unsupported unary operator/sort");
    }
    if (ts.isConditionalExpression(n)) {
      const q = cv(n.condition, d + 1),
        a = cv(n.whenTrue, d + 1),
        b = cv(n.whenFalse, d + 1);
      if (q.s !== "boolean" || a.s !== b.s)
        throw new Unsupported("conditional sort mismatch");
      return { ir: { op: "ite", args: [q.ir, a.ir, b.ir] }, s: a.s };
    }
    if (ts.isBinaryExpression(n)) {
      const a = cv(n.left, d + 1),
        b = cv(n.right, d + 1),
        k = n.operatorToken.kind;
      const m = new Map<number, Expr["op"]>([
        [ts.SyntaxKind.PlusToken, "add"],
        [ts.SyntaxKind.MinusToken, "sub"],
        [ts.SyntaxKind.LessThanToken, "lt"],
        [ts.SyntaxKind.LessThanEqualsToken, "le"],
        [ts.SyntaxKind.GreaterThanToken, "gt"],
        [ts.SyntaxKind.GreaterThanEqualsToken, "ge"],
        [ts.SyntaxKind.EqualsEqualsEqualsToken, "eq"],
        [ts.SyntaxKind.ExclamationEqualsEqualsToken, "ne"],
        [ts.SyntaxKind.AmpersandAmpersandToken, "and"],
        [ts.SyntaxKind.BarBarToken, "or"],
      ]);
      const o = m.get(k);
      if (!o) throw new Unsupported("unsupported binary operator");
      const ar = o === "add" || o === "sub",
        cmp = ["lt", "le", "gt", "ge"].includes(o),
        logic = o === "and" || o === "or";
      if (
        ((ar || cmp) && (a.s !== "bigint" || b.s !== "bigint")) ||
        (logic && (a.s !== "boolean" || b.s !== "boolean")) ||
        (["eq", "ne"].includes(o) && a.s !== b.s)
      )
        throw new Unsupported("expression sort mismatch");
      return {
        ir: { op: o, args: [a.ir, b.ir] } as Expr,
        s: ar ? "bigint" : "boolean",
      };
    }
    throw new Unsupported(`unsupported expression ${ts.SyntaxKind[n.kind]}`);
  };
  const body = cv(f.body.statements[0]!.expression!);
  if (body.s !== ret) throw new Unsupported("return expression type mismatch");
  if (
    c.parameters.length !== vars.size ||
    c.parameters.some((p) => vars.get(p.name) !== p.sort) ||
    c.return_sort !== ret
  )
    throw new Unsupported("contract function signature mismatch");
  return { vars, body: body.ir };
}
function concrete(
  e: Expr,
  env: Record<string, bigint | boolean>,
): bigint | boolean {
  const a = ("args" in e ? e.args : undefined) as Expr[] | undefined;
  switch (e.op) {
    case "int":
      return BigInt(e.value);
    case "bool":
      return e.value;
    case "var":
      if (!Object.hasOwn(env, e.name)) throw Error(`unknown var ${e.name}`);
      return env[e.name]!;
    case "neg":
      return -(concrete(a![0]!, env) as bigint);
    case "not":
      return !(concrete(a![0]!, env) as boolean);
    case "ite":
      return concrete(a![0]!, env)
        ? concrete(a![1]!, env)
        : concrete(a![2]!, env);
    default: {
      const x = concrete(a![0]!, env),
        y = concrete(a![1]!, env);
      switch (e.op) {
        case "add":
          return (x as bigint) + (y as bigint);
        case "sub":
          return (x as bigint) - (y as bigint);
        case "lt":
          return (x as bigint) < (y as bigint);
        case "le":
          return (x as bigint) <= (y as bigint);
        case "gt":
          return (x as bigint) > (y as bigint);
        case "ge":
          return (x as bigint) >= (y as bigint);
        case "eq":
          return x === y;
        case "ne":
          return x !== y;
        case "and":
          return Boolean(x) && Boolean(y);
        case "or":
          return Boolean(x) || Boolean(y);
      }
    }
  }
}
export function checkCounterexample(
  contract: ApprovedContract,
  env: Record<string, bigint | boolean>,
  result: bigint | boolean,
): boolean {
  const bounded = contract.parameters.every(
    (p) =>
      Object.hasOwn(env, p.name) &&
      (p.sort === "boolean"
        ? typeof env[p.name] === "boolean"
        : typeof env[p.name] === "bigint" &&
          (env[p.name] as bigint) >= BigInt(p.min!) &&
          (env[p.name] as bigint) <= BigInt(p.max!)),
  );
  return (
    bounded &&
    concrete(contract.requires, env) === true &&
    concrete(contract.ensures, { ...env, result }) === false
  );
}
export function validateReplay(
  expected: bigint | boolean,
  result: { value: string } | { reason: string },
): {
  status: "confirmed" | "mismatch" | "unavailable";
  expected: string;
  actual?: string;
  reason?: string;
} {
  const value = String(expected);
  if ("reason" in result)
    return { status: "unavailable", expected: value, reason: result.reason };
  if (result.value !== value)
    return {
      status: "mismatch",
      expected: value,
      actual: result.value,
      reason: "sandboxed source replay differed from translated expression",
    };
  return { status: "confirmed", expected: value, actual: result.value };
}
async function sandboxReplay(
  source: string,
  name: string,
  params: [string, Sort][],
  input: Record<string, string>,
  timeout: number,
): Promise<{ value: string } | { reason: string }> {
  if (process.platform !== "darwin")
    return { reason: "sandbox-exec replay requires macOS" };
  const tsPath = createRequire(import.meta.url).resolve("typescript"),
    tsRoot = dirname(tsPath),
    runtime = process.execPath,
    nodeRoot = dirname(dirname(runtime)),
    home = homedir();
  const code = `const fs=require('node:fs'),ts=require(${JSON.stringify(tsPath)}),x=JSON.parse(fs.readFileSync(0,'utf8'));const js=ts.transpileModule(x.source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText;const f=new Function(js+';return '+x.name)();const a=x.params.map(([n,s])=>s==='bigint'?BigInt(x.input[n]):x.input[n]==='true');const r=f(...a);process.stdout.write(typeof r==='bigint'?r.toString():String(r));`;
  const profile = `(version 1)(deny default)(allow process*)(allow file-read*)(deny file-read* (subpath ${JSON.stringify(home)}))(allow file-read-metadata (subpath ${JSON.stringify(home)}))(allow file-read* (subpath ${JSON.stringify(tsRoot)}))(allow file-read* (subpath ${JSON.stringify(nodeRoot)}))(allow file-read* (subpath ${JSON.stringify("/System")}))(allow file-read* (subpath ${JSON.stringify("/usr")}))(allow file-read* (subpath ${JSON.stringify("/dev")}))(allow sysctl-read)(deny file-write*)(deny network*)`;
  return new Promise((resolveResult) => {
    const child = spawn(
      "/usr/bin/sandbox-exec",
      ["-p", profile, process.execPath, "--max-old-space-size=128", "-e", code],
      {
        stdio: ["pipe", "pipe", "pipe"],
        env: { PATH: process.env.PATH ?? "" },
      },
    );
    let out = "",
      err = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeout);
    child.stdout.setEncoding("utf8").on("data", (v) => (out += v));
    child.stderr.setEncoding("utf8").on("data", (v) => (err += v));
    child.on("close", (status) => {
      clearTimeout(timer);
      resolveResult(
        status === 0
          ? { value: out }
          : { reason: `sandbox replay failed: ${err.slice(-500)}` },
      );
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      resolveResult({ reason: `sandbox replay unavailable: ${e.message}` });
    });
    child.stdin.end(JSON.stringify({ source, name, params, input }));
  });
}
export async function verifyFunction(
  source: SourceArtifact,
  contract: ApprovedContract,
  limits: VerifyLimits = {},
): Promise<VerificationResult> {
  const l = {
    solverTimeoutMs: 5000,
    // Includes cold Z3/TypeScript startup and both bounded solver checks.
    solverProcessTimeoutMs: 30000,
    replayTimeoutMs: 1000,
    maxSolverMemoryMb: 512,
    maxSourceBytes: 100000,
    maxLiteralDigits: 80,
    maxNodes: 200,
    maxDepth: 30,
    ...limits,
  };
  const started = Date.now(),
    sourceWithinLimit =
      typeof source?.content === "string" &&
      Buffer.byteLength(source.content) <= l.maxSourceBytes,
    actualSourceHash = sourceWithinLimit ? sha(source.content) : "";
  const base = {
    schema_version: "1" as const,
    source_hash: actualSourceHash,
    source_sha: source?.sha ?? "",
    path: source?.path ?? "",
    function: contract?.function ?? "",
    contract_hash: "",
    assumptions: {},
    property: { op: "bool", value: false } as Expr,
    translator_version: translator,
    solver_version: "z3-solver 4.15.4",
    solver_result: "not_run" as const,
    replay: { status: "not_needed" as const },
    duration_ms: 0,
  };
  try {
    if (!boundedJSON(contract, 1000, 35))
      return {
        ...base,
        status: "invalid_contract",
        reason: "contract complexity exceeds supported limits",
        duration_ms: Date.now() - started,
      };
    let checked: ApprovedContract;
    try {
      checked = parseApprovedContract(contract);
    } catch (e) {
      return {
        ...base,
        status: "invalid_contract",
        reason: e instanceof Error ? e.message : "invalid approved contract",
        duration_ms: Date.now() - started,
      };
    }
    const trustedContractHash = hash(checked);
    Object.assign(base, {
      contract_hash: trustedContractHash,
      assumptions: {
        parameters: checked.parameters,
        requires: checked.requires,
      },
      property: checked.ensures,
    });
    contract = checked;
    if (!contractSchema.safeParse(contract).success)
      return {
        ...base,
        status: "invalid_contract",
        reason: "contract schema validation failed",
        duration_ms: Date.now() - started,
      };
    if (!sourceWithinLimit) throw new Unsupported("source exceeds byte limit");
    if (!sourceSchema.safeParse(source).success)
      throw new Unsupported("source artifact schema/hash validation failed");
    if (Buffer.byteLength(source.content) > l.maxSourceBytes)
      throw new Unsupported("source exceeds byte limit");
    if (source.hash !== actualSourceHash)
      throw new Unsupported("source artifact hash does not match content");
    if (source.path !== contract.path)
      throw new Unsupported("source path mismatch");
    const { vars, body } = parse(source, contract, l);
    const types = new Map(vars);
    const check = (e: Expr, allowResult: boolean): Sort => {
      switch (e.op) {
        case "int":
          BigInt(e.value);
          return "bigint";
        case "bool":
          return "boolean";
        case "var":
          if (e.name === "result") {
            if (!allowResult)
              throw new Unsupported("requires cannot reference result");
            return contract.return_sort;
          }
          if (!types.has(e.name))
            throw new Unsupported(`unknown contract variable ${e.name}`);
          return types.get(e.name)!;
        case "neg":
          if (check(e.args[0], allowResult) !== "bigint")
            throw new Unsupported("neg sort mismatch");
          return "bigint";
        case "not":
          if (check(e.args[0], allowResult) !== "boolean")
            throw new Unsupported("not sort mismatch");
          return "boolean";
        case "ite":
          if (check(e.args[0], allowResult) !== "boolean")
            throw new Unsupported("ite condition mismatch");
          {
            const a = check(e.args[1], allowResult),
              b = check(e.args[2], allowResult);
            if (a !== b) throw new Unsupported("ite branches mismatch");
            return a;
          }
        default: {
          const a = check(e.args[0], allowResult),
            b = check(e.args[1], allowResult);
          if (
            (["add", "sub", "lt", "le", "gt", "ge"].includes(e.op) &&
              (a !== "bigint" || b !== "bigint")) ||
            (["and", "or"].includes(e.op) &&
              (a !== "boolean" || b !== "boolean")) ||
            (["eq", "ne"].includes(e.op) && a !== b)
          )
            throw new Unsupported("contract sort mismatch");
          return ["lt", "le", "gt", "ge", "eq", "ne", "and", "or"].includes(
            e.op,
          )
            ? "boolean"
            : "bigint";
        }
      }
    };
    try {
      if (
        check(contract.requires, false) !== "boolean" ||
        check(contract.ensures, true) !== "boolean"
      )
        throw new Error("contract expressions must be boolean");
    } catch (e) {
      return {
        ...base,
        status: "invalid_contract",
        reason: e instanceof Error ? e.message : "invalid contract expression",
        duration_ms: Date.now() - started,
      };
    }
    const worker = resolve(
      dirname(fileURLToPath(import.meta.url)),
      "solver-worker.ts",
    );
    const payload = JSON.stringify({
      vars: [...vars],
      body,
      requires: contract.requires,
      ensures: contract.ensures,
      bounds: contract.parameters,
      timeout: l.solverTimeoutMs,
    });
    const outcome = await new Promise<any>((resolveResult, reject) => {
      const child = spawn(
        process.execPath,
        ["--max-old-space-size=512", "--import", "tsx", worker],
        {
          stdio: ["pipe", "pipe", "pipe"],
          env: { PATH: process.env.PATH ?? "", NODE_ENV: "production" },
        },
      );
      let out = "",
        err = "";
      let settled = false;
      const finish = (e?: Error, v?: any) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearInterval(memoryPoll);
        if (e) reject(e);
        else resolveResult(v);
      };
      const timer = setTimeout(
        () => {
          child.kill("SIGKILL");
          finish(new Error("solver child timed out"));
        },
        Math.max(1, l.solverProcessTimeoutMs),
      );
      const memoryPoll = setInterval(() => {
        if (!child.pid) return;
        const rss = spawnSync("ps", ["-o", "rss=", "-p", String(child.pid)], {
          encoding: "utf8",
          timeout: 500,
        });
        const mb = Number((rss.stdout ?? "").trim()) / 1024;
        if (Number.isFinite(mb) && mb > l.maxSolverMemoryMb) {
          child.kill("SIGKILL");
          finish(new Error("solver child exceeded memory limit"));
        }
      }, 100);
      child.stdout.setEncoding("utf8").on("data", (x) => (out += x));
      child.stderr.setEncoding("utf8").on("data", (x) => (err += x));
      child.on("error", (e) => finish(e));
      child.on("close", (code) => {
        if (code !== 0)
          finish(new Error(`solver child failed: ${err.slice(-1000)}`));
        else {
          try {
            finish(undefined, JSON.parse(out));
          } catch {
            finish(new Error("solver child returned invalid output"));
          }
        }
      });
      child.stdin.end(payload);
    });
    const duration_ms = Date.now() - started;
    if (outcome.assumptions === "unsat")
      return {
        ...base,
        status: "invalid_contract",
        solver_result: "unsat",
        reason: "assumptions are contradictory",
        duration_ms,
        query: outcome.query,
        query_hash: sha(outcome.query),
      };
    if (outcome.assumptions === "unknown" || outcome.result === "unknown")
      return {
        ...base,
        status: "inconclusive",
        solver_result: "unknown",
        reason: outcome.reason ?? "solver timed out or returned unknown",
        duration_ms,
        query: outcome.query,
        query_hash: outcome.query ? sha(outcome.query) : undefined,
      };
    if (outcome.result === "unsat")
      return {
        ...base,
        status: "verified",
        solver_result: "unsat",
        duration_ms,
        query: outcome.query,
        query_hash: sha(outcome.query),
      };
    const counterexample = outcome.counterexample as Record<string, string>,
      env: Record<string, bigint | boolean> = Object.create(null);
    for (const [n, sort] of vars)
      env[n] =
        sort === "bigint"
          ? BigInt(counterexample[n]!)
          : counterexample[n] === "true";
    const actual = concrete(body, env),
      valid = checkCounterexample(contract, env, actual);
    if (!valid)
      return {
        ...base,
        status: "error",
        solver_result: "sat",
        counterexample,
        replay: {
          status: "mismatch",
          expected: "postcondition false",
          actual: String(actual),
          reason: "independent evaluator disagrees with solver",
        },
        duration_ms,
        query: outcome.query,
        query_hash: sha(outcome.query),
      };
    const replay = await sandboxReplay(
      source.content,
      contract.function,
      [...vars],
      counterexample,
      l.replayTimeoutMs,
    );
    const replayCheck = validateReplay(actual, replay);
    if (replayCheck.status === "unavailable")
      return {
        ...base,
        status: "violated",
        solver_result: "sat",
        counterexample,
        replay: {
          status: "unavailable",
          expected: replayCheck.expected,
          actual: String(actual),
          reason: replayCheck.reason,
        },
        duration_ms: Date.now() - started,
        query: outcome.query,
        query_hash: sha(outcome.query),
      };
    if (replayCheck.status === "mismatch")
      return {
        ...base,
        status: "error",
        solver_result: "sat",
        counterexample,
        replay: {
          status: "mismatch",
          expected: replayCheck.expected,
          actual: replayCheck.actual,
          reason: replayCheck.reason,
        },
        duration_ms: Date.now() - started,
        query: outcome.query,
        query_hash: sha(outcome.query),
      };
    return {
      ...base,
      status: "violated",
      solver_result: "sat",
      counterexample,
      replay: {
        status: "confirmed",
        expected: replayCheck.expected,
        actual: replayCheck.actual,
      },
      duration_ms: Date.now() - started,
      query: outcome.query,
      query_hash: sha(outcome.query),
    };
  } catch (e) {
    const reason = e instanceof Error ? e.message : "verification failed";
    return {
      ...base,
      status:
        e instanceof Unsupported
          ? "unsupported"
          : reason.includes("solver child timed out") ||
              reason.includes("solver child exceeded memory limit")
            ? "inconclusive"
            : "error",
      solver_result:
        reason.includes("solver child timed out") ||
        reason.includes("solver child exceeded memory limit")
          ? "unknown"
          : "not_run",
      reason,
      duration_ms: Date.now() - started,
    };
  }
}
