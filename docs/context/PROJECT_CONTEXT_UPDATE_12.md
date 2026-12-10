# Project Context — Update 12 (M38 and M39: the top-centre island, history, the notch)

Read alongside `spec.md` (§2, "Added after v0 (M38)" and "(M39)", and §9's entries for M38 and
M39, M39i included), `docs/M39-plan.md` (the agreed design and its build order),
`ARCHITECTURE.md` (the jobs notch, the confirm window, the pointer), `CLAUDE.md` (the M38
testing lessons), `docs/M38-live-checklist.md` and `docs/M39-live-checklist.md`. Supersedes
Update 11 for *status*. Update 11 stopped at taskbar pointing, with M38 unplanned.

## Status (2026-12-10)

- **M0 to M34, M36, M37, taskbar pointing, M38 and M39 are shipped and ticked.** Each was closed
  after a live run by a person, most with named gaps.
- **M38, the top-centre island, the history thread and Clear history, closed 2026-12-07:** Sejal
  ticked 32 of 35 (`docs/M38-live-checklist.md`). That ended Phase 1 of the "HeyClicky direction".
- **M39, the notch, closed 2026-12-10:** two live passes, 91 of 97 ticked
  (`docs/M39-live-checklist.md`), with six named gaps (below).
- **M35, the public beta release, is still paused after B7b.** B8 (CI), B9 (docs), B10 (the demo
  script) and H-B7b are owed. `docs/M35-release-checklist.md`.
- **Next: the capabilities roadmap, M40 to M49**, approved 2026-12-10
  (`docs/capabilities-roadmap.md`; spec §9). M40, moving off `gpt-4o-mini-transcribe`, comes
  first; P12 goes into M41 (web search). Each milestone gets its own Plan Mode plan first.
- **Tests:** 5132 passed across 215 files run (+1 skipped), 143 skipped (the opt-in real-model
  evals), at M39's close. Typecheck clean.

## What each piece added

**M38 — the island, the thread, Clear history (2026-12-07).**
- **The island.** The command bar became an island at the top centre of the screen. It appears
  only when summoned and grows downward. Clicks beside it land on the app underneath.
- **The thread.** History showed inside the island, oldest at the top, scrollable back, with a
  follow-up mark on entries a follow-up can use. *M39 moved history out of the island* (below).
- **Clear history** in Settings: its own confirm, the log restarted, facts and jobs still in the
  pill kept, and the file read back from disk after the clear.
- **Findings, each fixed and re-watched:**
  - **F1.** Clear history's query restated the pill's rule ("background and not dismissed") and
    was wider: 24 jobs the pill had stopped showing survived. The clear now asks the pill's own
    `isShown`.
  - **F3.** A second instruction typed into the open island was dropped. One case table now runs
    through both handlers.
  - **F4.** Status questions (`tellTime`, `jobStatus`) never reached the thread.
  - **F6.** After a display-scale change, the hidden island opened off-centre. A hidden window's
    position is converted to the new scale after `display-metrics-changed`, so the placement is
    now made before every show (`scripts/scale-recon.cjs`).
- **Seen, not M38's:** F7, a spoken "what is this?" transcribed and answered in Japanese. Built
  since, re-watch owed (`docs/F7-live-checklist.md`).

**M39 — the notch (2026-12-08 to 12-10).** Sejal asked for it on 2026-12-08. Every visual was
agreed from mockups, one at a time, before the plan was approved. Built in slices M39a to M39g,
then M39h (the close-out) and M39i (the fixes from live pass 1).
- **M39a, recon first.** Six read-only scripts settled the window mechanics before anything was
  built (`docs/M39-plan.md`, "What M39a's recon changed"):
  - each notch window is exactly the shape's size, grown before a shape grows and shrunk after it
    shrinks. A transparent pixel inside a window still takes the click, so a window wider than
    its shape would have blocked clicks to the app beneath;
  - the confirm window is owned by the island and raised again after any other show;
  - the jobs notch is never hidden for the island: it stays up underneath. Hiding one as the
    other showed let the desktop flash through, 6 of 6.
- **M39b, the notch.** The island is drawn as one black SVG shape at the top centre (one path,
  never corner pieces: separate pieces showed a seam). Listening shows teal bars that follow the
  microphone; thinking turns them into a calm violet ripple with a light sweeping across the
  question. Words light up as they are read aloud. Each outcome has its own look (answer, error,
  can't-do, not set up, first run), decided in core (`core/notch/look.ts`), not guessed from text.
- **M39c, dictation in the notch.** Ctrl+M shows "Dictating into <app>", then the typed count.
  Nothing heard and refused each have their own line, and a refusal offers "Copy what you said".
- **M39d, the jobs notch.** The bottom-right status pill became a small notch at the top centre.
  It names the most urgent job with its app's icon and one word. Hovering opens the list: Review
  or Open per row, × to dismiss (× on a waiting send cancels it), Clear all, and the chime's bell.
- **M39e, the app's own confirm window.** It replaces Windows' message box: centred, with the
  service's icon, the question, the exact text, and Cancel then the tool's own word. Cancel is the
  default; Enter with nothing focused, Esc, Alt+F4, a closed or crashed window all count as No.
  The text is set with `textContent`, and a test checks every character of the message is on the
  page. Focus style F (a lift and a glow, never a ring) is used by every button in the app.
- **M39f, the pointer.** A blue (#2B60E4) cursor flies from the notch on a curve and traces a snug
  box around the target, with a name tag. It flies when the voice starts the sentence that names
  the target, or when the answer shows if there is no voice; every wait has a 3 s fallback
  (`core/screen/pointingCue.ts`).
- **M39g, the Voice Agent window.** Settings became "Voice Agent", with Windows 11's Mica and a
  sidebar: History (search, copy, ask again, delete with a 5 s Undo), Accounts (each card saves
  itself), Voice and privacy, Your data, Status.
- **M39i, the fixes from live pass 1 (F1–F11), on Sejal's design calls:**
  - the notch is only as wide as what it holds, and a long question wraps (F1, F9);
  - no caret outside typing, and no "Writing down what you said…" (F2, F3);
  - while pointing reads the window, the ear becomes the pointer icon, not words (F4);
  - the island always stays at the top: the bottom anchor is gone (F5). If its answer would
    cover the pointer's box, it folds to one row until the box goes;
  - the box hugs the word or the glyph, not the padded control (F6);
  - a long answer shows three lines rolling up as it is read, replacing the light sheet (F7);
  - the gear shows only while the pointer is over the notch (F11).
- **Live pass 2 (2026-12-10), findings P1–P12:**
  - **P1.** A long answer did not roll: the voice says words with punctuation rewritten
    ("time—two" spoken as "time, two"), so they were not found. Fixed.
  - **P2.** "Sent to #social." ran into the summary. A send's result is now a status line with a
    check, and the exact text sent quoted under it (her design call).
  - **P5.** The gear was only partly clickable: the faded bars sat on top of it. Fixed.
  - **P6.** The Pointing switch moved while `.env` held the value. A field `.env` holds is now
    drawn disabled, naming the line to remove.
  - **P7.** The marker was drawn over the Voice Agent window, opened while the app was thinking.
    The window that was read is now checked again when the marker draws
    (`main/uia/stillCurrent.ts`); the user's own windows count as moving away.
  - **P9.** Over a Notepad run as administrator, Enter did not finish dictation. Windows delivers
    no keys to this app while an elevated window is in front (measured with
    `scripts/hotkey-mechanism-recon.cjs`). Ctrl+M now reads the window's integrity level and
    refuses before recording.
  - **P10.** With the bell on, no chime was heard. Each chime decision is now logged; a quiet run
    then played and was heard. The silent ones most likely began while she was speaking again.
  - **P11.** The jobs list's scroll bar stuck out past its rounded corners. Fixed, with a pixel
    check in `scripts/pill-dismiss-all-recon.cjs` (CORNERS).
  - **P12.** "Give me the link for YouTube" was refused. Deferred (see "Open findings").
  - P3 goes with F8 to M34; P4 (a question cut short) was the transcript, left on her call; P8
    (one answer read from the taskbar) did not reproduce, and the log now names the window class.

## Decisions made (by Sejal) that a fresh session must not undo

| Decision | Where it lives |
|---|---|
| The island appears only when summoned, at the top centre, and always stays at the top (M39i removed the bottom anchor) | spec §2 "Added after v0 (M38)", §9 M39i |
| History lives in the Voice Agent window, not the island (M39 reverses M38's thread) | spec §2 "Added after v0 (M39)" |
| The notch's visual calls: one SVG path, teal listening and violet thinking bars, pointer #2B60E4, focus style F, no rings | `docs/M39-plan.md` Part A |
| The confirm keeps its full truthful wording; "Cancelled. Nothing was sent / created." only where true, chosen by the tool's tier in core | `docs/M39-plan.md`, spec §9 M39d |
| `pointAt` announces itself as the pointer icon, not in words, and is not spoken | CLAUDE.md Non-negotiables, spec §9 M39i |
| A long answer shows three rolling lines; a click opens it | spec §9 M39i |
| A send's result is a status line with the exact text quoted (P2) | spec §9 M39i |
| P4 is left as it is; notepad-font F4 (a tall island has no clear place) is a known limit | spec §9 |
| P12's fix waits for the capabilities plan | spec §9 M39i |
| Everything Update 11's table lists (Realtime decides in text, Piper speaks; no real-model eval unless asked; nothing automated sends; only a person ticks a box) | Update 11, CLAUDE.md |

## What is verified, and how strongly

- **Mutation passes:**
  - M38: each part (island, thread, Clear history) mutation-tested (spec §9 M38 lists each).
  - M39h, milestone-wide: 15 rules broken, two survived and each got a test. Open not marking a
    job seen survived because every test opened the list first; the Voice Agent window not
    committing waiting deletes on close survived the whole suite, so the rule was moved out of
    electron code into `SettingsWindow` and tested with a fake that fails as Electron's does.
  - Pass 2's fixes (P6, P7, P9, P10, P11): each rule broken once, each caught.
- **Evals:** no real-model eval was run in M39.
- **Scripts against the real thing:** the M39a recons (`notch-recon`, `notch-width-recon`,
  `jobs-notch-recon`, `own-confirm-recon`, `mica-recon`, `flight-recon`), `pill-dismiss-all-recon`
  (now with CORNERS), `cold-tree-recon.ts` (P8), `hotkey-mechanism-recon.cjs` (P9, run by Sejal).
  `confirm-waiting-line` (7 of 7) and `focus-after-dialog` passed on her say on 2026-12-08.
- **A person at the keyboard:** M38, 32 of 35. M39, 91 of 97 across both passes, every fix of
  pass 1 and pass 2 re-watched.
- **M39's named gaps** (the six open boxes):
  - 1.6, "send this to Slack" asking which channel: waits on F8, queued with M34;
  - 2.4: needs the installed build;
  - 5.7 (a real Slack send) and 7.15 (Clear history for real): optional;
  - 6.4, the pointer's 3 s safety net: seen only by chance, covered by tests;
  - 8.3, the recons that click or move the mouse: run only on her say.

## What the next session needs

1. **Start M40 in Plan Mode**, from `docs/capabilities-roadmap.md` (approved 2026-12-10: the order
   M40 to M49, her four answers, the rules that stay). Each milestone's §2 change goes in its own
   first commit. Anything that changes what the model picks is measured by an eval against the
   real model, and that runs only on her say.
2. **The dev app is usually running**, and it holds the electron build of better-sqlite3. Do not
   kill it. Run the suite through a scratch config that aliases a node build of better-sqlite3;
   always through `npm test` or `node scripts/vitest.mjs run <file>`.
3. **Clear `ELECTRON_RUN_AS_NODE`** before `npm run dev`, an eval, or an electron recon.
4. **Reading a live run.** Besides `[pointing]` and `[timing: …]`: `pill chime for <job>: …`
   says whether the chime played, was held or was skipped; `[main] pointer released: …` and
   `pointer withdrawn at release` say why the marker drew or did not; `[dictate] refused, the
   window runs as administrator` names P9's path. The action log (`action_log` in the app's
   `memory.db`) holds each instruction's tool and arguments: read it before reasoning about what
   a photo shows.

## Open findings, queued

- **P12 (M39).** "Give me the link for YouTube": the model called `openTarget` with no `url`,
  though its description names that very case, and a request *for* a link was routed to opening
  one. The proposed fix (spec §9 M39i): reproduce in an eval on the Realtime path, add two prompt
  lines, re-measure with controls, keep only if the numbers hold. Deferred to the capabilities
  plan. Slack-channel links stay refused: the workspace's URL is not known.
- **F8 (M39) with P3 and M34's unknown-channel gap.** "Send this to Slack" never asks which
  channel.
- **F7** (speech heard in another language): built, re-watch owed. Moving the Realtime
  transcription off `gpt-4o-mini-transcribe` must happen before its 2027-02-26 shutdown.
- **M37's finding 3** (the caption as written): built, re-watch owed.
- **notepad-font F2:** a "how do I…" question answered in words instead of pointed. Seen again in
  M39's pass ("how can I change the font?").
- **M34's seven findings, M35's B8–B10 and H-B7b:** unchanged.

## Lessons

The M38 ones are in `CLAUDE.md`'s testing discipline:
- **A rule restated by a second feature drifts from the first: call the owner's rule** (F1).
- **A fix applied on an event can miss the state the event finds the thing in** (F6).
- **A recon whose timing decides what it measures must fix that timing and say when a run is
  invalid** (R.4).

M39 added none to `CLAUDE.md`. Three of its findings repeat lessons already there:
- P11's corner check passed the broken layout on its first version, because it compared against
  the CSS colour, not the picture: break the rule and watch the check fail before trusting it (M21).
- P7's window was right when read and wrong when drawn: make the property hold at the moment it
  is needed (F6).
- P9's Enter never reached the app at all: the OS decides what a window receives, so measure it
  with a recon (M21, the real-window lesson).

## Where things are

- **The notch (island):**
  - `src/core/notch/` (`shape`, `look`, `view`, `wordTiming`, `roll`, `bars`, `steps`,
    `confirm`, `dictation`);
  - `src/core/island.ts`, `src/main/islandPlacement.ts`;
  - `src/renderer/CommandBar.tsx`, `src/renderer/notch/` (`Notch`, `Bars`, `RollingAnswer`,
    `ServiceLogo`, `useLitWords`), `src/renderer/ResultText.tsx`.
- **The jobs notch:** `src/core/jobs/pill.ts`, `pillView.ts`, `chime.ts`;
  `src/main/pill/PillController.ts`, `PillWindow.ts`; `src/renderer/pill.html`,
  `src/renderer/pill/render.ts`.
- **The confirm window:** `src/main/confirm/ConfirmWindow.ts`, `src/renderer/confirm/`.
  `ConfirmBroker` is unchanged.
- **The pointer:** `src/core/screen/flight.ts`, `pointingCue.ts`;
  `src/main/screen/markerLifecycle.ts`, `PointerOverlay.ts`; `src/main/uia/stillCurrent.ts`;
  `src/renderer/overlay.html`.
- **Dictation:** `src/main/shell/DictationSession.ts`; the integrity check in
  `src/main/shell/WindowsInputInjector.ts` (`parseForegroundReply`, `runsAboveUs`).
- **The Voice Agent window:** `src/main/settings/` (`SettingsWindow`, `electronSettingsWindow`,
  `settingsHandlers`, `historyDeletes`); `src/renderer/settings/pages/` (History, Accounts,
  VoicePrivacy, YourData, Status).
- **History:** `src/core/history.ts`, `JobStore` (search), `src/core/memory/clearHistory.ts`
  (the shared delete rule).
- **Close-out procedure:** `.claude/skills/milestone-closeout/`.
