import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Listener } from "../../core/google/GoogleSignIn.ts";

// The address Google sends her browser back to: on this PC only, at a port Windows picks, for as long as one sign-in waits.
export async function listenOnThisPc(answer: (url: URL) => Promise<string | null>): Promise<Listener> {
  const server = createServer((request, response) => {
    const reply = (status: number, sentence: string): void => {
      response.writeHead(status, {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
        // The address has Google's code in it.
        "referrer-policy": "no-referrer",
        "cache-control": "no-store",
        connection: "close",
      });
      response.end(page(sentence));
    };
    if (request.method !== "GET") return reply(404, NOTHING);
    let url: URL;
    try {
      url = new URL(request.url ?? "/", "http://127.0.0.1");
    } catch {
      return reply(404, NOTHING);
    }
    answer(url).then(
      (sentence) => (sentence === null ? reply(404, NOTHING) : reply(200, sentence)),
      () => reply(500, "That didn't work. Go back to Voice Agent and try again."),
    );
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    // The answer being written is finished first.
    close: () => void server.close(),
  };
}

const NOTHING = "There's nothing here.";

// `sentence` is always one of the app's own.
const page = (sentence: string): string =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><title>Voice Agent</title>` +
  `<body style="font-family:Segoe UI,system-ui;padding:3rem;color-scheme:light dark"><h2>Voice Agent</h2>` +
  `<p>${sentence.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p><p>You can close this tab.</p></body></html>`;

export const randomToken = (): string => randomBytes(32).toString("base64url");
export const sha256Url = (value: string): string => createHash("sha256").update(value).digest("base64url");
