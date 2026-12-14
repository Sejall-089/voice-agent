import WebSocket from "ws";
import { realtimeUrl, type OpenAICredentials } from "../../core/credentials.ts";
import { RealtimeError } from "../../core/errors.ts";
import type { RealtimeEvent, RealtimeTransport } from "../../core/llm/realtime/protocol.ts";

// The Realtime socket (M37b): `ws`, in main, because the renderer's CSP blocks the network and
// core must not import a transport. Everything about what is SENT and what an answer MEANS is in
// core (src/core/llm/realtime/) and tested there over a fake; this file only moves bytes.
//
// The key goes in the Authorization header and nowhere else: never into the URL, never into a
// log line. A failure becomes a RealtimeError with a code (`http_401`, `ECONNREFUSED`, `timeout`)
// — never the server's message, which for a wrong key quotes the key (recon, M37a).

const token = (value: unknown): string =>
  typeof value === "string" && /^[A-Za-z0-9_.-]{1,40}$/.test(value) ? value : "unreachable";

export function openRealtime(
  model: string,
  { apiKey, baseURL }: OpenAICredentials,
  timeoutMs = 5_000,
): Promise<RealtimeTransport> {
  return new Promise<RealtimeTransport>((resolve, reject) => {
    const socket = new WebSocket(realtimeUrl(baseURL, model), {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    let settled = false;
    const fail = (code: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.terminate();
      reject(new RealtimeError("connect", code));
    };
    const timer = setTimeout(() => fail("timeout"), timeoutMs);

    socket.on("unexpected-response", (_request, response) => fail(`http_${response.statusCode ?? 0}`));
    socket.on("error", (error: NodeJS.ErrnoException) => fail(token(error.code)));
    socket.on("open", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(transportOver(socket));
    });
  });
}

function transportOver(socket: WebSocket): RealtimeTransport {
  const eventListeners: ((event: RealtimeEvent) => void)[] = [];
  const closeListeners: ((info: { code: number; reason: string }) => void)[] = [];

  socket.on("message", (data) => {
    let event: RealtimeEvent;
    try {
      event = JSON.parse(String(data)) as RealtimeEvent;
    } catch {
      return; // Not an event; nothing waits on it.
    }
    if (typeof event.type !== "string") return;
    for (const listener of eventListeners) listener(event);
  });
  socket.on("close", (code) => {
    // The reason text is the server's; only the code is passed on.
    for (const listener of closeListeners) listener({ code, reason: "" });
  });
  // After `open`, an error is followed by `close`, which is what the session acts on.
  socket.on("error", () => undefined);

  return {
    send(event) {
      if (socket.readyState !== WebSocket.OPEN) throw new Error("the Realtime socket is not open");
      socket.send(JSON.stringify(event));
    },
    onEvent(listener) {
      eventListeners.push(listener);
    },
    onClose(listener) {
      closeListeners.push(listener);
    },
    close() {
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close(1000);
    },
  };
}
