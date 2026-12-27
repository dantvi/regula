import { loadConfig } from "@regula/config";
import { logger } from "./logger";
import { createServer } from "./server";

const { nodeEnv, port } = loadConfig();

createServer().listen(port, () => {
  logger.info("API server listening", { port, node_env: nodeEnv });
});
