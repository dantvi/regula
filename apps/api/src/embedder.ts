import { loadConfig } from "@regula/config";
import { createOpenAiEmbedder, type Embedder } from "@regula/rag";

/** Creates the configured embedder. Fails if there is no API key. */
export function createEmbedder(): Embedder {
  const { openaiApiKey, embeddingModel } = loadConfig();
  if (!openaiApiKey) {
    throw new Error("OPENAI_API_KEY is required. Set it in your .env file.");
  }
  return createOpenAiEmbedder({ apiKey: openaiApiKey, model: embeddingModel });
}
