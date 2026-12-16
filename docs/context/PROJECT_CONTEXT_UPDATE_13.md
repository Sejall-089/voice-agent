# Project Context — Update 13 (M40 to M43: hearing, the beta, web search and reading)

Read alongside `spec.md` (§2, and §9's entries for M40, M41, M42 and M43, each with its close-out or what is
owed), `docs/capabilities-roadmap.md` (roadmap v2, M40 to M51, approved 2026-12-10), the plans
`docs/M40-plan.md` to `docs/M43-plan.md`, their live checklists, `ARCHITECTURE.md` (§4m for M43) and `CLAUDE.md`
(the M41 and M42 lessons, and "The model OpenAI shut down"). Supersedes Update 12 for *status*. Update 12
stopped at M39's close, with roadmap v1 just approved.

## Status (2026-12-17)

- **Roadmap v2 replaced v1 the day it was approved (2026-12-10).** Sejal asked for two things: the app used by
  many people, and doing tasks by voice, not only answering and pointing. Order: M40 hearing model, M41 hear
  faster, M42 beta, M43 web search and reading, M44 and M45 the task engine (desktop, then websites), M46
  pointing from a screenshot where UI Automation is blind, M47 routines, M48 more apps, M49 preferences, M50
  hosted accounts, M51 Mac.
- **M40, moving off `gpt-4o-mini-transcribe`:** built (M40c, `LLM_TRANSCRIBE_MODEL`, `gpt-transcribe` by
  default), the app-path eval 12 of 12. **Her live pass is owed** (`docs/M40-live-checklist.md`, 8 boxes).
  OpenAI shuts the old model down on 2027-02-26.
- **M41, hear faster:** M41c to M41f built. Live pass 2026-12-14, 24 of 32 ticked; the rest wait on her say.
- **M42, beta for other people, closed 2026-12-16:** 23 of 26, with 5.3 (the demo video) and 5.5 (testers)
  hers for later. Betas up to beta.5 are published on GitHub, unsigned.
- **M43, web search and reading, closed 2026-12-17:** 50 of 56, six named gaps (below).
- **The chat model is `gpt-6.1-terra` through the Responses API since 2026-12-14.** OpenAI shut gpt-5-mini
  down on 2026-12-11; the app failed with a message about Realtime until it moved.
- **Next: M44, the task engine on the desktop.** Its own Plan Mode plan and §2 change first. Nothing is built
  without her say.
- **Tests:** 6069 passed, 167 skipped (the opt-in real-model evals), 250 files run (+1 skipped), at M43's
  close. Typecheck clean.

## What each piece added

**M40 — the hearing model (2026-12-10).**
- `LLM_TRANSCRIBE_MODEL` is a closed list: `gpt-transcribe` (default), `gpt-live-transcribe`,
  `gpt-realtime-whisper`, and `gpt-4o-mini-transcribe` as a rollback until its shutdown. Anything else stops
  the app at startup, naming the variable.
- The new models take `languages: ["en"]`, the old ones `language: "en"`, never both: changing only the name
  would have failed every `session.update`. Decided in core (`protocol.ts transcriptionSettings`).
- Usage priced by audio duration (`perMinute` in `llm-prices.json`); a mismatched price is "no price", never a
  guess.

**M41 — hear faster (2026-12-10 to 2026-12-14).**
- **M41c, Send while I speak (on by default, her call):** audio goes to Realtime as you speak, from the moment
  the press's socket is ready, never before the press. A cancel clears the buffer and closes the socket.
- **M41d, hold-to-talk:** hold the hotkey to talk, release to send. The bar hotkey is **Alt+Space** since
  2026-12-12 (her pick), with Ctrl+Shift+Space as the fallback.
- **M41e, your words (off by default):** a vocabulary prompt built in code from your names.
- **M41f, cloud dictation:** OpenAI, with a cleanup pass that is opt-in and checked; "Private dictation" keeps
  dictation on local whisper.
- **F3 there:** whisper heard "open Notepad" as "open note bag". The bar's whisper now gets the names of the
  apps it can open as its prompt (`offlineHint`), measured on synthetic voices before shipping.

**M42 — beta for other people (2026-12-14 to 2026-12-16).** Each person brings their own OpenAI key.
- **M42a:** Electron 33 to **45.7.0**, better-sqlite3 13.2, electron-builder 26.18 (27 refuses unsigned updates).
- **M42b, recovery:** a crashed or frozen page is reloaded in its window (`main/recovery/PageGuard.ts`);
  crash reports are on by default with one plain line and a switch (her call; the roadmap had them opt-in).
- **M42c:** the guided first-run setup (key, microphone, try it, privacy), a Quit button, a choice of hotkey.
- **M42d:** this month's estimated spend, kept across restarts, and an optional cap (`core/spend.ts`).
- **M42e:** one source for the key and address (`core/credentials.ts`), ready for hosted accounts in M50.
- **M42f:** tests on GitHub at every push, draft releases, auto-update (`main/updates.ts`).
- **M42g:** README rewritten for people who only use the app; `docs/DEVELOPER.md` holds the rest.
- **Signing:** unsigned first, then SignPath Foundation (free for open source). The application is drafted
  (`docs/signpath-application.md`) and waits on the demo video and testers. Hers to submit.

**M43 — web search and reading (2026-12-16 to 2026-12-17).**
- **M43a, `webSearch`:** OpenAI's `web_search` tool, with the query, her country and time zone. Sources show as
  link chips, and links come only from the pages the search cited; main opens only those. A URL written in
  the answer text is never linked (a page could plant one). Searches are labelled **quick** (`gpt-6-luna`,
  about 3 s) or **careful** (`gpt-6.1-terra`) by the planner. About 1.5 to 3.5 cents a search (the paid recon).
- **P12 and `giveLink`:** "give me the link for YouTube" gives a chip with the site's address, never opens
  the site, and refuses a personal reference ("my dashboard") in code.
- **M43b, `readPage`:** the text of the page in front of the browser, through UI Automation's TextPattern. The
  page is never fetched, so signed-in pages work and no site sees the app. Only with Pointing on. A PDF open
  in the browser is refused.
- **M43c, `readFile`:** the one file selected in File Explorer or on the desktop (text, PDF via `pdfjs-dist`,
  .docx via `mammoth`), with Pointing on. The host reads the selection (`EXPLORERSEL`); the tab in front is
  the top of the tab windows' stacking order; "one regular file" is decided from the disk; an online-only
  OneDrive file is refused and never downloaded. The window in front picks readPage or readFile
  (`core/pageRequest.ts`). **Part 2:** with nothing selected the reply offers **Choose a file…**, which opens
  Windows' open-file dialog on that press only; the file picked runs as a job (`main/chooseFile.ts`).
- **Findings, all but F1 fixed and re-watched:**
  - F1: typed text is planned by Realtime when "How it hears you" is Realtime. **Open, her call.**
  - F2: the spoken answer named the source site; now only the chips show it.
  - F3, F5: a link came back as unclickable text, or the site opened; now `giveLink`.
  - F4: "21 degree C" spoken; now "21 degrees Celsius".
  - F6: a guessed address for "my dashboard"; refused in code.
  - F7: a PDF in the browser answered from the screenshot; F8: `ask` filled with screenshot guesses. Both fixed.

## Decisions made (by Sejal) that a fresh session must not undo

| Decision | Where it lives |
|---|---|
| Roadmap v2's order and her five answers (own key now, a 10–100 person Windows beta, data stays on the PC, tasks on websites and desktop apps and across them, the beta before the task engine) | spec §9 "Roadmap v2", `docs/capabilities-roadmap.md` |
| The rules that stay through v2: the gates on every step, a fixed risky-name list that confirms, read content is data, keys never logged, no clicks in the app's own or elevated windows, no accounts until M50 | spec §9 "Roadmap v2" |
| Send while I speak on by default; dictation through OpenAI with "Private dictation" for whisper | spec §2, §9 M41 |
| Alt+Space as the bar hotkey | spec §9 M41d |
| Crash reports on by default, with a switch; the app recovers by itself | spec §9 M42b |
| Unsigned betas, then SignPath; the repository stays public | spec §9 M42 |
| `readPage` reads through UI Automation and never fetches; offered only with Pointing on (and `readFile` with it) | spec §2, §9 M43b |
| Search only when the answer needs fresh facts; quick or careful by the planner's label | spec §9 M43a |
| Links: chips only, site addresses only; the spoken answer doesn't name sources | spec §9 M43a, F2, F3 |
| Windows' open-file dialog opens only on a press of "Choose a file…" | spec §2, §9 M43c |
| Everything Update 12's table lists | Update 12 |

## What is verified, and how strongly

- **Mutation passes:** M41's parts each had one; M42 138 rules in all (M42b 61, M42d 21, M42e 11, M42f 30,
  F5 7, SignPath 8); M43 83 (M43a 20, quick and careful 6, `giveLink` 10, F6 5, M43b 11, F7 and F8 5, M43c 14
  and 12). Every survivor got a test.
- **Paid checks, each on her say:** M40's transcription recons and app-path eval (12 of 12); M41's streaming
  recon; M43a's search recon (6 of 6), its eval (chat 30 of 33, Realtime 32 of 33, P12 9 of 9), the quick and
  careful checks (about $0.63), the link eval. No paid eval for M43b or M43c.
- **Scripts against the real thing:** `recover-recon`, `update-recon` (install, update, uninstall),
  `installer-privacy-recon`, `safestorage-recon`; `page-text-recon.ps1`, `explorer-selection-recon.ps1`,
  `document-read-recon.mjs`, `readfile-packaged-recon.mjs` (pdfjs inside the built app).
- **A person at the keyboard:** M41 24 of 32; M42 23 of 26; M43 50 of 56. M40 not yet.
- **M43's named gaps:** 1.1 (a typed quick search: the quick path has not been seen live, because of F1);
  4.1 and 9.6 (failed as written, their fixes passed in §8 and §10); 7.1, 7.2 and 9.9 (optional, test-only).

## What the next session needs

1. **Start M44 in Plan Mode**, from `docs/capabilities-roadmap.md` ("M44: task engine, part 1" and the v1 M43,
   M44 and M45 sections it merges). It is the first milestone that acts on its own: §2 today rules out an
   open-ended agent loop and automated clicking, so the plan carries the §2 change. Full process.
2. **Her app is usually running.** Never kill it. Tests run beside it (since M42a); only `npm install` needs
   it closed. Always `npm test` or `node scripts/vitest.mjs run <file>`.
3. **Clear `ELECTRON_RUN_AS_NODE`** before Electron, vite-node or an eval.
4. **A program started from the Claude app has its own private AppData.** Run install or update recons from
   an ordinary terminal (M42f). `npm run dev` from a Claude tab gives way to a copy already running (M43's F0).
5. **Reading a live run (M43):** `[pointing] window kind … (explorer)`, `file selection … (.pdf, … bytes,
   tab-top)`, `chosen file …`; the `[main]` line's `[reader for the window in front]` and `[file chosen]`;
   `search gpt-6.1-terra` or `gpt-6-luna`. The action log holds each search's `care` label. No file name,
   page text or file text is ever logged.

## Open, queued

- **F1 (M43):** typed text planned by Realtime. Her call.
- **M40's live pass** (8 boxes) and **M41's open boxes** (4.4, 5.3 to 5.5, 7.6, 7.8, §6), on her say.
- **M42's 5.3** (the demo video, `docs/demo-script.md`) and **5.5** (testers), then the SignPath application.
- **Open limits:** the installer is unsigned and Smart App Control blocks it; a native crash or a hang of
  the main process isn't recovered.
- **From Update 12, unchanged:** F7's second re-watch, M37's finding 3 re-watch, notepad-font F2, F8 (M39,
  Slack never asks which channel) with P3, and M34's seven findings.

## Lessons

In `CLAUDE.md`'s testing discipline, added in this stretch:
- **A provider can retire the model you run on; read the new model's page before changing its name**
  (gpt-5-mini's shutdown).
- **A recon that samples points can miss what a person sees; a recon built for one fault cannot clear a fix
  of others** (M41's F1).
- **A recon script rots like any fake; install it the way a stranger would; same numbers is not same
  picture** (M42a).
- **Crash the BUILT app with everything it starts running; a check that can be skipped must say it was
  skipped** (M42b).
- **The Claude app's private AppData; what an installer leaves is not in its config** (M42f, M42g).

M43 added none. Its one mutation survivor repeats an old lesson: a skipped Pointing check was invisible
because the stub refused with the same sentence; the test now checks the look, not only the words (M16.5,
"ask what a test distinguishes").

## Where things are

- **Hearing:** `src/core/llm/modelSettings.ts` (models), `src/core/llm/realtime/` (`protocol.ts`),
  `src/main/realtime/`, `src/core/vocabulary.ts` (your words, `offlineHint`), `src/core/holdToTalk.ts`,
  `src/main/dictate.ts`.
- **The beta:** `src/main/recovery/` (`PageGuard`, `AppRecovery`, `CrashReporter`), `src/core/firstSetup.ts`,
  `src/core/spend.ts`, `src/core/credentials.ts`, `src/main/updates.ts`, `src/main/electronUpdater.ts`,
  `.github/workflows/`.
- **Search and links:** `src/core/tools/webSearch.ts`, `giveLink.ts`; `src/core/llm/openaiSearch.ts`,
  `searchResponse.ts`; `src/core/resultLinks.ts`, `src/core/linkRequest.ts`.
- **Reading:** `src/core/tools/readPage.ts`, `readFile.ts`; `src/core/pageRequest.ts`;
  `src/core/files/selection.ts`; `src/main/files/readDocument.ts`; `src/main/chooseFile.ts`; the host's
  `EXPLORERSEL`, `FRONTKIND` and `FILEFACTS` in `src/main/uia/WindowsElements.ts`.
- **Close-out procedure:** `.claude/skills/milestone-closeout/`.
