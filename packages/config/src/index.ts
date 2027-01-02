import { config as dotenvConfig } from "dotenv";
import { resolve } from "path";

const envFile = process.env.ENV_FILE ?? resolve(__dirname, "../../../.env");
dotenvConfig({ path: envFile });

export interface Config {
  nodeEnv: string;
  logLevel: string;
  port: number;
  databaseUrl: string;
  quotaPeriodDays: number;
  demoRequestLimit: number;
  demoTokenLimit: number;
  /** Only needed for embedding and search */
  openaiApiKey: string | undefined;
  embeddingModel: string;
  /** Only needed for answering questions */
  anthropicApiKey: string | undefined;
  answerModel: string;
  /** Turns follow-up questions into complete ones before the search */
  rewriteModel: string;
}

export function loadConfig(): Config {
  const nodeEnv = process.env.NODE_ENV || "development";
  const isDev = nodeEnv !== "production";

  const port = process.env.PORT
    ? parseInt(process.env.PORT, 10)
    : isDev
      ? 3001
      : 3000;

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is required. Set it in your .env file or environment variables.",
    );
  }

  const quotaPeriodDays = process.env.QUOTA_PERIOD_DAYS
    ? parseInt(process.env.QUOTA_PERIOD_DAYS, 10)
    : 30;
  const demoRequestLimit = process.env.DEMO_REQUEST_LIMIT
    ? parseInt(process.env.DEMO_REQUEST_LIMIT, 10)
    : 200;
  const demoTokenLimit = process.env.DEMO_TOKEN_LIMIT
    ? parseInt(process.env.DEMO_TOKEN_LIMIT, 10)
    : 100_000;

  return {
    nodeEnv,
    logLevel: process.env.LOG_LEVEL || "info",
    port,
    databaseUrl,
    quotaPeriodDays,
    demoRequestLimit,
    demoTokenLimit,
    openaiApiKey: process.env.OPENAI_API_KEY || undefined,
    embeddingModel: process.env.EMBEDDING_MODEL || "text-embedding-3-large",
    anthropicApiKey: process.env.ANTHROPIC_API_KEY || undefined,
    answerModel: process.env.ANSWER_MODEL || "claude-sonnet-5-6",
    rewriteModel: process.env.REWRITE_MODEL || "claude-haiku-5-5",
  };
}
