import { readFile } from "node:fs/promises";

const username = process.argv[2] ?? "viewer";
const port = Number(process.env.DASHBOARD_PORT ?? 4318);
let runtime = {};
try {
  runtime = JSON.parse(await readFile(".env.runtime", "utf8"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

const token = process.env.LOCAL_DASHBOARD_TOKEN ?? runtime.LOCAL_DASHBOARD_TOKEN;
if (!token) {
  throw new Error(
    "LOCAL_DASHBOARD_TOKEN is missing. Start the local demo or set it in the environment.",
  );
}

let response;
try {
  response = await fetch(`http://127.0.0.1:${port}/dashboard`, {
    headers: {
      authorization: `Basic ${Buffer.from(`${username}:${token}`).toString("base64")}`,
    },
    signal: AbortSignal.timeout(5000),
  });
} catch (error) {
  throw new Error(
    `Could not reach the local dashboard at http://127.0.0.1:${port}. Start it with npm run local:demo first.`,
    { cause: error },
  );
}

if (response.status === 401)
  throw new Error("Sign-in failed. Check the viewer username and dashboard token.");
if (!response.ok)
  throw new Error(`Dashboard sign-in failed with HTTP ${response.status}.`);

console.log(`Signed in as ${username}.`);
console.log(`Authenticated dashboard: http://127.0.0.1:${port}/dashboard`);
