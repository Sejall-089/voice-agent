// M40b step 1 (plan approved by Sejal, 2026-12-10): WHICH TRANSCRIPTION MODELS DOES HER KEY HAVE,
// AND WHICH `session.update` SHAPES DOES EACH ONE ACCEPT?
//
// OpenAI shuts gpt-4o-mini-transcribe down on 2027-02-26. Its docs name `gpt-live-transcribe` or
// `gpt-transcribe` as the replacement and say both take `languages` (plural) in place of
// `language`, "don't send both". The app sends `language: "en"` (protocol.ts). Before any code
// changes, this asks the real server, through the app's OWN socket (openRealtime), what it does
// with each shape, so the fake in tests/realtimeFake.ts can be written from what the server does
// (CLAUDE.md: recon before fixtures; a fake's failure shape must match the real one).
//
// FREE. It reads the model list (ids only), then per model and shape opens one socket, sends ONE
// `session.update` and waits for `session.updated` or an `error`. No audio is sent and no response
// is asked for, so nothing is transcribed or generated. What is recorded:
//   - the echoed transcription config, or
//   - the error's `code`, `type` and `param` (a field path). NEVER its message: a wrong key's
//     message quotes the key (M37a).
// The key comes from .env and is never printed. It goes through the real-model gate all the same
// (tests/realModelGuard.test.ts): no REAL_MODEL=1, nothing is sent.
//
//   npx vite-node scripts/transcribe-models-recon.ts --out <dir>               # DRY: prints the plan
//   REAL_MODEL=1 npx vite-node scripts/transcribe-models-recon.ts --out <dir>  # free, sends no audio
//   add --shapes prompt to probe only the M41b vocabulary-hint shape (no fixture written with it)
//   add --save-fixtures to write the whole events to tests/fixtures/realtime/transcribe-shapes.json

import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ownKey } from "../src/core/credentials.ts";
import { openRealtime } from "../src/main/realtime/RealtimeConnection.ts";
import { REALTIME_SAMPLE_RATE, transcriptionSettings, type RealtimeEvent, type RealtimeTransport } from "../src/core/llm/realtime/protocol.ts";
import { readRealtimeModel, TRANSCRIBE_MODELS } from "../src/core/llm/modelSettings.ts";
import { asTheAppResolves, realModelGate } from "../tests/eval/realModel.ts";

function arg(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}
const OUT = arg("out");
if (OUT === undefined) throw new Error("--out <dir> is required");

const env = asTheAppResolves(process.env as Record<string, string | undefined>);
const gate = realModelGate({
  name: "transcribe-models-recon",
  plannedCalls: 0,
  selected: true,
  howToRun: "REAL_MODEL=1 npx vite-node scripts/transcribe-models-recon.ts --out <dir>",
  env: process.env as Record<string, string | undefined>,
});

// The candidates from OpenAI's deprecations page, and today's model as the baseline. Any other
// transcription id the key lists is probed too.
const CANDIDATES = ["gpt-transcribe", "gpt-live-transcribe", "gpt-4o-mini-transcribe"];

// M41b (2026-12-10): `--shapes prompt` probes only the M41e question: does each model accept a
// `prompt` (the vocabulary hint) beside its documented language field? The hint here is fixed
// text with nothing personal in it. Without --shapes, the M40 shapes run as before.
type Shape = "languages" | "language" | "both" | "neither" | "prompt";
const ALL_SHAPES: Shape[] = ["languages", "language", "both", "neither"];
const shapesArg = arg("shapes");
const SHAPES: Shape[] = shapesArg === undefined ? ALL_SHAPES : (shapesArg.split(",") as Shape[]);
for (const shape of SHAPES) {
  if (![...ALL_SHAPES, "prompt"].includes(shape)) throw new Error(`unknown shape ${shape}`);
}
const PROMPT_HINT = "Slack, Linear, GitHub, Notion, Spotify, Notepad, #social, #bugs";

function transcriptionOf(model: string, shape: Shape): Record<string, unknown> {
  switch (shape) {
    case "prompt": {
      // The app's own documented field for the model, as transcriptionSettings decides it; models
      // the app does not list get `language`, as the older ones take.
      const known = Object.hasOwn(TRANSCRIBE_MODELS, model) ? transcriptionSettings(model) : { model, language: "en" };
      return { ...known, prompt: PROMPT_HINT };
    }
    case "languages":
      return { model, languages: ["en"] };
    case "language":
      return { model, language: "en" };
    case "both":
      return { model, language: "en", languages: ["en"] };
    case "neither":
      return { model };
  }
}

// The app's session.update (protocol.ts transcriptionSession), with only the transcription object
// varied.
function sessionUpdate(realtimeModel: string, transcription: Record<string, unknown>): Record<string, unknown> {
  return {
    type: "session.update",
    session: {
      type: "realtime",
      model: realtimeModel,
      output_modalities: ["text"],
      audio: {
        input: {
          format: { type: "audio/pcm", rate: REALTIME_SAMPLE_RATE },
          turn_detection: null,
          transcription,
        },
      },
    },
  };
}

const SAFE = /^[A-Za-z0-9_.\-[\]]{1,120}$/;
const safe = (value: unknown): string | null => (typeof value === "string" && SAFE.test(value) ? value : null);

function waitFor(transport: RealtimeTransport, ms: number): Promise<RealtimeEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    transport.onEvent((event) => {
      if (event.type === "error" || event.type === "session.updated") {
        clearTimeout(timer);
        resolve(event);
      }
    });
    transport.onClose((info) => {
      clearTimeout(timer);
      reject(new Error(`closed_${info.code}`));
    });
  });
}

interface Row {
  model: string;
  shape: Shape;
  outcome: "accepted" | "error" | "failed";
  // The whole event, kept only for --save-fixtures (tests/fixtures/realtime/transcribe-shapes.json),
  // never printed. Any key-shaped text in it is masked before it is written.
  event?: RealtimeEvent;
  echo?: unknown;
  code?: string | null;
  type?: string | null;
  param?: string | null;
  failure?: string;
}

async function probe(realtimeModel: string, apiKey: string, model: string, shape: Shape): Promise<Row> {
  let transport: RealtimeTransport;
  try {
    transport = await openRealtime(realtimeModel, ownKey(apiKey));
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    return { model, shape, outcome: "failed", failure: `connect ${safe(code) ?? "error"}` };
  }
  try {
    const answer = waitFor(transport, 10_000);
    transport.send(sessionUpdate(realtimeModel, transcriptionOf(model, shape)));
    const event = await answer;
    if (event.type === "error") {
      const error = event["error"] as { code?: unknown; type?: unknown; param?: unknown } | undefined;
      return { model, shape, outcome: "error", event, code: safe(error?.code), type: safe(error?.type), param: safe(error?.param) };
    }
    const session = event["session"] as { audio?: { input?: { transcription?: unknown } } } | undefined;
    return { model, shape, outcome: "accepted", event, echo: session?.audio?.input?.transcription ?? null };
  } catch (error) {
    return { model, shape, outcome: "failed", failure: error instanceof Error ? safe(error.message) ?? "error" : "error" };
  } finally {
    transport.close();
  }
}

async function listedTranscriptionModels(apiKey: string): Promise<string[] | null> {
  const response = await fetch("https://api.openai.com/v1/models", { headers: { Authorization: `Bearer ${apiKey}` } });
  if (!response.ok) {
    console.log(`model list: http ${response.status}`);
    return null;
  }
  const body = (await response.json()) as { data?: { id?: unknown }[] };
  return (body.data ?? [])
    .map((m) => (typeof m.id === "string" ? m.id : ""))
    .filter((id) => /transcribe|whisper/i.test(id))
    .sort();
}

async function main(): Promise<void> {
  mkdirSync(OUT!, { recursive: true });
  console.log(gate.line);
  const realtimeModel = readRealtimeModel(env);
  console.log(`session model (as the app resolves it): ${realtimeModel}`);
  if (!gate.real) {
    console.log(`dry: would list the key's transcription models, then probe ${CANDIDATES.join(", ")} x ${SHAPES.join(", ")}. Nothing sent.`);
    return;
  }
  const apiKey = (env["OPENAI_API_KEY"] ?? "").trim();
  if (apiKey.length === 0) throw new Error("no OPENAI_API_KEY in .env");

  const listed = await listedTranscriptionModels(apiKey);
  console.log(`transcription models the key lists: ${listed === null ? "(could not read)" : listed.join(", ") || "(none)"}`);
  // whisper-1 is not a Realtime transcriber; gpt-realtime-whisper is (the docs' streaming option).
  const extra = (listed ?? []).filter((id) => !CANDIDATES.includes(id) && /transcribe|realtime-whisper/i.test(id));
  const models = [...CANDIDATES, ...extra];

  const rows: Row[] = [];
  for (const model of models) {
    for (const shape of SHAPES) {
      const row = await probe(realtimeModel, apiKey, model, shape);
      rows.push(row);
      const detail =
        row.outcome === "accepted"
          ? JSON.stringify(row.echo)
          : row.outcome === "error"
            ? `code=${row.code} type=${row.type} param=${row.param}`
            : row.failure;
      console.log(`  ${model} | ${shape}: ${row.outcome} ${detail}`);
    }
  }
  const masked = (value: unknown): unknown => JSON.parse(JSON.stringify(value).replace(/sk-[A-Za-z0-9_*-]+/g, "sk-***"));
  writeFileSync(
    join(OUT!, "transcribe-models-recon.json"),
    `${JSON.stringify({ realtimeModel, listed, rows: rows.map(({ event: _event, ...row }) => row) }, null, 2)}\n`,
  );
  console.log(`\nwrote ${join(OUT!, "transcribe-models-recon.json")}`);
  if (process.argv.includes("--save-fixtures") && shapesArg !== undefined) {
    console.log("--save-fixtures is ignored with --shapes: the fixture holds the full M40 shape set.");
  } else if (process.argv.includes("--save-fixtures")) {
    // The fake server (tests/realtimeFake.ts) answers a session.update the way these did.
    const shapes: Record<string, unknown> = {};
    for (const row of rows) {
      if (row.event !== undefined) shapes[`${row.model} | ${row.shape}`] = { outcome: row.outcome, event: masked(row.event) };
    }
    const file = new URL("../tests/fixtures/realtime/transcribe-shapes.json", import.meta.url);
    writeFileSync(file, `${JSON.stringify({ recorded: new Date().toISOString().slice(0, 10), realtimeModel, shapes }, null, 2)}\n`);
    console.log("wrote tests/fixtures/realtime/transcribe-shapes.json");
  }
}

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    console.error(error instanceof Error ? `${error.name}: ${error.message}` : "failed");
    process.exit(1);
  });
