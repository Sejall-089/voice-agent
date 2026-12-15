// M42 live finding F4 — how long does a Realtime connection take, step by step, right after a start?
//
// A tester's first three spoken tries after setup each timed out ("not connected (timeout)"), and the
// fourth worked. One 5 s wait (CONNECT_TIMEOUT_MS) covers the whole connection, so this measures
// where the time goes, with NO 5 s cut (30 s instead), so a slow step shows its real length:
//
//   lookup → TCP connect → TLS → the HTTP upgrade (socket open) → session.updated (set up)
//
// COLD: each trial is a fresh process, as the app is after a start: no TLS session, no sockets.
// WARM: then several connections back to back in one process, through the APP'S OWN path
// (openRealtime + RealtimeSession.start, timed with ConnectTiming exactly as main.ts does).
//
// The cold trials open the socket with `ws` directly, the same URL and header openRealtime builds
// (realtimeUrl, credentials as the app resolves them), so the socket's own events can be timed.
//
// What it sends: the session set-up the app sends at every press (transcriptionSession), and
// nothing else. No audio, no request, so no tokens: it costs nothing. The key comes from .env and
// is never printed; an error is reported by its code only (a wrong key's message quotes the key).
//
// Behind the real-model gate like every script that reaches OpenAI: without REAL_MODEL=1 it says what it
// would do and connects to nothing. The gate's estimate prices each connection as a planning call, which
// is far over: a connection with no audio uses no tokens.
//
//   REAL_MODEL=1 npx vite-node scripts/realtime-connect-recon.ts                 # 5 cold, 5 warm
//   REAL_MODEL=1 npx vite-node scripts/realtime-connect-recon.ts --cold 8 --warm 3
//   (internal) --child   one cold trial, one JSON line

import "dotenv/config";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { ownKeys, realtimeUrl } from "../src/core/credentials.ts";
import { realtimeAvailability } from "../src/core/llm/realtime/availability.ts";
import { ConnectTiming } from "../src/core/llm/realtime/connectTiming.ts";
import { transcriptionSession } from "../src/core/llm/realtime/protocol.ts";
import { RealtimeSession } from "../src/core/llm/realtime/session.ts";
import { openRealtime } from "../src/main/realtime/RealtimeConnection.ts";
import { realModelGate } from "../tests/eval/realModel.ts";

const LIMIT_MS = 30_000;
const args = process.argv.slice(2);
const option = (name: string, fallback: number): number => {
  const at = args.indexOf(name);
  return at >= 0 ? Number(args[at + 1]) : fallback;
};

const isChild = args.includes("--child");
const gate = realModelGate({
  name: "realtime-connect-recon",
  plannedCalls: isChild ? 1 : option("--cold", 5) + option("--warm", 5),
  selected: true,
  howToRun: "REAL_MODEL=1 npx vite-node scripts/realtime-connect-recon.ts",
  env: process.env as Record<string, string | undefined>,
});
if (!isChild) console.log(gate.line);
if (!gate.real) process.exit(0);

const availability = realtimeAvailability(process.env);
if (!availability.available) {
  console.log(`Realtime isn't available here: ${availability.reason}`);
  process.exit(1);
}
const { model, transcribeModel } = availability;

interface Trial {
  lookup: number | null;
  connect: number | null;
  tls: number | null;
  open: number | null;
  ready: number | null;
  failed: string | null;
}

function coldTrial(): Promise<Trial> {
  return new Promise((resolve) => {
    const { apiKey, baseURL } = ownKeys(process.env).openai();
    const t0 = performance.now();
    const at = (): number => Math.round(performance.now() - t0);
    const trial: Trial = { lookup: null, connect: null, tls: null, open: null, ready: null, failed: null };
    const socket = new WebSocket(realtimeUrl(baseURL, model), { headers: { Authorization: `Bearer ${apiKey}` } });
    const done = (failed: string | null): void => {
      clearTimeout(timer);
      trial.failed = failed;
      socket.terminate();
      resolve(trial);
    };
    const timer = setTimeout(() => done(`no answer in ${LIMIT_MS} ms`), LIMIT_MS);
    const request = (socket as unknown as { _req?: import("node:http").ClientRequest })._req;
    request?.on("socket", (raw) => {
      raw.on("lookup", () => (trial.lookup ??= at()));
      raw.on("connect", () => (trial.connect ??= at()));
      raw.on("secureConnect", () => (trial.tls ??= at()));
    });
    socket.on("unexpected-response", (_req, response) => done(`http_${response.statusCode ?? 0}`));
    socket.on("error", (error: NodeJS.ErrnoException) => done(error.code ?? "error"));
    socket.on("open", () => {
      trial.open = at();
      socket.send(JSON.stringify(transcriptionSession(model, transcribeModel)));
    });
    socket.on("message", (data) => {
      let event: { type?: string; error?: { code?: string } };
      try {
        event = JSON.parse(String(data));
      } catch {
        return;
      }
      if (event.type === "session.updated") {
        trial.ready = at();
        done(null);
      } else if (event.type === "error") {
        done(`error event: ${event.error?.code ?? "no code"}`);
      }
    });
  });
}

const show = (n: number | null): string => (n === null ? "    -" : String(n).padStart(5));

if (isChild) {
  console.log(JSON.stringify(await coldTrial()));
  process.exit(0);
}

const cold = option("--cold", 5);
const warm = option("--warm", 5);
console.log(`model ${model}, hears with ${transcribeModel}; times in ms from the start of the connection`);
console.log(`\nCOLD, a fresh process each (${cold}), 3 s apart`);
console.log("  trial  lookup  tcp    tls    open   ready  (over 5000 = the app would have given up)");
const readies: number[] = [];
for (let i = 1; i <= cold; i++) {
  // A fresh node running vite-node on this same file: cold in everything but the OS's own DNS cache.
  const run = spawnSync(process.execPath, [fileURLToPath(new URL("../node_modules/vite-node/vite-node.mjs", import.meta.url)), fileURLToPath(import.meta.url), "--child"], {
    encoding: "utf8",
    timeout: LIMIT_MS + 15_000,
  });
  const line = (run.stdout ?? "").trim().split("\n").pop() ?? "";
  let trial: Trial | null = null;
  try {
    trial = JSON.parse(line) as Trial;
  } catch {
    console.log(`  ${i}      the child said nothing usable (exit ${run.status})`);
  }
  if (trial !== null) {
    const over = trial.ready !== null && trial.ready > 5_000 ? "  OVER" : "";
    console.log(`  ${i}     ${show(trial.lookup)}  ${show(trial.connect)}  ${show(trial.tls)}  ${show(trial.open)}  ${show(trial.ready)}${over}${trial.failed === null ? "" : `  failed: ${trial.failed}`}`);
    if (trial.ready !== null) readies.push(trial.ready);
  }
  if (i < cold) await new Promise((r) => setTimeout(r, 3_000));
}

console.log(`\nWARM, the app's own path in one process (${warm}), back to back`);
for (let i = 1; i <= warm; i++) {
  const timing = new ConnectTiming(() => Math.round(performance.now()));
  try {
    const session = await RealtimeSession.start(
      () =>
        openRealtime(model, ownKeys(process.env).openai(), LIMIT_MS).then((transport) => {
          timing.socketOpened();
          return transport;
        }),
      model,
      transcribeModel,
      { connectMs: LIMIT_MS },
    );
    timing.sessionReady();
    console.log(`  ${i}  ${timing.connected()}`);
    session.close();
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    console.log(`  ${i}  not connected ${timing.failed(typeof code === "string" ? code : "error")}`);
  }
}

if (readies.length > 0) {
  const sorted = [...readies].sort((a, b) => a - b);
  console.log(`\ncold ready: fastest ${sorted[0]} ms, slowest ${sorted[sorted.length - 1]} ms, over 5000 ms: ${readies.filter((r) => r > 5_000).length} of ${readies.length}`);
}
process.exit(0);
