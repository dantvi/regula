import { randomUUID } from "crypto";
import http from "http";
import type { IncomingMessage, ServerResponse } from "http";
import { loadConfig } from "@regula/config";
import { checkDbConnection } from "./db";
import { logger } from "./logger";
import { sendError } from "./utils/http";
import { setCookieOptions } from "./utils/cookie";
import * as authRoutes from "./routes/auth";
import * as settingsRoutes from "./routes/settings";
import * as usageRoutes from "./routes/usage";
import * as conversationRoutes from "./routes/conversations";
import type { ChatServices } from "./chat/ask";
import type { AuthRequest } from "./middleware/auth";

/** Other ids do not exist, and would make the database query fail */
const CONVERSATION_PATH =
  /^\/conversations\/([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})(\/messages)?$/i;

function getPathname(url: string | undefined): string {
  if (!url) return "/";
  const q = url.indexOf("?");
  return q === -1 ? url : url.slice(0, q);
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  nodeEnv: string,
  services?: ChatServices,
): Promise<void> {
  const method = req.method ?? "GET";

  if (path === "/health" && method === "GET") {
    const dbStatus = (await checkDbConnection()) ? "up" : "down";
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, db: dbStatus }));
    return;
  }

  if (path === "/auth/register" && method === "POST") {
    await authRoutes.handleRegister(req, res);
    return;
  }
  if (path === "/auth/login" && method === "POST") {
    await authRoutes.handleLogin(req, res);
    return;
  }
  if (path === "/auth/logout" && method === "POST") {
    await authRoutes.handleLogout(req as AuthRequest, res);
    return;
  }
  if (path === "/auth/me" && method === "GET") {
    await authRoutes.handleMe(req as AuthRequest, res);
    return;
  }
  if (path === "/settings" && method === "PATCH") {
    await settingsRoutes.handlePatchSettings(req as AuthRequest, res);
    return;
  }
  if (path === "/usage/me" && method === "GET") {
    await usageRoutes.handleGetUsageMe(req as AuthRequest, res);
    return;
  }
  if (path === "/conversations" && method === "GET") {
    await conversationRoutes.handleList(req as AuthRequest, res);
    return;
  }
  if (path === "/conversations" && method === "POST") {
    await conversationRoutes.handleAsk(req as AuthRequest, res, null, services);
    return;
  }
  const [, id, messages] = CONVERSATION_PATH.exec(path) ?? [];
  if (id && messages && method === "POST") {
    await conversationRoutes.handleAsk(req as AuthRequest, res, id, services);
    return;
  }
  if (id && !messages && method === "GET") {
    await conversationRoutes.handleGet(req as AuthRequest, res, id);
    return;
  }
  if (id && !messages && method === "DELETE") {
    await conversationRoutes.handleDelete(req as AuthRequest, res, id);
    return;
  }
  if (
    nodeEnv !== "production" &&
    path === "/usage/_debug/add-tokens" &&
    method === "POST"
  ) {
    await usageRoutes.handleDebugAddTokens(req as AuthRequest, res);
    return;
  }

  sendError(res, 404, "system.not_found");
}

/** Without services, questions use the models in the configuration. */
export function createServer(services?: ChatServices): http.Server {
  const { nodeEnv } = loadConfig();
  setCookieOptions({ secure: nodeEnv === "production" });

  return http.createServer(async (req, res) => {
    const start = performance.now();
    const path = getPathname(req.url);
    const requestId = randomUUID();
    res.setHeader("X-Request-Id", requestId);

    res.on("close", () => {
      const level =
        res.statusCode >= 500 ? "error" : path === "/health" ? "debug" : "info";
      logger[level]("request", {
        request_id: requestId,
        method: req.method,
        path,
        status: res.statusCode,
        duration_ms: Math.round(performance.now() - start),
        user_id: (req as AuthRequest).user?.id,
        aborted: res.writableFinished ? undefined : true,
      });
    });

    try {
      await handleRequest(req, res, path, nodeEnv, services);
    } catch (error) {
      logger.error("Unhandled request error", { request_id: requestId, error });
      if (res.headersSent) res.destroy();
      else sendError(res, 500, "system.internal");
    }
  });
}
