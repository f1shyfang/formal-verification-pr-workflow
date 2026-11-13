import { createHash } from "node:crypto";
import { z } from "zod";
export const VERSION = "1" as const;
export const decimal = z
  .string()
  .regex(/^(0|-?[1-9][0-9]*)$/)
  .max(100);
export type Sort = "bigint" | "boolean";
export type Expr =
  | { op: "int"; value: string }
  | { op: "bool"; value: boolean }
  | { op: "var"; name: string }
  | { op: "neg" | "not"; args: [Expr] }
  | {
      op:
        "add" | "sub" | "lt" | "le" | "gt" | "ge" | "eq" | "ne" | "and" | "or";
      args: [Expr, Expr];
    }
  | { op: "ite"; args: [Expr, Expr, Expr] };
export const exprSchema: z.ZodType<Expr> = z.lazy(() =>
  z.union([
    z.object({ op: z.literal("int"), value: decimal }).strict(),
    z.object({ op: z.literal("bool"), value: z.boolean() }).strict(),
    z
      .object({
        op: z.literal("var"),
        name: z
          .string()
          .regex(/^[A-Za-z_][A-Za-z_0-9]*$/)
          .max(80),
      })
      .strict(),
    z
      .object({ op: z.enum(["neg", "not"]), args: z.tuple([exprSchema]) })
      .strict(),
    z
      .object({
        op: z.enum([
          "add",
          "sub",
          "lt",
          "le",
          "gt",
          "ge",
          "eq",
          "ne",
          "and",
          "or",
        ]),
        args: z.tuple([exprSchema, exprSchema]),
      })
      .strict(),
    z
      .object({
        op: z.literal("ite"),
        args: z.tuple([exprSchema, exprSchema, exprSchema]),
      })
      .strict(),
  ]),
);
export const contractSchema = z
  .object({
    schema_version: z.literal(VERSION),
    path: z.string().min(1).max(300),
    function: z.string().regex(/^[A-Za-z_][A-Za-z_0-9]*$/),
    parameters: z
      .array(
        z
          .object({
            name: z.string().regex(/^[A-Za-z_][A-Za-z_0-9]*$/),
            sort: z.enum(["bigint", "boolean"]),
            min: decimal.optional(),
            max: decimal.optional(),
          })
          .strict(),
      )
      .max(3),
    return_sort: z.enum(["bigint", "boolean"]),
    requires: exprSchema,
    ensures: exprSchema,
    approval: z
      .object({
        reference: z.string().min(1),
        approved_by: z.string().min(1),
        approved_at: z.string().datetime(),
      })
      .strict(),
  })
  .strict();
export type ApprovedContract = z.infer<typeof contractSchema>;
export interface RevisionIdentity {
  repository_id: number;
  head_repository_id: number;
  pr_number: number;
  base_sha: string;
  head_sha: string;
  merge_base_sha: string;
}
export interface SourceArtifact {
  media_type?: "image/png" | "image/jpeg";
  path: string;
  sha: string;
  content: string;
  hash: string;
  start_line: number;
  end_line: number;
  evidence_id: string;
}
export interface ContextManifest {
  included: {
    evidence_id: string;
    path: string;
    start_line: number;
    end_line: number;
  }[];
  omissions: string[];
  coverage: "complete_within_scope" | "incomplete";
}
export interface ReviewSnapshot {
  schema_version: "1";
  identity: RevisionIdentity;
  title: string;
  state: string;
  repository: string;
  head_repository: string;
  sources: SourceArtifact[];
  baseline_sources: SourceArtifact[];
  diff: string;
  context: ContextManifest;
  changed_lines: { path: string; line: number }[];
  ci?: { sha: string; url: string; attempt: number }[];
}
export interface Finding {
  category: string;
  severity: "low" | "medium" | "high";
  path: string;
  line: number;
  trigger: string;
  expected: string;
  actual: string;
  explanation: string;
  evidence_ids: string[];
}
export interface AIReviewResult {
  coverage?: {
    files: number;
    changed_lines: number;
    batches: number;
    completed_batches: number;
  };
  status: "complete" | "incomplete" | "failed" | "disabled";
  findings: Finding[];
  omissions: string[];
  model_id: string;
  prompt_hash: string;
  input_tokens: number | null;
  output_tokens: number | null;
  duration_ms: number;
  cost_usd: number | null;
  reason?: string;
}
export interface VerificationResult {
  schema_version: "1";
  status:
    | "verified"
    | "violated"
    | "inconclusive"
    | "unsupported"
    | "invalid_contract"
    | "error";
  source_hash: string;
  source_sha: string;
  path: string;
  function: string;
  contract_hash: string;
  assumptions: unknown;
  property: Expr;
  translator_version: string;
  solver_version: string;
  solver_result: "sat" | "unsat" | "unknown" | "not_run";
  counterexample?: Record<string, string>;
  replay: {
    status: "confirmed" | "unavailable" | "mismatch" | "not_needed";
    expected?: string;
    actual?: string;
    reason?: string;
  };
  duration_ms: number;
  reason?: string;
  query?: string;
  query_hash?: string;
}
export interface ExplanationResult {
  status: "complete" | "failed" | "disabled";
  text: string;
  reason?: string;
  input_tokens: number | null;
  output_tokens: number | null;
  duration_ms: number;
  cost_usd: number | null;
}
export interface ReviewBundle {
  ai_provider?: "cerebras" | "openai";
  schema_version: "1";
  id: string;
  snapshot: ReviewSnapshot;
  contract: ApprovedContract;
  contract_hash: string;
  baseline_sha: string;
  baseline: VerificationResult;
  verification: VerificationResult;
  ai_review: AIReviewResult;
  explanation: ExplanationResult;
  regression: "regression" | "pre_existing" | "holds_within_scope" | "unknown";
  execution: "queued" | "running" | "completed" | "failed";
  freshness: "current_as_of_check" | "superseded";
  last_checked_at: string;
  publication:
    | "not_requested"
    | "pending"
    | "published"
    | "uncertain"
    | "failed"
    | "suppressed";
  created_at: string;
  limitations: string[];
}
export function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  return (
    "{" +
    Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => JSON.stringify(k) + ":" + canonical(v))
      .join(",") +
    "}"
  );
}
export const hash = (v: unknown): string =>
  createHash("sha256")
    .update(typeof v === "string" ? v : canonical(v))
    .digest("hex");
export const reviewKey = (i: RevisionIdentity, configuration_hash: string) =>
  hash({
    repository_id: i.repository_id,
    pr_number: i.pr_number,
    base_sha: i.base_sha,
    head_sha: i.head_sha,
    configuration_hash,
  });
export function classify(
  baseline: VerificationResult,
  head: VerificationResult,
): ReviewBundle["regression"] {
  if (head.status === "verified") return "holds_within_scope";
  if (head.status === "violated" && head.replay.status === "confirmed") {
    if (
      baseline.contract_hash !== head.contract_hash ||
      baseline.translator_version !== head.translator_version ||
      baseline.solver_version !== head.solver_version
    )
      return "unknown";
    if (baseline.status === "verified") return "regression";
    if (
      baseline.status === "violated" &&
      baseline.replay.status === "confirmed"
    )
      return "pre_existing";
  }
  return "unknown";
}

/** Reject cyclic or overlarge input before recursive runtime schemas are traversed. */
export function boundedJSON(
  value: unknown,
  maxNodes = 5000,
  maxDepth = 40,
): boolean {
  const seen = new Set<object>();
  const stack: { value: unknown; depth: number }[] = [{ value, depth: 0 }];
  let n = 0;
  while (stack.length) {
    const { value: v, depth } = stack.pop()!;
    if (++n > maxNodes || depth > maxDepth) return false;
    if (v && typeof v === "object") {
      if (seen.has(v as object)) return false;
      seen.add(v as object);
      for (const item of Array.isArray(v) ? v : Object.values(v as object))
        stack.push({ value: item, depth: depth + 1 });
    }
  }
  return true;
}
const shaSchema = z.string().regex(/^[a-f0-9]{40}$/);
export const revisionSchema = z
  .object({
    repository_id: z.number().int().positive(),
    head_repository_id: z.number().int().positive(),
    pr_number: z.number().int().positive(),
    base_sha: shaSchema,
    head_sha: shaSchema,
    merge_base_sha: shaSchema,
  })
  .strict();
export const sourceSchema = z
  .object({
    path: z.string().min(1).max(300),
    sha: shaSchema,
    content: z.string().max(200000),
    hash: z.string().regex(/^[a-f0-9]{64}$/),
    start_line: z.number().int().positive(),
    end_line: z.number().int().positive(),
    evidence_id: z.string().min(1).max(100),
  })
  .strict()
  .refine((x) => x.end_line >= x.start_line, "invalid source range")
  .refine((x) => hash(x.content) === x.hash, "source hash mismatch");
export function parseApprovedContract(value: unknown): ApprovedContract {
  if (!boundedJSON(value, 1000, 35))
    throw new Error("contract complexity exceeds supported limits");
  const c = contractSchema.parse(value);
  const names = new Set<string>();
  for (const p of c.parameters) {
    if (p.name === "result" || names.has(p.name))
      throw new Error("reserved or duplicate parameter");
    names.add(p.name);
    if (
      p.sort === "bigint" &&
      (p.min === undefined ||
        p.max === undefined ||
        BigInt(p.min) > BigInt(p.max))
    )
      throw new Error("bigint parameter requires ordered explicit bounds");
    if (p.sort === "boolean" && (p.min !== undefined || p.max !== undefined))
      throw new Error("boolean parameter cannot have integer bounds");
  }
  if (c.path.startsWith("/") || c.path.split("/").some((x) => x === ".." || !x))
    throw new Error("contract path must be repository-relative");
  return c;
}
