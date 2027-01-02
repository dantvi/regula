import {
  AnswerError,
  type Answerer,
  type Embedder,
  type Rewriter,
  type Turn,
} from "@regula/rag";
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

/**
 * Answers and saves a question. All known tokens count, also if it fails or
 * cannot be answered.
 */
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
    if (!rewritten.succeeded) {
      logger.warn("Follow-up question was searched for without rewriting");
    }
  }

  const { answer, sources, notSearched } = await answerQuestion(
    embedder,
    answerer,
    question,
    { searchFor, history, onText },
  ).catch(async (error) => {
    if (error instanceof AnswerError) await count(error);
    throw error;
  });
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

  // Would look like a success, and cannot be sent as history
  if (!answer.parts.some((part) => part.text.trim())) {
    throw new Error("The answer was empty");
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
