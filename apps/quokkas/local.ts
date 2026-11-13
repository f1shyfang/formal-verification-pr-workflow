import { createServer } from "node:http";
import { quokkaHTML } from "./page.js";
const port = Number(process.env.QUOKKA_PORT ?? 4320);
createServer((_req, res) => {
  res.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(quokkaHTML);
}).listen(port, "127.0.0.1", () =>
  console.log(`Quokka landing trial: http://127.0.0.1:${port}`),
);
