const path = require("node:path");
require("dotenv").config({
  path: process.env.ENV_FILE || path.join(__dirname, ".env"),
});

const { loadConfig } = require("./src/config");
const { createApp } = require("./src/app");
const { FabricGatewayService } = require("./src/services/fabricGateway");
const { ProductService } = require("./src/services/productService");
const { SessionStore } = require("./src/services/sessionStore");

async function startServer(overrides = {}) {
  const config = loadConfig();
  const fabricGateway = new FabricGatewayService(config.fabric);
  const sessionStore = new SessionStore(config.sessionTtlMs);

  try {
    await fabricGateway.connect();
    const productService = new ProductService(fabricGateway);
    const app = createApp({
      productService,
      apiTokens: config.apiTokens,
      dashboardCredentials: config.dashboardCredentials,
      sessionStore,
      sessionTtlMs: config.sessionTtlMs,
      sessionCookieSecure: config.sessionCookieSecure,
      frontendOrigins: config.frontendOrigins,
      fabric: config.fabric,
    });
    const host = overrides.host || config.host;
    const port = overrides.port ?? config.port;
    const server = app.listen(port, host);

    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });

    return {
      config,
      server,
      async close() {
        await new Promise((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        });
        await fabricGateway.close();
      },
    };
  } catch (error) {
    await fabricGateway.close();
    throw error;
  }
}

async function main() {
  const runtime = await startServer();
  const address = runtime.server.address();
  console.log(`Supply chain API listening on ${runtime.config.host}:${address.port}`);

  let stopping = false;
  const shutdown = async (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`Received ${signal}; closing Fabric connections`);
    try {
      await runtime.close();
    } catch (error) {
      console.error("Backend shutdown failed:", error.message);
      process.exitCode = 1;
    }
  };

  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
}

if (require.main === module) {
  main().catch((error) => {
    console.error("Backend startup failed:", error.message);
    process.exitCode = 1;
  });
}

module.exports = { startServer };
