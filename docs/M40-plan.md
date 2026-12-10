# M40 — move the Realtime transcription off `gpt-4o-mini-transcribe`

**Approved by Sejal 2026-12-10** (plan mode). This file is M40's build order: anything added later
is folded in here (CLAUDE.md, "Scope added mid-milestone"). Progress and results are recorded in
spec.md §9 M40.

## Context

OpenAI shuts down `gpt-4o-mini-transcribe` (and `-2025-12-15`) on **2027-02-26**; the pinned
`-2025-03-20` snapshot goes on 2027-01-20. The app's Realtime voice (M37b, the default "How it
hears you") transcribes every spoken instruction with it: `TRANSCRIBE_MODEL` in
`src/core/llm/realtime/protocol.ts:22`. After the shutdown every press would fail over to whisper,
or to "nothing heard" on an install without whisper. The roadmap (`docs/capabilities-roadmap.md`,
M40) asks: recon the models on her key, make the model a setting with the default moved, re-run
F7's language check, and an eval on her say.

**What OpenAI's own pages say (read 2026-12-10), to be confirmed by recon before any code:**
- Deprecations page: the replacement is **`gpt-live-transcribe` or `gpt-transcribe`**.
- **Both take `languages` (plural) instead of `language`, and "don't send both".** The app sends
  `language: "en"` today, so swapping only the model name would likely fail `session.update` and
  send every press to whisper. That is the real change in M40, not the name.
- `gpt-transcribe`: transcribes after a committed turn, which is exactly the app's push to talk
  (`turn_detection: null`, commit at Enter), and returns a detected `languages` list.
- `gpt-live-transcribe`: the streaming model. Its docs example uses a `type: "transcription"`
  session; whether it works inside the app's `type: "realtime"` session (which also plans) is
  unknown. Its streaming advantage needs audio sent while speaking, which CLAUDE.md forbids
  ("the recording goes to OpenAI at Enter, and never before it"), so it gains little here.
- Not stated anywhere: whether the completed event still carries `usage`, whether one commit can
  produce more than one completed event, and the price.

Expected default: **`gpt-transcribe`**, unless the recon numbers say otherwise.

**What M40b step 1 changed (free recon, 2026-12-10; spec §9 M40):** the new models also accept
the old `language` and convert it, so the premise above was wrong; only both fields together are
refused (`invalid_value`). The older models refuse `languages` (`invalid_parameter`). The
per-model field stays in the plan, sending the documented shape. `gpt-realtime-whisper` is also on
her key (takes `language`, $0.017 a minute) and joins the paid run. Prices: `gpt-transcribe`
$0.0045 a minute, the two streaming models $0.017.

## Build order

### M40a — the scope line first (first commit)
- spec.md §2 "Added after v0 (M37)" (line ~225): "transcribed there (`gpt-4o-mini-transcribe`)"
  becomes "transcribed there by the transcription model (`LLM_TRANSCRIBE_MODEL`, default chosen
  in M40)". Nothing else in §2 changes: the recording still leaves only at Enter.
- spec.md §9 M40 entry: started, this plan, the deadline. `docs/M40-plan.md` holds this plan.

### M40b — recon (stop for her numbers before code)
1. **Free, read-only:** list the transcription models her key can use (`GET /v1/models`, ids only).
   Then, per candidate, open the app's own socket and send `session.update` only (no audio, so no
   cost) in three shapes: `languages: ["en"]`, the old `language: "en"`, and both. Record what
   `session.updated` echoes, or the `error` event's **code** (never its message). This settles the
   field's exact shape and the failure shape the fake must copy.
2. **Paid, only on her say** (estimate ~$0.05, `--cap 0.20`): extend
   `scripts/transcribe-language-recon.ts` with `--transcribe <model>` (repeatable) and run it for
   `gpt-transcribe`, `gpt-live-transcribe` (if step 1 accepts it) and `gpt-4o-mini-transcribe` as
   the baseline. Added measurements per trial: latency (commit → completed, ms), word-for-word
   match with the phrase, how many completed events one commit produced, whether `usage` came
   back, and the detected `languages` when present. Add one long clip (~20 s, a real instruction
   length) to the six short phrases. Same gate (`REAL_MODEL=1`), same `--cap`.
3. Report the table; she picks the default. Recon output and dates go in spec §9 M40.

**What M40b step 2 changed (paid recon, 2026-12-10; spec §9 M40):** all four models heard all 95
clips in English, one completed event per commit, so the session's "join by `item_id`" branch
is not needed. `gpt-transcribe` was the fastest replacement (about 0.8 s to the words on a short
clip, 1.9 s on a 14 s one, against 1.2-1.9 s and 4.4-5.7 s for the streaming models) and the
cheapest. One new item, folded into M40c below: the new models report usage as
`{"type":"duration","seconds":N}`, which `usageFromRealtime` drops today.

**Default chosen: `gpt-transcribe`** (Sejal, 2026-12-10). M40c built the same day; the app-path
eval 12 of 12, as before; `docs/M40-live-checklist.md` written for her live pass (spec §9 M40).

### M40c — the change, against fakes (MockShell first, nothing in `/core` imports electron)
- **Added after M40b's paid run:** `src/core/llm/usage.ts` reads a transcription's
  `{"type":"duration","seconds":N}` usage (the new models) as well as the token form (the old),
  and `llm-prices.json` gains a per-minute price for the duration-priced models, so the `[llm]`
  line still shows the transcription's seconds and cost. Tested with both shapes as recon
  recorded them, and a mutation dropping the duration form.
- `src/core/llm/modelSettings.ts`: `TRANSCRIBE_MODELS` (closed table, only models measured in
  M40b) and `readTranscribeModel(env)` reading **`LLM_TRANSCRIBE_MODEL`**, copying
  `readRealtimeModel`: blank means the default, an unknown value throws at startup with the list.
  Each entry records its language field (`"languages"` or `"language"`), so the shape is decided
  per model in core, never by guessing. `gpt-4o-mini-transcribe` stays as a non-default rollback
  choice until the shutdown (a spec line says to remove it then; after 2027-02-26 choosing it
  only falls back to whisper).
- `src/core/llm/realtime/protocol.ts`: `TRANSCRIBE_MODEL` constant goes; `transcriptionSession(model,
  transcribeModel)` builds `{ model, languages: ["en"] }` or `{ model, language: "en" }` from the
  table, never both. `TRANSCRIBE_LANGUAGE` stays.
- `availability.ts`: `RealtimeAvailability` gains `transcribeModel`; `describeVoice` names it
  (`voice: OpenAI Realtime (gpt-realtime-2.1-mini, hears with gpt-transcribe); whisper if …`).
- `session.ts`: `RealtimeSession.start(open, model, transcribeModel)`. If M40b finds more than one
  completed event per commit, the session joins them by `item_id` until the commit's last one;
  otherwise unchanged (deltas are already ignored by the waiter).
- `RealtimeTranscriber.ts`: a `transcribeModel` dep replaces the constant in the usage record and
  the `[voice] heard by <model>: …` log. The F7 guard is unchanged (it decides from letters, so
  it holds for any model).
- `src/main/main.ts` (~1012, ~1031) and `settingsHandlers.ts` (`realtimeUnavailable` already names a
  thrown reason): pass the model through. No Settings-window field, as with `LLM_REALTIME_MODEL`.
- `.env.example`, `llm-prices.json` (`_realtimeNote`; a price row only if OpenAI publishes a
  per-token one), `scripts/realtime-recon.ts` / `realtime-app-recon.ts` (no hard-coded name).

### Tests (written from recon, the fake no more lenient than the server)
- `tests/realtimeFake.ts`: the fake server rejects `language` for the new models and rejects both
  fields together, with the **error code recon recorded**, as an `error` event (same type and
  moment as the real one).
- `modelSettings`: blank → default; each known value; unknown throws naming the variable and list.
- `protocol`: each model gets exactly its own field; no model ever gets both (a test over the whole
  table, so a new entry is covered).
- `session` / `RealtimeTranscriber`: the `session.update` sent carries the chosen model; usage and
  the log line name the chosen model, not a constant; a rejected `session.update` fails as
  `connect` and the bar falls to whisper with "Nothing was sent to it".
- `tests/realtime.test.ts:452,559,589` and `realtime.wiring.test.ts`, `settingsHandlers.test.ts`:
  updated, and re-justified (CLAUDE.md: when a rule changes, ask what each test distinguishes).
- **Mutation pass (Edit tool, reverted with Edit):** the old singular field sent to a new model;
  both fields sent; the default left at the old model; usage labelled with a fixed name; an
  unknown `LLM_TRANSCRIBE_MODEL` accepted; the log naming a fixed model. Each must be caught.

### Eval (her say, real model)
- `scripts/realtime-app-recon.ts` (the app's own press, transcriber, planner and socket; Piper
  clips, 12 trials) on the new default: the M37b numbers (12 of 12) must hold. Estimate printed
  first, about $0.15.

### Close-out
- `docs/M40-live-checklist.md`, written before her live pass: the startup `voice:` line names the
  new model; F7's box 1.1 with the new name (`[voice] heard by gpt-transcribe: …, latin`), folded
  in so F7's owed re-watch is done in the same pass on her own voice; a long (~20 s) instruction;
  Escape and typing over still send nothing; a misspelt `LLM_TRANSCRIBE_MODEL` stops the app
  with the reason; the rollback value still works.
- `/milestone-closeout M40`: full suite through `npm test` / `node scripts/vitest.mjs` (scratch
  SQLite config while her dev app runs), typecheck, then spec §9, README (env table), PRIVACY.md
  (line ~93, the model named), ARCHITECTURE.md if it names the model, CLAUDE.md status line,
  `docs/context/README.md`, F7's checklist text. Committed and pushed per milestone step.

## Stops for her
1. After M40b step 1 (free): before the paid recon, with the estimate.
2. After the paid recon: she picks the default from the table.
3. Before the `realtime-app-recon` eval, with its estimate.
4. The live checklist: only her report ticks a box.
