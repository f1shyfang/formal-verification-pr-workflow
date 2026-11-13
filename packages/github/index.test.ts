import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchSnapshot, type GitHubClient } from "./index.js";

test("snapshot retains all files and changed lines and treats absent added-file baselines as expected", async () => {
  const pr = {
    state: "open",
    title: "Large PR",
    base: { sha: "b", repo: { full_name: "o/r" } },
    head: { sha: "h", repo: { id: 1, full_name: "o/r" } },
  };
  const content = Array.from(
    { length: 50 },
    (_, i) => `const x${i} = ${i};`,
  ).join("\n");
  const files = Array.from({ length: 12 }, (_, i) => ({
    filename: `file${i}.ts`,
    status: "added",
    patch:
      "@@ -0,0 +1,50 @@\n" +
      content
        .split("\n")
        .map((l) => "+" + l)
        .join("\n"),
  }));
  const client = {
    pages: async () => files,
    request: async (path: string) => {
      if (path === "/repositories/1") return { full_name: "o/r" };
      if (path.includes("/compare/"))
        return { merge_base_commit: { sha: "b" } };
      if (path.includes("/contents/")) {
        assert.ok(path.endsWith("?ref=h"));
        return {
          encoding: "base64",
          content: Buffer.from(content).toString("base64"),
        };
      }
      return pr;
    },
  } as unknown as GitHubClient;
  const snapshot = await fetchSnapshot(client, 1, 1, 1);
  assert.equal(snapshot.sources.length, 12);
  assert.equal(snapshot.changed_lines.length, 600);
  assert.equal(snapshot.context.coverage, "complete_within_scope");
  assert.deepEqual(snapshot.context.omissions, []);
});

test("missing patches on added text files are reconstructed and binary content cannot enter JSON artifacts", async () => {
  const pr = {
    state: "open",
    title: "Attachments",
    base: { sha: "b", repo: { full_name: "o/r" } },
    head: { sha: "h", repo: { id: 1, full_name: "o/r" } },
  };
  const files = [
    { filename: "new.ts", status: "added" },
    { filename: "screen.png", status: "added" },
    { filename: "misnamed.png", status: "added" },
  ];
  const client = {
    pages: async () => files,
    request: async (path: string) => {
      if (path === "/repositories/1") return { full_name: "o/r" };
      if (path.includes("/compare/"))
        return { merge_base_commit: { sha: "b" } };
      if (path.includes("/contents/"))
        return {
          encoding: "base64",
          content: path.includes("misnamed.png")
            ? Buffer.from([255, 216, 255, 224, 0, 1]).toString("base64")
            : Buffer.from(
                path.includes("screen.png")
                  ? "\0binary"
                  : "const x = 1;\nconst y = 2;",
              ).toString("base64"),
        };
      return pr;
    },
  } as unknown as GitHubClient;
  const snapshot = await fetchSnapshot(client, 1, 1, 1);
  assert.equal(snapshot.sources.length, 2);
  assert.equal(
    snapshot.sources.find((s) => s.path === "misnamed.png")?.media_type,
    "image/jpeg",
  );
  assert.equal(snapshot.changed_lines.length, 3);
  assert.ok(snapshot.diff.includes("+const y = 2;"));
  assert.ok(snapshot.context.omissions.some((x) => x.includes("non-text")));
  assert.ok(!JSON.stringify(snapshot).includes("\\u0000"));
});
