import { createApp } from "./app.ts";
import { loadApiConfig } from "./config.ts";

const config = loadApiConfig();
const { app } = await createApp(config);
await app.listen({ host: config.host, port: config.port });
console.log(`DIPRO API on http://${config.host}:${config.port}/api/v1 (token: ~/.dipro/api-token or DIPRO_TOKEN)`);
console.log(`Allowed project roots: ${config.allowedRoots.join(", ")}`);
