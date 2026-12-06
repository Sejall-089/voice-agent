# Project Context — Update 11 (M37 and taskbar pointing: realtime voice, captions, pointing at the taskbar)

Read alongside `spec.md` (§2, and §9's entries for M37 and taskbar pointing), `ARCHITECTURE.md`
(§4i realtime voice, and the taskbar paragraph in the pointing section), `CLAUDE.md` (the
testing-discipline lessons for M37 and taskbar pointing), `docs/M37-live-checklist.md` and
`docs/taskbar-live-checklist.md`. Supersedes Update 10 for *status*. Update 10 stopped at M36.

## Status (2026-12-07)

- **M0 to M34, M36, M37 and taskbar pointing are shipped and ticked.** Each was closed after a
  live run by a person, most with named gaps.
- **M37, realtime voice and captions, closed 2026-12-06:** Sejal ticked 11 of 11
  (`docs/M37-live-checklist.md`). Four findings came out of it:
  - 2 was fixed with taskbar pointing;
  - 4 became taskbar pointing;
  - 1 and 3 are queued.
- **Taskbar pointing closed 2026-12-07:** Sejal ticked 14 of 14
  (`docs/taskbar-live-checklist.md`), with named gaps (below).
- **M35, the public beta release, is still paused after B7b.** B8 (CI), B9 (docs), B10 (the demo
  script) and H-B7b are owed. `docs/M35-release-checklist.md`.
- **Next: M38 (a top-centre island, a chat history)**, the last slice of Phase 1 of the
  "HeyClicky direction". It has no plan yet. See "What the next session needs".
- **Tests:** 4448 passed across 190 files, 139 skipped (the opt-in real-model evals), at taskbar
  pointing's close. Typecheck clean.

## What each piece added

**M37a — measure first (2026-12-05).** Sejal's condition was to take OpenAI Realtime "if it
gives results", so it was measured before anything was built.
- **Stage timings, permanent** (`src/core/timing.ts`). Every `[main]` line carries
  `[timing: heard N ms; plan N ms (k calls); run N ms]`, and there is a
  `[speech] synth N ms; first audio N ms after Enter` line.
- **Baseline:** first audio 5.8 s after Enter (whisper 1.5 s, gpt-5-mini planning 4.2 s).
- **The finding that shaped the design:** Realtime speaks *before* it calls a tool ("Got it,
  sending that to the channel"). Played as it arrives, the audio would announce a send before the
  gate and the confirm dialog had run. So Realtime is used **in text only** and never speaks.
- **Failure shapes recorded** (`tests/fixtures/realtime/failure-shapes.json`). A wrong key
  *opens* the socket, then sends an `error` event whose message quotes the key (masked). The
  app never logs an error message from this API, only its code.

**M37b — the build (2026-12-05/06).** The design is *transcript-first*: the transcript is in
hand before the model decides, so every rule keyed on the user's words still applies.
- **One press, one Realtime session:**
  - at the hotkey, `RealtimeSlot.begin()` opens a socket (`src/main/realtime/`);
  - at Enter, `RealtimeTranscriber` sends the recording (16 kHz resampled to 24 kHz) and waits
    for the transcript;
  - `RealtimePlanningClient` sends one out-of-band text response per `chooseTool`.
- **Text beside a tool call is dropped**, never shown or spoken (`parseResponse.ts`).
- **Failures by phase:**
  - a connect failure falls back to whisper and the chat model ("Nothing was sent to it.");
  - a transcription failure after the audio went says "Your recording did reach OpenAI.";
  - a planning failure ends the run with nothing run.
- **Piper speaks, one sentence at a time** (`splitForSpeech`, `SpeechSession`). The next
  sentence is synthesized while one plays.
- **The voice loads at startup** (`PiperSynthesizer.warmUp()`).
- **Captions.** The bar captions the sentence being spoken, only when it adds something to the
  result.
- **Settings:** "How it hears you" (Realtime by default, local whisper and Piper as the other
  choice). `LLM_REALTIME_MODEL` defaults to `gpt-realtime-2.1-mini`. Dictation stays local.
- **Live H1 fix:**
  - **`REALTIME_CLOSING`** (`core/llm/realtime/protocol.ts`). The Realtime request ends with
    the instruction again. Before, the model answered the clipboard or screenshot it read last.
  - **`ClipboardMemory`** (`core/clipboardMemory.ts`). M36's "clipboard unchanged" label lived
    on a per-job planner and was never sent; it now lives on the job runner.
- **Result:** first audio about 2.4–2.9 s after Enter, against 5.8 s. Her words: "OpenAI Realtime
  is noticeably faster".

**Taskbar pointing (2026-12-06/07)** reverses M16's "foreground window only" line, for the
taskbar alone. "Where's the volume?", "point at Brave on my taskbar" and "where's the clock?" draw
the marker on the taskbar from any window or the desktop. "Bluetooth" points at the button that
opens Quick Settings and says what to click next.
- **One list, and the chooser decides.** The window's controls come first, then the taskbar's
  (`Candidate.surface`), numbered on from the window's. Rects still come only from UI
  Automation; nothing is clicked.
- **A taskbar pick** skips the "still in front" check and re-reads the taskbar instead
  (`sameButtonStill`). A button that moved is refused as "changed".
- **The host.**
  - **`TRAY`** reads `Shell_TrayWnd`.
  - **`TRAYKID`** reads the nested window with the most controls. It is used only when `TRAY`
    reads empty (`readTaskbarThrough`, `src/main/uia/WindowsElements.ts`).
  - **The log** says which way the fallback went:
    - `taskbar: N controls (through its content window)`;
    - `(its nested windows: none / empty / failed)`.
- **Windows facts found live** (each is in `spec.md` §9 and the checklist's Findings):
  - **Start or Search empties the taskbar.** Opening either empties `Shell_TrayWnd`'s whole UI
    Automation tree. This ran from 5 s to 241 s and is not a timed wait. Its content window
    (`DesktopWindowContentBridge`) keeps every button at the same rects. If even that reads
    empty, the answer is "I couldn't read the taskbar just now…" and the chooser is told so.
  - **A display-sized marker turns on Do Not Disturb.** Windows takes a marker window exactly
    the display's size for a full-screen app. The bell this adds shifts every tray icon 42 px,
    so the marker window is now one DIP shorter (`overlayPlacement`).
  - **A hidden window keeps its last picture.** Each answer therefore gets a new marker window
    (`markerLifecycle.ts`). A reused one flashed the previous answer.
  - **The UIA host answers in order, with no id.** A timed-out request now keeps its place and
    swallows its late reply (`replyQueue.ts`). This bug dated from M16.
  - **Tray buttons share one AutomationId.** They are now told apart by their label
    (`taskbarShortName`): "Show Hidden Icons" and "Show Desktop" were both "show".
  - **The Start menu can sit inside the taskbar's tree.** With Start open, one read had 495
    controls. A taskbar candidate must now lie wholly inside the taskbar's rect.
- **Per-stage pointing timings** (`src/main/uia/timedPointing.ts`): `[pointing] <stage> N ms`.

## Decisions made (by Sejal) that a fresh session must not undo

| Decision | Where it lives |
|---|---|
| Realtime is the default way of hearing; local whisper + Piper stays a Settings choice; dictation stays local | spec §2 "Added after v0 (M37)", §9 M37 |
| Realtime decides in **text**, Piper speaks: its audio would announce a send before the gate | spec §9 M37a |
| The recording goes to OpenAI at Enter and never before; text beside a tool call is never shown or spoken; an error event's message is never logged | CLAUDE.md Non-negotiables |
| Captions go in the command bar; Enter still sends | spec §9 M37 |
| The taskbar can be pointed at; the desktop's icons, open popups, a second monitor's taskbar and clicking stay out of scope | spec §2 "Added after v0 (taskbar pointing)" |
| The taskbar's button names (running apps, the clock) go to the model with every pointing request | spec §2, `PRIVACY.md` |
| Everything Update 10's table lists (M35 paused, evals on the app's resolved models, no real-model eval unless asked, nothing automated sends, only a person ticks a box) | Update 10, CLAUDE.md |

## What is verified, and how strongly

- **Mutation passes:**
  - M37: 32 mutations, all caught.
  - Taskbar pointing:
    - the build: 14, all caught;
    - finding 1.1's fixes: 11, the 1 survivor given a test;
    - the empty-taskbar refusal: 8, the 1 survivor given 2 tests;
    - the reader's queue and the per-stage timings: also mutation-tested;
    - the content-window fallback: each mutation caught (never falling back, always asking,
      trusting an empty or failed second read, a wrong fallback label).
- **Evals, each run at Sejal's request:**
  - **Realtime screen-talk eval:** 42 of 42.
  - **The H1 reproduction:** 56 calls.
  - **Chooser eval with the taskbar cases:** 27 of 27 (gpt-5-mini, as the app resolves it).
  - **Spend:**
    - M37a's measurements: about $0.54;
    - M37b's recons and first eval: about $0.19;
    - the H1 reproduction and the two re-runs: about $0.33;
    - the taskbar chooser eval: about $0.01.
- **Scripts against the real thing**, all read-only:
  - `realtime-app-recon.ts`: 12 of 12, first audio about 2.4 s;
  - `caption-recon.cjs`;
  - `taskbar-recon.ps1`;
  - `taskbar-zorder-recon.cjs`;
  - `overlay-flash-recon.cjs`;
  - `overlay-tray-recon.cjs`;
  - `taskbar-empty-recon.cjs`;
  - `taskbar-watch.ps1`;
  - `taskbar-diff-recon.ps1`;
  - `taskbar-host-repro.ts`.
- **A person at the keyboard:** M37 H1–H11. Taskbar 0.1, 1.1–1.4, 2.1, 2.2, 3.1, 3.2, 4.1 and
  R.1–R.4. R.3 was ticked only on its third try, the first in which the log showed the fallback
  had actually run.
- **Covered by tests or evals only:**
  - M37's "clipboard unchanged since the last request" label (her clipboard was empty in every
    live ask);
  - Start menu entries kept out of the taskbar's candidates.

## What the next session needs

1. **M38 needs a plan, and a scope change first.** spec §2 keeps UI beyond the command bar,
   result popup, pointing overlay and status pill out of scope. M35's notes list "a top-centre
   island in place of the bar" and "a chat window" as needing §2 changed
   (`docs/post-release-ideas.md`). So: Plan Mode, Sejal's approval of the §2 change, then code.
2. **The dev app is usually running**, and it holds the electron build of better-sqlite3. Do
   not kill it. Run the suite through a temporary config that aliases a node build of
   better-sqlite3, then delete the config. Always run tests with `npm test` or
   `node scripts/vitest.mjs run <file>`.
3. **Clear `ELECTRON_RUN_AS_NODE`** before `npm run dev` or an eval.
4. **Reading a live run.** The `[pointing]` lines (stage times, the taskbar count and which way
   it was read) and `[timing: …]` say where time went and which path ran. Read them before
   guessing. Zoom a photo to check the box sits on the thing named.

## Open findings, queued

**From taskbar pointing** (spec §9, "Closed with these gaps"):
- A slow window read refuses as `unreadable`. With the planner's `say`, the answer then ends "I
  can't point inside this window yet" when the truth was "it took too long".
- "Answer NONE for a taskbar question while the taskbar can't be read" is a prompt rule, not a
  code check.
- The chooser is about half of a pointing answer (4.5 s with 123 candidates): a possible speed-up.
- The desktop-in-front recon (`taskbar-recon.ps1 -WaitForDesktop 5`) was never run.
- R.3's photo showed only the box's top edge over Brave; recorded, not investigated.

**From M37:**
1. Windows 11 Notepad pointing still lands on "View" and says the font is there.
2. The caption shows the speech form of the text ("check:, 15/100" for "check: (15/100)").

**From M34 and M35:** unchanged from Update 10:
- M34's seven findings;
- M35's B8–B10 and H-B7b.

## Lessons

All in `CLAUDE.md`'s testing discipline. The new ones from these two pieces:
- **Swapping the model re-opens every case the old model got right by default** (M37b). Include
  a plain request carrying every kind of context the app attaches.
- **State a test keeps on one instance may be per-job in the app** (M37b).
- **A line written for one case is read by every case** (M37b). Measure the controls.
- **A page's frame is not the screen's frame** (taskbar 1.1). Check a fix for what appears on
  screen on the screen.
- **Showing the answer can move the thing it points at** (taskbar R.1). Measure the target with
  the drawing up, and zoom the photo.
- **When a recon finds a way in, build the fix the way the recon did it** (taskbar R.3).
- **A re-watch that never reaches the fixed path is not a pass** (taskbar R.3). Name the log line
  that proves the path ran.

## Where things are

- **Realtime:**
  - `src/main/realtime/RealtimeConnection.ts` (the socket);
  - `src/core/llm/realtime/`:
    - `press.ts`, `RealtimeTranscriber.ts`, `resample.ts`;
    - `RealtimePlanningClient.ts`, `parseResponse.ts`, `session.ts`, `protocol.ts`;
    - `availability.ts`;
  - `src/core/timing.ts`;
  - ARCHITECTURE §4i.
- **Speech and captions:**
  - `splitForSpeech` (`src/core/speech.ts`) and `SpeechSession`
    (`src/main/shell/SpeechSession.ts`);
  - `PiperSynthesizer.warmUp`;
  - `captionAddsSomething` in `src/renderer/CommandBar.tsx`.
- **Taskbar pointing:**
  - `src/core/screen/taskbar.ts` (which buttons, place words, the re-check);
  - `src/core/screen/prompt.ts` (the chooser's two blocks and rules);
  - `src/core/tools/pointAt.ts`;
  - `src/main/uia/WindowsElements.ts` (the host's TRAY / TRAYKID, `readTaskbarThrough`);
  - `src/main/uia/replyQueue.ts`;
  - `src/main/uia/timedPointing.ts`;
  - `src/main/screen/markerLifecycle.ts`;
  - `tests/taskbarPointing.test.ts`.
- **Evals:**
  - `tests/eval/screenTalk.eval.test.ts` (`M36_SCREEN_EVAL_ONLY=chooser` for the chooser cases);
  - `tests/eval/realtimeH1.eval.test.ts`.
- **Close-out procedure:** `.claude/skills/milestone-closeout/`.
