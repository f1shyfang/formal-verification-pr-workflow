import { init } from "z3-solver";
import type { Expr } from "../contracts/index.js";

type Request = {
  vars: [string, "bigint" | "boolean"][];
  body: Expr;
  requires: Expr;
  ensures: Expr;
  bounds: { name: string; min?: string; max?: string }[];
  timeout: number;
};
async function main() {
  let input = "";
  for await (const c of process.stdin) input += c;
  const req = JSON.parse(input) as Request;
  const z = await init(),
    Context: any = (z as any).Context,
    ctx = new Context("verify"),
    { Int, Bool, Solver } = ctx,
    v = new Map<string, any>();
  for (const [n, s] of req.vars)
    v.set(n, s === "bigint" ? Int.const(n) : Bool.const(n));
  const enc = (e: Expr): any => {
    const a = ("args" in e ? e.args : undefined) as Expr[] | undefined;
    switch (e.op) {
      case "int":
        return Int.val(e.value);
      case "bool":
        return Bool.val(e.value);
      case "var":
        return e.name === "result" ? enc(req.body) : v.get(e.name);
      case "neg":
        return enc(a![0]!).neg();
      case "not":
        return enc(a![0]!).not();
      case "ite":
        return ctx.If(enc(a![0]!), enc(a![1]!), enc(a![2]!));
      default: {
        const x = enc(a![0]!),
          y = enc(a![1]!);
        switch (e.op) {
          case "add":
            return x.add(y);
          case "sub":
            return x.sub(y);
          case "lt":
            return x.lt(y);
          case "le":
            return x.le(y);
          case "gt":
            return x.gt(y);
          case "ge":
            return x.ge(y);
          case "eq":
            return x.eq(y);
          case "ne":
            return x.neq(y);
          case "and":
            return x.and(y);
          case "or":
            return x.or(y);
        }
      }
    }
  };
  const s = new Solver();
  s.set("timeout", req.timeout);
  for (const b of req.bounds)
    if (b.min !== undefined && b.max !== undefined)
      s.add(v.get(b.name).ge(Int.val(b.min)), v.get(b.name).le(Int.val(b.max)));
  s.add(enc(req.requires));
  const q = s.toString();
  const assumptions = await s.check();
  if (assumptions === "unsat") {
    process.stdout.write(JSON.stringify({ assumptions, query: q }));
    return;
  }
  if (assumptions === "unknown") {
    process.stdout.write(JSON.stringify({ assumptions, query: q }));
    return;
  }
  const qBase = q;
  s.push();
  s.add(enc(req.ensures).not());
  const query = s.toString();
  const result = await s.check();
  if (result !== "sat") {
    process.stdout.write(JSON.stringify({ assumptions, result, query }));
    return;
  }
  const model = s.model(),
    counterexample: Record<string, string> = {};
  for (const [n, sort] of req.vars) {
    const value = model.eval(v.get(n), true);
    const text = value.toString();
    counterexample[n] =
      sort === "boolean"
        ? String(value)
        : text.startsWith("(- ") && text.endsWith(")")
          ? "-" + text.slice(3, -1)
          : text;
  }
  process.stdout.write(
    JSON.stringify({ assumptions, result, query, counterexample }),
  );
}
main().catch((e) => {
  process.stderr.write(String(e?.stack ?? e));
  process.exitCode = 1;
});
