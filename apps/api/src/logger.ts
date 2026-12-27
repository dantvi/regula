import { loadConfig } from "@regula/config";
import { createLogger } from "@regula/observability";

export const logger = createLogger({ level: loadConfig().logLevel });
