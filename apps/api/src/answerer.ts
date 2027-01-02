import { loadConfig } from "@regula/config";
import {
  createClaudeAnswerer,
  createClaudeRewriter,
  type Answerer,
  type Rewriter,
} from "@regula/rag";

/** Creates the configured answerer. Fails if there is no API key. */
export function createAnswerer(model?: string): Answerer {
  return createClaudeAnswerer({
    apiKey: requireKey(),
    model: model ?? loadConfig().answerModel,
  });
}

/** Creates the configured rewriter. Fails if there is no API key. */
export function createRewriter(): Rewriter {
  return createClaudeRewriter({
    apiKey: requireKey(),
    model: loadConfig().rewriteModel,
  });
}

function requireKey(): string {
  const { anthropicApiKey } = loadConfig();
  if (!anthropicApiKey) {
    throw new Error("ANTHROPIC_API_KEY is required. Set it in your .env file.");
  }
  return anthropicApiKey;
}
