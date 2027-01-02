import type { ServerResponse } from "http";
import { sourceLabel } from "@regula/rag";
import { ask, createChatServices, type ChatServices } from "../chat/ask";
import {
  deleteConversation,
  getConversation,
  listConversations,
  toTurns,
  type Conversation,
  type Message,
} from "../chat/store";
import { logger } from "../logger";
import { loadAuth, type AuthRequest } from "../middleware/auth";
import { requireQuota } from "../middleware/quota";
import { parseJson, sendError, sendJson } from "../utils/http";
import { startEvents } from "../utils/sse";

const MAX_QUESTION_LENGTH = 2_000;

/**
 * Users with a question being answered. One at a time keeps a conversation in
 * order, and keeps parallel questions from going far past the token limit.
 */
const answering = new Set<string>();

function conversationPayload(conversation: Conversation) {
  return {
    id: conversation.id,
    title: conversation.title,
    created_at: conversation.createdAt.toISOString(),
    updated_at: conversation.updatedAt.toISOString(),
  };
}

function messagePayload(message: Message) {
  const { id, role, content, createdAt, sourcesJson } = message;
  return {
    id,
    role,
    content,
    created_at: createdAt.toISOString(),
    ...(sourcesJson && {
      parts: sourcesJson.parts,
      sources: sourcesJson.sources.map((source) => ({
        label: sourceLabel(source),
        title: source.title,
        url: source.url,
        binding: source.binding,
        content: source.content,
      })),
    }),
  };
}

export async function handleList(
  req: AuthRequest,
  res: ServerResponse,
): Promise<void> {
  if (!(await loadAuth(req, res))) return;
  const rows = await listConversations(req.user!.id);
  sendJson(res, 200, { conversations: rows.map(conversationPayload) });
}

export async function handleGet(
  req: AuthRequest,
  res: ServerResponse,
  id: string,
): Promise<void> {
  if (!(await loadAuth(req, res))) return;
  const found = await getConversation(req.user!.id, id);
  if (!found) {
    sendError(res, 404, "system.not_found");
    return;
  }
  sendJson(res, 200, {
    conversation: conversationPayload(found.conversation),
    messages: found.messages.map(messagePayload),
  });
}

export async function handleDelete(
  req: AuthRequest,
  res: ServerResponse,
  id: string,
): Promise<void> {
  if (!(await loadAuth(req, res))) return;
  if (!(await deleteConversation(req.user!.id, id))) {
    sendError(res, 404, "system.not_found");
    return;
  }
  sendJson(res, 200, { ok: true });
}

async function readQuestion(req: AuthRequest): Promise<string | null> {
  try {
    const body = await parseJson<{ question?: unknown } | null>(req);
    const question = body?.question;
    if (typeof question !== "string") return null;
    if (question.includes("\0")) return null; // PostgreSQL cannot store it
    const text = question.trim();
    return text && text.length <= MAX_QUESTION_LENGTH ? text : null;
  } catch {
    return null;
  }
}

/**
 * Answers with server-sent events: "text" for each piece of text, and then
 * "done" with the saved answer and its sources, or "error". If the client
 * leaves, the answer is still finished and saved.
 */
export async function handleAsk(
  req: AuthRequest,
  res: ServerResponse,
  conversationId: string | null,
  configured?: ChatServices,
): Promise<void> {
  if (!(await loadAuth(req, res))) return;
  const user = req.user!;
  const question = await readQuestion(req);
  if (!question) {
    sendError(res, 400, "validation.invalid_request");
    return;
  }
  const services = configured ?? createChatServices();
  if (answering.has(user.id)) {
    sendError(res, 409, "answer.in_progress");
    return;
  }
  answering.add(user.id);
  try {
    const found = conversationId
      ? await getConversation(user.id, conversationId)
      : null;
    if (conversationId && !found) {
      sendError(res, 404, "system.not_found");
      return;
    }
    if (!(await requireQuota(req, res, { needsTokens: true }))) return;

    const send = startEvents(res);
    try {
      const result = await ask(services, {
        user,
        conversationId,
        turns: toTurns(found?.messages ?? []),
        question,
        onText: (text) => send("text", { text }),
      });
      if (result.ok) {
        send("done", {
          conversation: conversationPayload(result.conversation),
          message: messagePayload(result.message),
        });
      } else {
        send("error", { error: { code: result.code } });
      }
    } catch (error) {
      // The status is already sent, so the client needs an event
      logger.error("Answering failed", {
        request_id: res.getHeader("X-Request-Id"),
        error,
      });
      send("error", { error: { code: "system.internal" } });
    }
    res.end();
  } finally {
    answering.delete(user.id);
  }
}
