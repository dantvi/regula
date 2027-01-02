import type { ServerResponse } from "http";

/** Starts a stream of server-sent events and returns the function to send them. */
export function startEvents(
  res: ServerResponse,
): (event: string, data: unknown) => void {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    // no-transform keeps proxies from holding back events to compress them
    "Cache-Control": "no-cache, no-transform",
  });
  res.flushHeaders();
  return (event, data) => {
    // Writing after the client has left would raise an error
    if (res.destroyed) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
}
