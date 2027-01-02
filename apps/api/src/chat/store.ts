import type { Turn } from "@regula/rag";
import type { Language } from "@regula/shared";
import { and, asc, desc, eq, max } from "drizzle-orm";
import type { CitedAnswer } from "../answer/cited";
import { getDb } from "../db";
import { conversations, messages } from "../db/schema";

export type Conversation = typeof conversations.$inferSelect;
export type Message = typeof messages.$inferSelect;

const MAX_LISTED = 100;
const MAX_TITLE_LENGTH = 80;

/** Only finds the user's own conversations, as do the other functions here. */
function owned(userId: string, id: string) {
  return and(eq(conversations.id, id), eq(conversations.userId, userId));
}

/** The user's latest conversations, newest first. */
export async function listConversations(
  userId: string,
): Promise<Conversation[]> {
  return getDb()
    .select()
    .from(conversations)
    .where(eq(conversations.userId, userId))
    .orderBy(desc(conversations.updatedAt))
    .limit(MAX_LISTED);
}

export async function getConversation(
  userId: string,
  id: string,
): Promise<{ conversation: Conversation; messages: Message[] } | null> {
  const [conversation] = await getDb()
    .select()
    .from(conversations)
    .where(owned(userId, id));
  if (!conversation) return null;
  const rows = await getDb()
    .select()
    .from(messages)
    .where(eq(messages.conversationId, id))
    .orderBy(asc(messages.position));
  return { conversation, messages: rows };
}

export async function deleteConversation(
  userId: string,
  id: string,
): Promise<boolean> {
  const deleted = await getDb()
    .delete(conversations)
    .where(owned(userId, id))
    .returning({ id: conversations.id });
  return deleted.length > 0;
}

/** Questions and answers are always saved in pairs. */
export function toTurns(rows: Message[]): Turn[] {
  const turns: Turn[] = [];
  for (let i = 0; i + 1 < rows.length; i += 2) {
    turns.push({ question: rows[i].content, answer: rows[i + 1].content });
  }
  return turns;
}

export interface NewTurn {
  userId: string;
  /** Null starts a new conversation */
  conversationId: string | null;
  language: Language;
  question: string;
  askedAt: Date;
  answer: CitedAnswer;
  tokensIn: number;
  tokensOut: number;
}

/** Returns null if the conversation was deleted while it was answered. */
export async function saveTurn(
  turn: NewTurn,
): Promise<{ conversation: Conversation; message: Message } | null> {
  const { userId, conversationId, question } = turn;
  const now = new Date();
  return getDb().transaction(async (tx) => {
    // The update also locks the conversation, so positions cannot collide
    const [conversation] = conversationId
      ? await tx
          .update(conversations)
          .set({ updatedAt: now })
          .where(owned(userId, conversationId))
          .returning()
      : await tx
          .insert(conversations)
          .values({
            userId,
            title: toTitle(question),
            language: turn.language,
            createdAt: turn.askedAt,
            updatedAt: now,
          })
          .returning();
    if (!conversation) return null;

    const [last] = await tx
      .select({ position: max(messages.position) })
      .from(messages)
      .where(eq(messages.conversationId, conversation.id));
    const position = (last.position ?? -1) + 1;
    await tx.insert(messages).values({
      conversationId: conversation.id,
      position,
      role: "user",
      content: question,
      createdAt: turn.askedAt,
    });
    const [message] = await tx
      .insert(messages)
      .values({
        conversationId: conversation.id,
        position: position + 1,
        role: "assistant",
        content: turn.answer.parts.map((part) => part.text).join(""),
        sourcesJson: turn.answer,
        tokensIn: turn.tokensIn,
        tokensOut: turn.tokensOut,
        createdAt: now,
      })
      .returning();
    return { conversation, message };
  });
}

function toTitle(question: string): string {
  const title = question.replace(/\s+/g, " ");
  return title.length > MAX_TITLE_LENGTH
    ? `${title.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…`
    : title;
}
