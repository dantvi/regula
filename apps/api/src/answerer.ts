import { loadConfig } from "@regula/config";
import { createClaudeAnswerer, type Answerer } from "@regula/rag";

/** Creates the configured answerer. Fails if there is no API key. */
export function createAnswerer(model?: string): Answerer {
  const { anthropicApiKey, answerModel } = loadConfig();
  if (!anthropicApiKey) {
    throw new Error("ANTHROPIC_API_KEY is required. Set it in your .env file.");
  }
  return createClaudeAnswerer({
    apiKey: anthropicApiKey,
    model: model ?? answerModel,
  });
}
