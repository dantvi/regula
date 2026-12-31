import {
  EMBEDDING_DIMENSIONS,
  type Embedder,
  type EmbeddingResult,
} from "./embedder";

const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const MAX_ATTEMPTS = 5;
const MAX_WAIT_MS = 60_000;
const TIMEOUT_MS = 60_000;

export interface OpenAiOptions {
  apiKey: string;
  model: string;
  baseUrl?: string;
  /** Waits between attempts. Replaced in tests. */
  sleep?: (ms: number) => Promise<void>;
}

interface EmbeddingsResponse {
  data: { index: number; embedding: number[] }[];
  usage: { total_tokens: number };
}

class ApiError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly waitMs?: number,
  ) {
    super(message);
  }
}

function parseWait(headers: Headers): number | undefined {
  const ms = Number(headers.get("retry-after-ms") ?? NaN);
  if (ms >= 0) return ms;
  const value = headers.get("retry-after");
  if (!value) return undefined;
  const seconds = Number(value);
  if (seconds >= 0) return seconds * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

function errorCode(body: string): string | undefined {
  try {
    const { error } = JSON.parse(body) as {
      error?: { code?: string; type?: string };
    };
    return error?.code ?? error?.type;
  } catch {
    return undefined; // Not JSON, such as an error page from a proxy
  }
}

function toApiError(res: Response, body: string): ApiError {
  const code = errorCode(body);
  // Other 429 errors are about billing or spend limits, which waiting won't fix
  const retryable =
    res.headers.get("x-should-retry") !== "false" &&
    (res.status >= 500 ||
      (res.status === 429 &&
        (code === undefined ||
          ["rate_limit_exceeded", "slow_down", "rate_limit_error"].includes(
            code,
          ))));
  // The API's own message is left out, since it can quote part of the key
  return new ApiError(
    `OpenAI embeddings request failed: ${res.status}${code ? ` ${code}` : ""}`,
    retryable,
    parseWait(res.headers),
  );
}

export function createOpenAiEmbedder(options: OpenAiOptions): Embedder {
  const { apiKey, model } = options;
  const url = `${options.baseUrl ?? DEFAULT_BASE_URL}/embeddings`;
  const sleep =
    options.sleep ??
    ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  async function request(texts: string[]): Promise<EmbeddingResult> {
    let res: Response;
    let body: string;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          input: texts,
          dimensions: EMBEDDING_DIMENSIONS,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      // The connection can also fail while the body is being read
      body = await res.text();
    } catch (error) {
      const cause = (error as { cause?: { code?: string } }).cause?.code;
      throw new ApiError(
        `OpenAI embeddings request failed: ${cause ?? (error as Error).name}`,
        true,
      );
    }
    if (!res.ok) throw toApiError(res, body);

    const { data, usage } = JSON.parse(body) as EmbeddingsResponse;
    const vectors: number[][] = [];
    for (const { index, embedding } of data) vectors[index] = embedding;
    for (let i = 0; i < texts.length; i++) {
      if (vectors[i]?.length !== EMBEDDING_DIMENSIONS) {
        throw new Error(`OpenAI returned no valid vector for text ${i}`);
      }
    }
    return { vectors, tokens: usage.total_tokens };
  }

  return {
    model,
    // These models treat documents and queries alike
    async embed(texts) {
      if (texts.length === 0) return { vectors: [], tokens: 0 };
      for (let attempt = 1; ; attempt++) {
        try {
          return await request(texts);
        } catch (error) {
          if (
            !(error instanceof ApiError) ||
            !error.retryable ||
            attempt === MAX_ATTEMPTS
          ) {
            throw error;
          }
          const backoff = 1000 * 2 ** (attempt - 1) * (1 + Math.random());
          const wait = error.waitMs ?? backoff;
          // A longer wait than this means a daily limit, so give up instead
          if (wait > MAX_WAIT_MS) throw error;
          await sleep(wait);
        }
      }
    },
  };
}
