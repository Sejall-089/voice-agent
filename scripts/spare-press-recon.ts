// Speed and accuracy, part E: a press on a connection kept ready, against a press that opens its own.
//
// Through the APP'S OWN classes (RealtimePress, SpareSession, openRealtime), against OpenAI:
//   1. presses that open their own connection, and how long until each can be used;
//   2. presses on the one kept ready;
//   3. a press whose kept connection died while it waited (its socket is cut here): it must get a new one.
//
// What it sends: the session set-up, as at every press. No audio and no request, so no tokens: it costs nothing.
// The key comes from .env and is never printed. About half a minute.
//
//   REAL_MODEL=1 npx vite-node scripts/spare-press-recon.ts

import "dotenv/config";
import { ownKeys } from "../src/core/credentials.ts";
import { realtimeAvailability } from "../src/core/llm/realtime/availability.ts";
import { RealtimePress } from "../src/core/llm/realtime/press.ts";
import type { RealtimeTransport } from "../src/core/llm/realtime/protocol.ts";
import { RealtimeSession } from "../src/core/llm/realtime/session.ts";
import { SPARE_WAIT_MS, SpareSession } from "../src/core/llm/realtime/spare.ts";
import { openRealtime } from "../src/main/realtime/RealtimeConnection.ts";
import { realModelGate } from "../tests/eval/realModel.ts";

const gate = realModelGate({
  name: "spare-press-recon",
  plannedCalls: 0,
  selected: true,
  howToRun: "REAL_MODEL=1 npx vite-node scripts/spare-press-recon.ts",
  env: process.env as Record<string, string | undefined>,
});
console.log(gate.line);
if (!gate.real) process.exit(0);
const found = realtimeAvailability(process.env);
if (!found.available) {
  console.log(`Realtime isn't available here: ${found.reason}`);
  process.exit(1);
}
const { model, transcribeModel } = found;
const keys = ownKeys(process.env).openai();
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

let opened = 0;
let last: RealtimeTransport | null = null;
const connect = (): Promise<RealtimeSession> =>
  RealtimeSession.start(
    async () => {
      opened += 1;
      return (last = await openRealtime(model, keys));
    },
    model,
    transcribeModel,
  );
const said: string[] = [];
const spare = new SpareSession({ open: connect, wanted: () => true, log: (line) => said.push(line) });

async function press(keepOne: boolean): Promise<{ ms: number; ok: boolean; opened: number }> {
  const before = opened;
  const started = performance.now();
  const one = new RealtimePress(
    () => spare.takeOrOpen((session, withinMs) => session.setUp(model, transcribeModel, null, withinMs), connect),
    5_000 + SPARE_WAIT_MS,
    (code) => said.push(`not connected: ${code}`),
    keepOne ? { onOver: () => spare.prepare() } : {},
  );
  const session = await one.ready();
  const ms = Math.round(performance.now() - started);
  const used = opened - before;
  one.close();
  return { ms, ok: session !== null, opened: used };
}
const median = (all: number[]): number => [...all].sort((a, b) => a - b)[Math.floor(all.length / 2)] ?? 0;

const own: number[] = [];
for (let i = 0; i < 4; i += 1) own.push((await press(false)).ms);
console.log(`its own connection: ${own.join(", ")} ms (median ${median(own)})`);

await press(true);
await wait(2_500);
const kept: number[] = [];
let wrong = 0;
for (let i = 0; i < 4; i += 1) {
  const one = await press(true);
  if (!one.ok || one.opened !== 0) wrong += 1;
  kept.push(one.ms);
  await wait(2_500);
}
console.log(`the one kept ready: ${kept.join(", ")} ms (median ${median(kept)}); ${wrong === 0 ? "every press used it" : `${wrong} did NOT use it`}`);

last!.close();
await wait(500);
const dead = await press(false);
console.log(`the kept one had died: ${dead.ok && dead.opened === 1 ? "a new one was opened" : "WRONG"}, ${dead.ms} ms`);
for (const line of new Set(said.map((one) => one.replace(/\d+ ms/, "N ms")))) console.log(line);
spare.drop(null);
console.log(wrong === 0 && dead.ok && dead.opened === 1 ? "ALL PASSED" : "FAILED");
process.exit(0);
