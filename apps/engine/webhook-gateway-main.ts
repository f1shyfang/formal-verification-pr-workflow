import { createWebhookGateway } from "./webhook-gateway.js";
const server = createWebhookGateway();
server.listen(
  Number(process.env.WEBHOOK_GATEWAY_PORT ?? 4319),
  "127.0.0.1",
  () => console.log("Webhook-only loopback gateway ready"),
);
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    server.closeAllConnections();
    server.close();
  });
