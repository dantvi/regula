import type { Answerer, Embedder, Rewriter, Turn } from "@regula/rag";
import type { AuthUser, ErrorCode } from "@regula/shared";
import { answerQuestion } from "../answer/answer";
import { toCited } from "../answer/cited";
import { createAnswerer, createRewriter } from "../answerer";
import { createEmbedder } from "../embedder";
import { logger } from "../logger";
import { recordTokenUsage } from "../usage/enforce";
import { saveTurn, type Conversation, type Message } from "./store";

/** How much of the conversation the models see, which also limits the cost */
const MAX_TURNS = 5;

export interface ChatServices {
  embedder: Embedder;
  answerer: Answerer;
  rewriter: Rewriter;
}

/** Fails if an API key is missing. */
export function createChatServices(): ChatServices {
  return {
    embedder: createEmbedder(),
    answerer: createAnswerer(),
    rewriter: createRewriter(),
  };
}

export interface Ask {
  user: AuthUser;
  /** Null starts a new conversation */
  conversationId: string | null;
  turns: Turn[];
  question: string;
  onText: (text: string) => void;
}

export type AskResult =
  | { ok: true; conversation: Conversation; message: Message }
  | { ok: false; code: ErrorCode };

/** Answers and saves a question. All tokens count, also without an answer. */
export async function ask(
  { embedder, answerer, rewriter }: ChatServices,
  { user, conversationId, turns, question, onText }: Ask,
): Promise<AskResult> {
  const askedAt = new Date();
  const history = turns.slice(-MAX_TURNS);
  let tokensIn = 0;
  let tokensOut = 0;
  const count = async (used: { tokensIn: number; tokensOut: number }) => {
    tokensIn += used.tokensIn;
    tokensOut += used.tokensOut;
    await recordTokenUsage(user.id, {
      inputTokens: used.tokensIn,
      outputTokens: used.tokensOut,
    });
  };

  let searchFor = question;
  if (history.length > 0) {
    const rewritten = await rewriter.rewrite(question, history);
    await count(rewritten);
    searchFor = rewritten.question;
  }

  const { answer, sources, notSearched } = await answerQuestion(
    embedder,
    answerer,
    question,
    { searchFor, history, onText },
  );
  if (notSearched > 0) {
    logger.warn("Some chunks have no vector and were not searched", {
      not_searched: notSearched,
    });
  }
  if (!answer) throw new Error("No regulations to answer from. Run ingest.");
  await count(answer);
  if (answer.status !== "complete") {
    return { ok: false, code: `answer.${answer.status}` };
  }

  const saved = await saveTurn({
    userId: user.id,
    conversationId,
    language: user.preferredLanguage,
    question,
    askedAt,
    answer: toCited(answer, sources),
    tokensIn,
    tokensOut,
  });
  return saved
    ? { ok: true, ...saved }
    : { ok: false, code: "system.not_found" };
}
