import { createHmac, timingSafeEqual } from "node:crypto";
import type {
  ReviewSnapshot,
  RevisionIdentity,
  SourceArtifact,
} from "../contracts/index.js";

export function verifyGitHubSignature(
  raw: Buffer,
  signature: string | undefined,
  secret: string,
): boolean {
  if (!signature || !/^sha256=[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
  const a = Buffer.from(signature),
    b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface GitHubClientOptions {
  token: string;
  apiBase?: string;
}
export class GitHubClient {
  private base: string;
  constructor(private options: GitHubClientOptions) {
    this.base = options.apiBase ?? "https://api.github.com";
  }
  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(`${this.base}${path}`, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(15_000),
      redirect: "error",
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${this.options.token}`,
        "x-github-api-version": "2022-11-28",
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...init.headers,
      },
    });
    if (!response.ok)
      throw Object.assign(
        new Error(`GitHub ${response.status}: ${await response.text()}`),
        { status: response.status },
      );
    return response.status === 204
      ? (undefined as T)
      : (response.json() as Promise<T>);
  }
  async pages<T>(path: string): Promise<T[]> {
    const out: T[] = [];
    let url: string | null = path;
    let pageCount = 0;
    while (url) {
      if (++pageCount > 30)
        throw new Error("GitHub pagination exceeded the 30-page safety limit");
      const target = new URL(
        url.startsWith("http") ? url : `${this.base}${url}`,
      );
      if (target.origin !== new URL(this.base).origin)
        throw new Error(
          "GitHub pagination link escaped the configured API origin",
        );
      const response: Response = await fetch(target, {
        signal: AbortSignal.timeout(15_000),
        redirect: "error",
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${this.options.token}`,
          "x-github-api-version": "2022-11-28",
        },
      });
      if (!response.ok)
        throw Object.assign(
          new Error(`GitHub ${response.status}: ${await response.text()}`),
          { status: response.status },
        );
      out.push(...((await response.json()) as T[]));
      const link: string | null = response.headers.get("link");
      url =
        link
          ?.split(",")
          .find((x: string) => x.includes('rel="next"'))
          ?.match(/<([^>]+)>/)?.[1] ?? null;
    }
    return out;
  }
}
type PR = {
  number: number;
  state: string;
  title: string;
  body?: string;
  base: { sha: string; repo: { id: number; full_name: string } };
  head: { sha: string; repo: { id: number; full_name: string } | null };
};
type CommitFile = {
  filename: string;
  status: string;
  patch?: string;
  additions: number;
  deletions: number;
};
type GHFile = { content: string; encoding: string; sha: string };
function source(
  path: string,
  sha: string,
  content: string,
  start = 1,
): SourceArtifact {
  const hash = createHashSafe(content);
  return {
    path,
    sha,
    content,
    hash,
    start_line: start,
    end_line: start + content.split("\n").length - 1,
    evidence_id: `src-${hash.slice(0, 16)}`,
  };
}
import { createHash } from "node:crypto";
const createHashSafe = (s: string) =>
  createHash("sha256").update(s).digest("hex");
export async function fetchSnapshot(
  client: GitHubClient,
  repositoryId: number,
  prNumber: number,
  allowRepositoryId: number,
  targetPath?: string,
): Promise<ReviewSnapshot> {
  if (repositoryId !== allowRepositoryId)
    throw new Error("repository not allowlisted");
  const repo = (
    await client.request<{ full_name: string }>("/repositories/" + repositoryId)
  ).full_name;
  const pr = await client.request<PR>(`/repos/${repo}/pulls/${prNumber}`);
  if (!pr.head.repo) throw new Error("head repository is unavailable");
  const baseRepo = pr.base.repo.full_name,
    headRepo = pr.head.repo.full_name;
  const merge = await client.request<{
    merge_base_commit: { sha: string } | null;
  }>(`/repos/${baseRepo}/compare/${pr.base.sha}...${pr.head.sha}`);
  const mergeBase = merge.merge_base_commit?.sha;
  if (!mergeBase) throw new Error("GitHub could not determine merge base");
  const files = await client.pages<CommitFile>(
    `/repos/${baseRepo}/pulls/${prNumber}/files?per_page=100`,
  );
  const omissions: string[] = [];
  const selected = files;

  if (
    files.some(
      (f) =>
        /contract/i.test(f.filename) && /\.(json|ya?ml|ts)$/.test(f.filename),
    )
  )
    omissions.push(
      "PR modifies a contract-like file; verifier uses the separately approved immutable contract, not this proposed change.",
    );
  const sources: SourceArtifact[] = [];
  let changedLines: { path: string; line: number }[] = [];
  let diff = "";
  let changed = 0;
  let contextBytes = 0;
  for (const f of selected) {
    if (f.status === "removed") {
      omissions.push(`${f.filename}: deleted file`);
      continue;
    }
    try {
      const file = await client.request<GHFile>(
        `/repos/${headRepo}/contents/${encodeURIComponent(f.filename).replaceAll("%2F", "/")}?ref=${pr.head.sha}`,
      );
      if (file.encoding !== "base64") throw new Error("unexpected encoding");
      const bytes = Buffer.from(file.content.replace(/\n/g, ""), "base64");
      const mediaType = bytes
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        ? "image/png"
        : bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
          ? "image/jpeg"
          : undefined;
      if (mediaType && bytes.length <= 1_000_000) {
        const image = source(f.filename, pr.head.sha, bytes.toString("base64"));
        image.media_type = mediaType;
        image.end_line = 1;
        sources.push(image);
        changedLines.push({ path: f.filename, line: 1 });
        continue;
      }
      let content: string;
      try {
        content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        if (content.includes("\0")) throw new Error("binary content");
      } catch {
        omissions.push(
          `${f.filename}: non-text file requires separate visual or binary review`,
        );
        continue;
      }
      if (!f.patch && f.status === "added")
        f.patch =
          `@@ -0,0 +1,${content.split("\n").length} @@\n` +
          content
            .split("\n")
            .map((line) => "+" + line)
            .join("\n");
      if (
        contextBytes + Buffer.byteLength(content) > 1_000_000 &&
        f.filename !== targetPath
      ) {
        omissions.push(`${f.filename}: context byte cap reached`);
      } else {
        contextBytes += Buffer.byteLength(content);
        sources.push(source(f.filename, pr.head.sha, content));
      }
    } catch {
      omissions.push(`${f.filename}: source unavailable at exact head SHA`);
    }
    if (f.patch) {
      diff += `\n--- ${f.filename}\n${f.patch}`;
      let lineNo = 1;
      for (const line of f.patch.split("\n")) {
        const h = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
        if (h) {
          lineNo = Number(h[1]);
          continue;
        }
        if (line.startsWith("+") && !line.startsWith("+++")) {
          changed++;
          changedLines.push({ path: f.filename, line: lineNo });
          lineNo++;
        } else if (
          line.startsWith(" ") ||
          (line.startsWith("-") && !line.startsWith("---"))
        ) {
          if (line.startsWith(" ")) lineNo++;
        }
      }
    } else omissions.push(`${f.filename}: GitHub did not provide a patch`);
  }
  if (targetPath && !sources.some((s) => s.path === targetPath)) {
    try {
      const f = await client.request<GHFile>(
        `/repos/${headRepo}/contents/${encodeURIComponent(targetPath).replaceAll("%2F", "/")}?ref=${pr.head.sha}`,
      );
      const content = Buffer.from(
        f.content.replace(/\n/g, ""),
        "base64",
      ).toString("utf8");
      sources.push(source(targetPath, pr.head.sha, content));
    } catch {
      omissions.push(`${targetPath}: approved contract target unavailable`);
    }
  }
  const baseline_sources: SourceArtifact[] = [];
  for (const s of sources) {
    if (files.some((f) => f.filename === s.path && f.status === "added"))
      continue;
    try {
      const f = await client.request<GHFile>(
        `/repos/${baseRepo}/contents/${encodeURIComponent(s.path).replaceAll("%2F", "/")}?ref=${mergeBase}`,
      );
      if (f.encoding !== "base64") throw Error("unexpected baseline encoding");
      const bytes = Buffer.from(f.content.replace(/\n/g, ""), "base64");
      if (s.media_type) {
        const mediaType = bytes
          .subarray(0, 8)
          .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          ? "image/png"
          : bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
            ? "image/jpeg"
            : undefined;
        if (!mediaType || bytes.length > 1_000_000)
          throw Error("unsupported baseline image");
        baseline_sources.push({
          ...source(s.path, mergeBase, bytes.toString("base64")),
          media_type: mediaType,
          end_line: 1,
        });
      } else {
        const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        if (content.includes("\0")) throw Error("binary baseline");
        baseline_sources.push(source(s.path, mergeBase, content));
      }
    } catch {
      omissions.push(`${s.path}: merge-base source unavailable`);
    }
  }
  const finalPR = await client.request<PR>(
    `/repos/${baseRepo}/pulls/${prNumber}`,
  );
  if (
    finalPR.state !== pr.state ||
    finalPR.base.sha !== pr.base.sha ||
    finalPR.head.sha !== pr.head.sha ||
    finalPR.head.repo?.id !== pr.head.repo.id
  )
    throw Object.assign(
      new Error(
        "PR changed while snapshot was being fetched; retry against current revision",
      ),
      { status: 409 },
    );
  if (files.some((f) => f.filename === targetPath && f.status === "removed"))
    omissions.push(
      `${targetPath}: approved contract target was deleted by this revision`,
    );
  return {
    schema_version: "1",
    identity: {
      repository_id: repositoryId,
      head_repository_id: pr.head.repo.id,
      pr_number: prNumber,
      base_sha: pr.base.sha,
      head_sha: pr.head.sha,
      merge_base_sha: mergeBase,
    },
    title: pr.title,
    state: pr.state,
    repository: baseRepo,
    head_repository: headRepo,
    sources,
    baseline_sources,
    diff,
    context: {
      included: sources.map((s) => ({
        evidence_id: s.evidence_id,
        path: s.path,
        start_line: s.start_line,
        end_line: s.end_line,
      })),
      omissions,
      coverage: omissions.length ? "incomplete" : "complete_within_scope",
    },
    changed_lines: changedLines,
  };
}
export async function currentPR(
  client: GitHubClient,
  repository: string,
  number: number,
) {
  const p = await client.request<PR>(`/repos/${repository}/pulls/${number}`);
  return { base_sha: p.base.sha, head_sha: p.head.sha, state: p.state };
}
