// Speed and accuracy, part E: can one Realtime connection wait, set up and unused, for five minutes?
//
// The app would keep one ready after she uses it, so the next press doesn't wait about 1.7 s for a new one.
// This asks OpenAI, through the APP'S OWN path (openRealtime + transcriptionSession):
//   - does a connection with nothing said on it stay open for five minutes, with and without a ping a minute?
//   - how long does a ping take to be answered, which is what the app would check at the press?
//   - does the session still answer after the wait (the same session.update, answered session.updated)?
//   - does anything on it use tokens? Every event type that arrives is counted, and any `usage` is reported.
//
// What it sends: the session set-up the app sends at every press, and pings. No audio, no request, so no
// tokens: it costs nothing. The key comes from .env and is never printed.
//
//   REAL_MODEL=1 npx vite-node scripts/spare-connection-recon.ts              # about 5 and a half minutes
//   REAL_MODEL=1 npx vite-node scripts/spare-connection-recon.ts --minutes 10

import "dotenv/config";
import WebSocket from "ws";
import { ownKeys, realtimeUrl } from "../src/core/credentials.ts";
import { realtimeAvailability } from "../src/core/llm/realtime/availability.ts";
import { transcriptionSession } from "../src/core/llm/realtime/protocol.ts";
import { realModelGate } from "../tests/eval/realModel.ts";

const gate = realModelGate({
  name: "spare-connection-recon",
  plannedCalls: 0,
  selected: true,
  howToRun: "REAL_MODEL=1 npx vite-node scripts/spare-connection-recon.ts",
  env: process.env as Record<string, string | undefined>,
});
console.log(gate.line);
if (!gate.real) process.exit(0);
const at = process.argv.indexOf("--minutes");
const minutes = at >= 0 ? Number(process.argv[at + 1]) : 5;

const availability = realtimeAvailability(process.env);
if (!availability.available) {
  console.log(`Realtime isn't available here: ${availability.reason}`);
  process.exit(1);
}
const { model, transcribeModel } = availability;
const { apiKey, baseURL } = ownKeys(process.env).openai();
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

class Kept {
  readonly events = new Map<string, number>();
  usage = 0;
  closed: number | null = null;
  readonly socket: WebSocket;
  private updated: (() => void) | null = null;
  constructor(readonly name: string) {
    this.socket = new WebSocket(realtimeUrl(baseURL, model), { headers: { Authorization: `Bearer ${apiKey}` } });
    this.socket.on("error", () => undefined);
    this.socket.on("close", (code) => (this.closed = code));
    this.socket.on("message", (data) => {
      const event = JSON.parse(String(data)) as { type?: string; response?: { usage?: unknown }; usage?: unknown };
      const type = event.type ?? "?";
      this.events.set(type, (this.events.get(type) ?? 0) + 1);
      if (event.usage !== undefined || event.response?.usage !== undefined) this.usage += 1;
      if (type === "session.updated") this.updated?.();
    });
  }
  opened(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket.once("open", () => resolve());
      this.socket.once("close", () => reject(new Error("closed")));
    });
  }
  async setUp(): Promise<number | null> {
    const t0 = performance.now();
    const answered = new Promise<number>((resolve) => (this.updated = () => resolve(Math.round(performance.now() - t0))));
    if (this.socket.readyState !== WebSocket.OPEN) return null;
    this.socket.send(JSON.stringify(transcriptionSession(model, transcribeModel)));
    return await Promise.race([answered, wait(10_000).then(() => null)]);
  }
  async ping(): Promise<number | null> {
    if (this.socket.readyState !== WebSocket.OPEN) return null;
    const t0 = performance.now();
    const pong = new Promise<number>((resolve) => this.socket.once("pong", () => resolve(Math.round(performance.now() - t0))));
    this.socket.ping();
    return await Promise.race([pong, wait(5_000).then(() => null)]);
  }
}

const pinged = new Kept("pinged every minute");
const left = new Kept("left alone");
await Promise.all([pinged.opened(), left.opened()]);
console.log(`set up in ${await pinged.setUp()} ms and ${await left.setUp()} ms; now waiting ${minutes} minutes with nothing said`);
for (let minute = 1; minute <= minutes; minute += 1) {
  await wait(60_000);
  console.log(`after ${minute} min: ping answered in ${await pinged.ping()} ms; the one left alone is ${left.closed === null ? "open" : `closed (${left.closed})`}`);
}
for (const kept of [pinged, left]) {
  const pings = [await kept.ping(), await kept.ping(), await kept.ping()];
  console.log(
    `${kept.name}: ${kept.closed === null ? "open" : `closed (${kept.closed})`}; pings ${pings.join(", ")} ms; ` +
      `set-up answered again in ${await kept.setUp()} ms; events ${[...kept.events].map(([type, n]) => `${type} ${n}`).join(", ")}; events with usage ${kept.usage}`,
  );
  kept.socket.close(1000);
}
await wait(500);
process.exit(0);
