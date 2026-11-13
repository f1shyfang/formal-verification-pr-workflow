import { mkdir, copyFile, writeFile, rm } from "node:fs/promises";
import { quokkaHTML } from "../apps/quokkas/page.js";

// Publish an explicit allowlist; never copy private dashboard evidence or config.
const output = new URL("../artifacts/pages/", import.meta.url);
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await writeFile(new URL("index.html", output), quokkaHTML);
await writeFile(new URL(".nojekyll", output), "");
for (const name of ["index.html", "application.html"]) {
  await copyFile(
    new URL(`../docs/design/workflow-demos/${name}`, import.meta.url),
    new URL(name === "index.html" ? "walkthrough.html" : name, output),
  );
}
await copyFile(
  new URL("../apps/quokkas/ASCII-SHARKS-LICENSE", import.meta.url),
  new URL("ASCII-SHARKS-LICENSE.txt", output),
);
console.log(`GitHub Pages output: ${output.pathname}`);
