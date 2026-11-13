import { processNextWebhook } from "./webhook-inbox.js";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  hash,
  parseApprovedContract,
  type ApprovedContract,
  type ReviewSnapshot,
  type VerificationResult,
} from "../../packages/contracts/index.js";
import {
  fetchSnapshot,
  GitHubClient,
  currentPR,
} from "../../packages/github/index.js";
import { Store, type Job } from "./store.js";
import { verifyFunction } from "../../packages/verifier/index.js";
import {
  reviewWithCerebras,
  explainVerification,
  REVIEW_PROMPT_HASH,
  EXPLANATION_PROMPT_HASH,
  type ReviewerConfig,
} from "../../packages/reviewer/index.js";
import { publishLatest } from "./publication.js";
import { reserveModelBudget, settleModelBudget } from "./model-billing.js";
export type EngineAdapters = {
  fetchSnapshot: (repo: number, pr: number) => Promise<ReviewSnapshot>;
  verify: (
    source: unknown,
    contract: ApprovedContract,
  ) => Promise<VerificationResult>;
  review: (snapshot: ReviewSnapshot, executionId: string) => Promise<unknown>;
  explain: (
    snapshot: ReviewSnapshot,
    result: VerificationResult,
    executionId: string,
  ) => Promise<unknown>;
  contractFor: (path: string, fn: string) => Promise<ApprovedContract>;
  configurationHash: string;
  aiProvider?: "openai" | "cerebras";
  publish?: boolean;
};
export function githubAdapters(
  client: GitHubClient,
  repo: number,
  adapters: Omit<EngineAdapters, "fetchSnapshot">,
): EngineAdapters {
  return {
    ...adapters,
    fetchSnapshot: (r, p) => fetchSnapshot(client, r, p, repo),
  };
}
export async function acceptPR(
  store: Store,
  repo: number,
  delivery: string,
  payloadHash: string,
  event: string,
  action: string,
  pr: number,
  configurationHash: string,
  gh: GitHubClient,
  contractPath?: string,
) {
  const previous = await store.delivery(repo, delivery);
  if (previous) {
    if (previous.payload_hash !== payloadHash)
      throw Object.assign(
        new Error("delivery ID reused with a different payload"),
        { status: 409 },
      );
    return { duplicate: true };
  }
  const snapshot = await fetchSnapshot(gh, repo, pr, repo, contractPath),
    id = hash({ identity: snapshot.identity, configurationHash });
  return store.acceptDelivery(
    {
      repository_id: repo,
      delivery_id: delivery,
      payload_hash: payloadHash,
      event,
      action,
      pr_number: pr,
    },
    {
      id,
      repository_id: repo,
      pr_number: pr,
      base_sha: snapshot.identity.base_sha,
      head_sha: snapshot.identity.head_sha,
      merge_base_sha: snapshot.identity.merge_base_sha,
      configuration_hash: configurationHash,
    },
    snapshot,
  );
}
export async function processNext(
  store: Store,
  a: EngineAdapters,
): Promise<boolean> {
  const job = await store.claim();
  if (!job) return false;
  const heartbeat = setInterval(() => {
    void store.renew(job).catch(() => undefined);
  }, 30_000);
  try {
    if (job.configuration_hash !== a.configurationHash)
      throw Object.assign(
        new Error(
          "queued review configuration hash does not match the currently approved contract/model/parser/solver configuration; reconcile to create the current review",
        ),
        { transient: false },
      );
    const snapshot = (await store.artifactContent(
      job.id,
      "snapshot",
    )) as ReviewSnapshot;
    if (
      !snapshot ||
      snapshot.identity.base_sha !== job.base_sha ||
      snapshot.identity.head_sha !== job.head_sha
    )
      throw Object.assign(
        new Error("persisted exact revision snapshot unavailable"),
        { transient: false },
      );
    const contract = await a.contractFor("", "");
    const source = snapshot.sources.find((s) => s.path === contract.path),
      baselineSource = snapshot.baseline_sources.find(
        (s) => s.path === contract.path,
      );
    const unsupported = (why: string): VerificationResult => ({
      schema_version: "1",
      status: "unsupported",
      source_hash: "",
      source_sha: snapshot.identity.merge_base_sha,
      path: contract.path,
      function: contract.function,
      contract_hash: hash(contract),
      assumptions: [],
      property: contract.ensures,
      translator_version: "unavailable",
      solver_version: "unavailable",
      solver_result: "not_run",
      replay: { status: "not_needed" },
      duration_ms: 0,
      reason: why,
    });
    await store.progress(job, "solver", "running");
    const [verification, baseline] = await Promise.all([
      source
        ? a.verify(source, contract)
        : Promise.resolve(
            unsupported(
              "approved contract source absent from exact head snapshot",
            ),
          ),
      baselineSource
        ? a.verify(baselineSource, contract)
        : Promise.resolve(
            unsupported("approved contract source absent at merge base"),
          ),
    ]);
    await store.progress(job, "solver", verification.status);
    await store.progress(job, "ai", "running");
    let ai: any, explanation: any;
    try {
      ai = await a.review(snapshot, `${job.id}:${job.fence}`);
    } catch (e) {
      ai = {
        status: "failed",
        findings: [],
        omissions: snapshot.context.omissions,
        model_id: "",
        prompt_hash: "",
        input_tokens: null,
        output_tokens: null,
        duration_ms: 0,
        cost_usd: null,
        reason: String(e),
      };
    }
    await store.progress(job, "ai", ai.status);
    await store.progress(job, "explanation", "running");
    try {
      explanation = await a.explain(
        snapshot,
        verification,
        `${job.id}:${job.fence}`,
      );
    } catch (e) {
      explanation = {
        status: "failed",
        text: "",
        reason: String(e),
        input_tokens: null,
        output_tokens: null,
        duration_ms: 0,
        cost_usd: null,
      };
    }
    await store.progress(job, "explanation", explanation.status);
    const bundle = {
      schema_version: "1",
      id: job.id,
      snapshot,
      contract,
      contract_hash: hash(contract),
      baseline_sha: snapshot.identity.merge_base_sha,
      baseline,
      verification,
      ai_review: ai,
      ai_provider: a.aiProvider ?? "cerebras",
      explanation,
      regression: (await import("../../packages/contracts/index.js")).classify(
        baseline,
        verification,
      ),
      execution: "completed",
      freshness: "current_as_of_check",
      publication: a.publish ? "pending" : "not_requested",
      last_checked_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      limitations: snapshot.context.omissions,
    };
    await store.complete(
      job,
      { snapshot, contract, verification, ai_review: ai, explanation, bundle },
      !!a.publish,
    );
    return true;
  } catch (e) {
    await store.fail(job, e, (e as any)?.transient !== false);
    throw e;
  } finally {
    clearInterval(heartbeat);
  }
}
export async function runWorker(
  store: Store,
  a: EngineAdapters,
  signal?: AbortSignal,
) {
  while (!signal?.aborted) {
    try {
      if (!(await processNext(store, a)))
        await new Promise((r) => setTimeout(r, 1000));
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}
export async function reconcile(
  store: Store,
  client: GitHubClient,
  repo: string,
  repositoryId: number,
  configurationHash: string,
  targetPath?: string,
) {
  const prs = await client.pages<{ number: number; state: string }>(
    `/repos/${repo}/pulls?state=open&per_page=100`,
  );
  for (const p of prs) {
    const current = await currentPR(client, repo, p.number);
    await store.pool.query(
      `UPDATE reviews SET freshness='superseded',publication=CASE WHEN publication IN ('pending','uncertain') THEN 'suppressed' ELSE publication END,updated_at=now() WHERE repository_id=$1 AND pr_number=$2 AND (base_sha<>$3 OR head_sha<>$4)`,
      [repositoryId, p.number, current.base_sha, current.head_sha],
    );
    await store.pool.query(
      `UPDATE publications SET state='suppressed',updated_at=now() WHERE repository_id=$1 AND pr_number=$2 AND desired_review_id IN (SELECT id FROM reviews WHERE freshness='superseded')`,
      [repositoryId, p.number],
    );
    const c = await store.pool.query(
      `SELECT 1 FROM reviews WHERE repository_id=$1 AND pr_number=$2 AND base_sha=$3 AND head_sha=$4 AND configuration_hash=$5`,
      [
        repositoryId,
        p.number,
        current.base_sha,
        current.head_sha,
        configurationHash,
      ],
    );
    if (!c.rowCount)
      await acceptPR(
        store,
        repositoryId,
        `manual-${randomUUID()}`,
        hash(current),
        "manual",
        "reconcile",
        p.number,
        configurationHash,
        client,
        targetPath,
      );
  }
}
export async function loadAdapters(store: Store) {
  const contractFile = process.env.APPROVED_CONTRACT_PATH;
  if (!contractFile)
    throw new Error(
      "APPROVED_CONTRACT_PATH must name the human-approved contract JSON",
    );
  const contract = parseApprovedContract(
    JSON.parse(await readFile(contractFile, "utf8")),
  );
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("GITHUB_TOKEN is required");
  const gh = new GitHubClient({ token }),
    repo = Number(process.env.ALLOWED_REPOSITORY_ID),
    provider = process.env.MODEL_PROVIDER ?? "cerebras";
  if (provider !== "openai" && provider !== "cerebras")
    throw new Error("MODEL_PROVIDER must be openai or cerebras");
  const prefix = provider === "openai" ? "OPENAI" : "CEREBRAS",
    model = process.env[`${prefix}_MODEL`] ?? "",
    apiKey = process.env[`${prefix}_API_KEY`];
  const reasoningEffort =
    provider === "openai" ? process.env.OPENAI_REASONING_EFFORT : undefined;
  if (
    reasoningEffort &&
    !["none", "low", "medium", "high", "xhigh", "max"].includes(reasoningEffort)
  )
    throw new Error("Unsupported OPENAI_REASONING_EFFORT");
  const cfgHash = hash({
    contract,
    provider,
    model,
    reasoningEffort,
    review_prompt: REVIEW_PROMPT_HASH,
    explanation_prompt: EXPLANATION_PROMPT_HASH,
    translator: "strict-ts-bigint-1",
    solver: "z3-solver-4.15.4",
  });
  const inputPrice = process.env[`${prefix}_INPUT_PRICE_PER_MILLION`],
    outputPrice = process.env[`${prefix}_OUTPUT_PRICE_PER_MILLION`];
  const pricesAvailable =
    !!inputPrice &&
    !!outputPrice &&
    Number.isFinite(Number(inputPrice)) &&
    Number.isFinite(Number(outputPrice)) &&
    Number(inputPrice) >= 0 &&
    Number(outputPrice) >= 0;
  const pricePerMillion = pricesAvailable
    ? { input: Number(inputPrice), output: Number(outputPrice) }
    : undefined;
  const perRunBudget = Number(process.env.PER_RUN_BUDGET_USD ?? 0.1);
  const sessionBudget = Number(process.env.SESSION_BUDGET_USD ?? 3);
  if (
    !Number.isFinite(perRunBudget) ||
    perRunBudget <= 0 ||
    !Number.isFinite(sessionBudget) ||
    sessionBudget <= 0 ||
    perRunBudget > sessionBudget
  )
    throw new Error(
      "PER_RUN_BUDGET_USD and SESSION_BUDGET_USD must be finite positive limits, with the per-run limit no larger than the session cap",
    );
  const rc: ReviewerConfig = {
    provider,
    apiKey,
    model,
    reasoningEffort: reasoningEffort as ReviewerConfig["reasoningEffort"],
    configurationHash: cfgHash,
    approvedContract: contract,
    pricePerMillion,
    maxCostUsd: perRunBudget,
    reserveBudget: (r) => store.reserveBudget(r),
  };
  return {
    gh,
    repo,
    cfgHash,
    contract,
    provider,
    adapters: {
      fetchSnapshot: (r: number, p: number) =>
        fetchSnapshot(gh, r, p, repo, contract.path),
      verify: (s: any, c: ApprovedContract) => verifyFunction(s, c),
      review: async (s: ReviewSnapshot, executionId: string) => {
        const id = executionId.slice(0, executionId.lastIndexOf(":"));
        const previous = (await store.artifactContent(id, "bundle")) as
          import("../../packages/contracts/index.js").ReviewBundle | null;
        return reviewWithCerebras(s, {
          resumeFrom:
            previous && hash(previous.snapshot) === hash(s)
              ? previous.ai_review
              : undefined,
          ...rc,
          executionId,
          reserveBudget: (r) => reserveModelBudget(store, executionId, r),
          settleBudget: (key, kind, cost) =>
            settleModelBudget(store, executionId, key, kind, cost),
          onBatch: async (completed, total) => {
            const fence = executionId.slice(executionId.lastIndexOf(":") + 1);
            const id = executionId.slice(0, executionId.lastIndexOf(":"));
            await store.progress(
              { id, fence: Number(fence) } as import("./store.js").Job,
              "ai",
              "running",
              { completed, total },
            );
          },
        });
      },
      explain: (
        s: ReviewSnapshot,
        v: VerificationResult,
        executionId: string,
      ) =>
        explainVerification(s, v, {
          ...rc,
          executionId,
          reserveBudget: (r) => reserveModelBudget(store, executionId, r),
          settleBudget: (key, kind, cost) =>
            settleModelBudget(store, executionId, key, kind, cost),
        }),
      contractFor: async () => contract,
      configurationHash: cfgHash,
      aiProvider: provider,
      publish: process.env.PUBLISH_ADVISORY === "true",
    } satisfies EngineAdapters,
  };
}
export async function publishPending(
  store: Store,
  client: GitHubClient,
  repository: string,
  adapters?: EngineAdapters,
) {
  for (const p of await store.duePublications()) {
    const lock = await store.pool.connect();
    try {
      const got = await lock.query(
        `SELECT pg_try_advisory_lock(hashtext($1),$2) locked`,
        [`${p.repository_id}:publication`, p.pr_number],
      );
      if (!got.rows[0].locked) continue;
      const desired = await lock.query(
        `SELECT desired_hash,comment_id,state FROM publications WHERE repository_id=$1 AND pr_number=$2`,
        [p.repository_id, p.pr_number],
      );
      if (!desired.rowCount || desired.rows[0].desired_hash !== p.desired_hash)
        continue;
      const allowCreate = desired.rows[0].state === "pending";
      // Persist ambiguity before a possible POST. A crash after GitHub creates
      // the comment can therefore only reconcile its marker, never create twice.
      await store.setPublication(
        Number(p.repository_id),
        p.pr_number,
        "uncertain",
        undefined,
        p.desired_hash,
      );
      const result = await publishLatest(
        client,
        repository,
        p.pr_number,
        p.bundle,
        p.comment_id ? Number(p.comment_id) : undefined,
        allowCreate,
      );
      await store.setPublication(
        Number(p.repository_id),
        p.pr_number,
        result.state,
        result.commentId,
        p.desired_hash,
      );
      if (result.state === "suppressed" && adapters) {
        const current = await currentPR(client, repository, p.pr_number);
        if (
          current.state === "open" &&
          (current.base_sha !== p.bundle.snapshot.identity.base_sha ||
            current.head_sha !== p.bundle.snapshot.identity.head_sha)
        )
          await acceptPR(
            store,
            Number(p.repository_id),
            "freshness-" + randomUUID(),
            hash(current),
            "manual",
            "freshness",
            p.pr_number,
            adapters.configurationHash,
            client,
            p.bundle.contract.path,
          );
      }
    } catch {
      await store.setPublication(
        Number(p.repository_id),
        p.pr_number,
        "uncertain",
        undefined,
        p.desired_hash,
      );
    } finally {
      try {
        await lock.query(`SELECT pg_advisory_unlock(hashtext($1),$2)`, [
          `${p.repository_id}:publication`,
          p.pr_number,
        ]);
      } catch {}
      lock.release();
    }
  }
}
export async function runLoops(
  store: Store,
  gh: GitHubClient,
  repository: string,
  adapters: EngineAdapters,
  signal: AbortSignal,
) {
  while (!signal.aborted) {
    try {
      const intake = await processNextWebhook(store, adapters);
      const did = await processNext(store, adapters);
      await publishPending(store, gh, repository, adapters);
      if (!did && !intake) await new Promise((r) => setTimeout(r, 1000));
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}
