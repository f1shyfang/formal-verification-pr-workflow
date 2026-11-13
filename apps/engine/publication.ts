import type { ReviewBundle } from "../../packages/contracts/index.js";
import { GitHubClient, currentPR } from "../../packages/github/index.js";
export const marker = "<!-- scoped-pr-verification -->";
function esc(input: string | undefined) {
  return (input ?? "")
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, "[external URL withheld]")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("@", "＠")
    .replace(/[\\`*_{}[\]()#+.!|>~\-]/g, "\\$&");
}
function code(value: unknown) {
  return (
    "`" +
    String(typeof value === "string" ? value : JSON.stringify(value))
      .replaceAll("`", "ˋ")
      .replaceAll("@", "＠")
      .replaceAll("\n", " ") +
    "`"
  );
}
export function renderPublication(b: ReviewBundle) {
  const v = b.verification,
    i = b.snapshot.identity;
  const status =
    v.status === "violated"
      ? v.replay.status === "confirmed"
        ? "confirmed scoped violation"
        : "encoded violation; source replay unconfirmed"
      : v.status;
  const repo = b.snapshot.head_repository;
  const citations = b.snapshot.sources
    .map((s) =>
      /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) &&
      /^[a-f0-9]{40}$/.test(s.sha)
        ? `[${esc(s.path)}:${s.start_line}](https://github.com/${repo}/blob/${s.sha}/${s.path.split("/").map(encodeURIComponent).join("/")}#L${s.start_line})`
        : esc(s.path),
    )
    .join(", ");
  const provider =
    b.ai_provider === "openai" ? "OpenAI testing adapter" : "Cerebras";
  const lines = [
    marker,
    `## Scoped verification: ${esc(status)}`,
    `Reviewed head: ${code(i.head_sha)}  \nTarget base: ${code(i.base_sha)}  \nMerge-base baseline: ${code(b.baseline_sha)}`,
    `Freshness checked: ${esc(b.last_checked_at)} · ${esc(b.freshness)}`,
    `Function: ${code(v.path + " / " + v.function)}  \nSource: ${citations || "unavailable"}`,
    `**Approved property:** ${code(v.property)}`,
    `**Assumptions:** ${code(v.assumptions)}`,
    `Contract hash: ${code(b.contract_hash)}  \nApproval: ${esc(b.contract.approval.reference)}`,
    `Solver: ${esc(v.solver_result)} · ${esc(v.solver_version)} · ${v.duration_ms} ms  \nTranslator: ${code(v.translator_version)}  \nBaseline: ${esc(b.baseline.status)} · attribution: ${esc(b.regression)}`,
  ];
  if (v.reason) lines.push(esc(v.reason));
  if (v.counterexample)
    lines.push(
      `**Solver-generated input:** ${code(v.counterexample)}\n\nReplay: ${esc(v.replay.status)} · translated output ${code(v.replay.expected ?? "unavailable")} · source replay output ${code(v.replay.actual ?? "unavailable")}${v.replay.reason ? "  \n" + esc(v.replay.reason) : ""}`,
    );
  if (v.status === "violated")
    lines.push(
      v.replay.status === "confirmed"
        ? "The approved postcondition is false for this input. Matching replay outputs confirm agreement between the translated function and source execution."
        : "The encoded postcondition is false for this input; source replay has not confirmed the violation.",
    );
  lines.push(
    `**AI review (${provider}):** ${esc(b.ai_review.status)} · model ${code(b.ai_review.model_id || "unconfigured")}`,
  );
  if (b.ai_review.reason) lines.push(esc(b.ai_review.reason));
  for (const f of b.ai_review.findings)
    lines.push(
      `- ${esc(f.severity)} · ${code(f.path + ":" + f.line)}: ${esc(f.trigger)} Expected: ${esc(f.expected)} Actual: ${esc(f.actual)} Cause: ${esc(f.explanation)}`,
    );
  if (b.explanation.status === "complete")
    lines.push(`**AI explanation (${provider}):** ${esc(b.explanation.text)}`);
  const omissions = [
    ...new Set([
      ...b.snapshot.context.omissions,
      ...b.ai_review.omissions,
      ...b.limitations,
    ]),
  ];
  if (omissions.length)
    lines.push(
      "**Limitations and omissions:**\n" +
        omissions.map((x) => "- " + esc(x)).join("\n"),
    );
  lines.push(
    `Coverage: ${esc(b.snapshot.context.coverage)}. This result applies only to the selected function, approved contract, source revision, translator and solver. It does not establish whole-PR safety. Publication and PR updates are not atomic.`,
  );
  return lines.join("\n\n");
}
export async function publishLatest(
  client: GitHubClient,
  repository: string,
  number: number,
  b: ReviewBundle,
  commentId?: number,
  allowCreate = true,
) {
  const current = await currentPR(client, repository, number);
  if (
    current.state !== "open" ||
    current.base_sha !== b.snapshot.identity.base_sha ||
    current.head_sha !== b.snapshot.identity.head_sha
  )
    return { state: "suppressed" as const };
  const endpoint = `/repos/${repository}/issues/${number}/comments`;
  let id = commentId;
  const actor = await client.request<{ id: number }>("/user");
  if (!id) {
    const comments = await client.pages<{
      id: number;
      body: string;
      user: { id: number };
    }>(`${endpoint}?per_page=100`);
    id = comments.find(
      (c) => c.user.id === actor.id && c.body.includes(marker),
    )?.id;
  }
  const body = renderPublication({
    ...b,
    last_checked_at: new Date().toISOString(),
  });
  try {
    if (id) {
      await client.request(`/repos/${repository}/issues/comments/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ body }),
      });
    } else if (allowCreate) {
      const created = await client.request<{ id: number }>(endpoint, {
        method: "POST",
        body: JSON.stringify({ body }),
      });
      id = created.id;
    } else return { state: "uncertain" as const };
  } catch (e) {
    if (!id) return { state: "uncertain" as const };
    throw e;
  }
  const after = await currentPR(client, repository, number);
  if (
    after.state !== "open" ||
    after.base_sha !== current.base_sha ||
    after.head_sha !== current.head_sha
  ) {
    if (id)
      try {
        await client.request(`/repos/${repository}/issues/comments/${id}`, {
          method: "PATCH",
          body: JSON.stringify({
            body: `${body}\n\n**Historical result:** the PR changed during publication. Current known base/head: \`${after.base_sha}\` / \`${after.head_sha}\`. This review is not current.`,
          }),
        });
      } catch {}
    return { state: "suppressed" as const, commentId: id };
  }
  return { state: "published" as const, commentId: id };
}
