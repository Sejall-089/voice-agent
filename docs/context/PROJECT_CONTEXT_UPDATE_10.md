# Project Context — Update 10 (M20 to M36: more connectors, background jobs, the beta's groundwork, screen talk)

Read alongside `spec.md` (§2, and §9's entry for each milestone), `ARCHITECTURE.md` (§4g
background jobs, §4h screen talk), `CLAUDE.md` (the testing-discipline lessons, M19 to M36), and
the live checklists in `docs/`. Supersedes Update 9 for *status*. Update 9 stopped at M19.
M20 to M36 shipped without a handoff file of their own. Their detail lives in spec.md, and this
file is the summary that lets a fresh session start without reading all of it.

## Status (2026-12-05)

- **M0 to M34 and M36 are shipped and ticked.** Each was closed after a live run by a person,
  most with named gaps.
- **M35, the public beta release, is paused after B7b.** B8 (CI), B9 (docs), B10 (the demo
  script) and H-B7b are owed, and none of them has started. `docs/M35-release-checklist.md`.
- **M36, screen talk, closed 2026-12-05.** Sejal ticked 7 of 13 boxes; the other six were run
  by guarded scripts only.
- **Next: M37 (realtime voice, captions)**, then M38 (a top-centre island, a chat history).
  Together with M36 they are Phase 1 of the "HeyClicky direction". M37 has no plan yet, and
  needs one (Plan Mode) before any code.
- **M34's seven open findings** stay queued behind Phase 1 (listed below).
- **Tests:** 4226 passed across 180 files, 125 skipped (the opt-in real-model evals), at M36's
  close. Typecheck clean.

## What each milestone added

**Connectors and references (M20 to M22)**
- **M20 — GitHub issues, the second connector** over MCP, on M19's adapter.
- **M21 — references checked before a chain starts.** The app asks instead of refusing when a
  reference is unknown. A confirm dialog shows exactly what will be sent, settled in
  `Tool.prepare` before the dialog.
- **M22 — Slack bot-token mode.** It sits beside the webhook, and the bot token wins when both
  are set.

**Background jobs and the pill (M23 to M27)**
- **M23 — background jobs.** Every instruction is a job. A job can leave the bar and carry on,
  shown in an always-on-top status pill. It chimes when it needs you, and one confirm dialog is
  shown at a time (`ConfirmBroker`). ARCHITECTURE §4g.
- **M24 — long speech plays to its end.** A 15 s reply timeout had been reused to wait for
  playback.
- **M25 — four ways in and out of an instruction:**
  - "read the rest" after a short answer;
  - a short time answer;
  - Escape and an outside click on a running instruction;
  - detach log lines that name what detached a job.
- **M26 — a finished job stays in the pill until seen.**
- **M27 — three pill fixes:** the label counts every group, Dismiss keeps the list open, and an
  outside click closes the list (`WindowsPointerWatcher`, sampling only while the list is open).

**Plan checks (M28 to M31)**
- **M28 — a plan with an unfilled placeholder is refused.** It also added the plan-choice eval
  set.
- **M29 — `rewrite` inside a chain leaves the clipboard alone**, and preview lines are the
  tool's own fixed phrase, never the model's description.
- **M30 — a summarize or rewrite step nobody asked for is refused before a create**
  (`checkUnaskedSteps`, `Tool.askedForBy`).
- **M31 — a create plan that drops a requested send is refused** (`checkDroppedSends`).

**Small items and memory (M32 to M34)**
- **M32 — small items:**
  - a second hotkey press during capture is ignored;
  - a previous turn older than 10 minutes is not sent;
  - a prose reply was shown with a lead (M36 later replaced this with answers);
  - `tellTime` gained "both".
- **M33 — `remember` asks before it replaces a different value.** "social" and "#social" count
  as the same channel.
- **M34 — junk first writes are stopped**, by rule B (the subject must be named) and rule D (no
  line breaks, at most 500 characters). Each job records whether it was typed or spoken.

**The beta's groundwork (M35, B1 to B7b)**
- **B1:** repo hygiene, a CSP, gitleaks, and the licence and security docs.
- **B2:** one config source, keys encrypted at rest, and a settings window.
- **B3:** the Chrome helper, a profile for the agent.
- **B5:** local data and logs.
- **B6:** a smoke test.
- **B7:** the installer, and the optional voice download.
- **B7b:** look and feel.
- The fixed decisions (MIT, Windows only, bring your own keys, no telemetry, an unsigned
  installer, Electron 33 for beta.1) are in spec §9, M35.

**Screen talk (M36)**
- A screenshot of the display under the pointer goes with each instruction while "Let it see my
  screen when I ask" is on. It is never stored, and only its byte count is logged.
- A question the model answers with no tool is shown and spoken as an **answer**, not logged as
  a miss.
- "Where" questions point with an arrow. The rectangle still comes only from UI Automation, and
  the explanation is written by the chooser, the step that read the real controls.
- Follow-ups see up to three recent turns from the last 10 minutes.
- **A finding that predates M36:** content protection had never worked. Electron 33 drops it
  when it is set before a window's first show, so the bar, pill and overlay were visible to
  screen sharing from M16 to M35. It is now re-applied on every show (`keepOutOfCaptures`).

## Decisions made (by Sejal) that a fresh session must not undo

| Decision | Where it lives |
|---|---|
| The HeyClicky direction first, M35 paused after B7b | spec §9 M35, M36 |
| Two earlier decisions reversed on purpose: a screenshot goes with each instruction again (M15's privacy posture had removed it), and a no-tool reply is an answer, not a miss | spec §2 "Added after v0 (M36)" |
| Every eval runs on the app's own resolved models (gpt-5-mini, low effort) | `tests/eval/realModel.ts`, `asTheAppResolves` |
| No real-model eval unless Sejal asks for that run; each plan states its cost | memory, and each M36 fix record |
| Approval questions: no more prompt edits. A waiting job's sentence leads the answer in code | `core/jobs/answerLead.ts` |
| With the screen off, a screen question is sent **without the clipboard** | `core/screenQuestion.ts` |
| A new connector or surface is in scope, but ask first (it is a cost question) | spec §2, CLAUDE.md |
| Nothing automated creates, posts or sends for real; only a person ticks a box | CLAUDE.md, the close-out skill |

## What is verified, and how strongly

- **Tests:** every rule added from M20 on was also mutation-tested: broken on purpose with the
  Edit tool, and the suite checked to fail. Each milestone's spec entry has its mutation table.
  M36's closing table has 55 mutations, all caught (two only after a stronger test).
- **Scripts against the real thing:**
  - `scripts/screen-talk-recon.cjs` 10/10 (capture size and timing, our windows absent);
  - `scripts/look-recon.cjs` 37/37;
  - `scripts/csp-recon.cjs`;
  - `scripts/ask-recon`.
- **A person at the keyboard:** see each checklist. For M36, Sejal saw:
  - H3, the pointer;
  - H4b, a follow-up;
  - H5, H5b and H5c, the screen setting off;
  - H6, a screen share;
  - H10, the hotkey back into a listening bar.
- **Not seen by a person:** M36's H1, H2, H4, H7, H8 and H9, run by guarded scripts only, and
  the open boxes in the M20 to M34 checklists (`docs/context/README.md` lists the counts).

## What the next session needs

1. **M37 needs a plan** (Plan Mode, approved before code). Its baseline from M36:
   - calls take about 4–10 s with an image, against HeyClicky's ~2 s;
   - follow-up answers come back as long lists, not 1–3 sentences.
2. **The dev app is usually running.** It holds the electron build of better-sqlite3, so
   `npm test` fails on SQLite. Do not kill the app. Run the suite with a temporary config that
   aliases a node build of better-sqlite3, and delete the config afterwards. Run tests with
   `npm test` or `node scripts/vitest.mjs run <file>`, never bare `npx vitest` (CLAUDE.md, M35).
3. **Clear `ELECTRON_RUN_AS_NODE`** before `npm run dev` or an eval.
4. **M36's open limits** (spec §9 M36, close-out record):
   - **Approval questions with nothing waiting** can still be answered from the clipboard.
   - **An earlier turn's result can carry copied text** while the clipboard itself is withheld.
   - **Where the font is.** The scripted runs pointed at "View" for Notepad's font, Sejal's run
     at "Settings".
   - **Old eval scores.** The gated evals' older scores are from gpt-5 wherever the `.env` named
     no model, and have not been re-run.

## Open findings, queued behind Phase 1

**From M34:**
- memory housekeeping ("forget" is unbuilt; stored junk; bare channel facts);
- the unknown-channel gap (a cache-only directory method; needs Plan Mode, seven decisions);
- paraphrased first writes refused;
- "Samurai is this."-shaped writes that rule B cannot see;
- Win+H voice typing marked `typed`;
- the missing "#" (cause still unknown);
- the older queue (spec §9 M33, M34).

**From M35:** B8–B10 and H-B7b. `docs/post-release-ideas.md` holds what was deferred, starting
with the Electron upgrade.

## Lessons

All in `CLAUDE.md`'s testing discipline, by milestone. The ones a new session is most likely to
need again:
- **An eval must see what the app sees.** Check its fixture, its control list, its model and its
  wrapper (M19, M36).
- **A fake must fail the way the real thing fails.** A synchronous fake cannot test ordering.
- **Fixing a refusal can expose a worse outcome**, a retry included (M19, M23).
- **A prompt rule competes with every rule around it.** Measure the controls, not just the
  failure (M28).
- **If something must not appear in an answer, do not send it to the model** (M36).
- **A test's setup can end the state the bug lives in** (M36).

## Where things are

- **Screen talk:**
  - `src/core/screen/screenshot.ts`, `src/main/screen/ScreenGrabber.ts` (capture);
  - `src/core/llm/userContent.ts` (the image in the request);
  - `src/core/recentTurns.ts` (follow-ups);
  - `src/core/screenQuestion.ts` (the screen-question rules);
  - `src/main/contentProtection.ts` (our windows out of captures);
  - `src/renderer/overlay/arrow.ts` (the arrow);
  - `tests/eval/screenTalk.eval.test.ts` (the eval).
- **Jobs and the pill:** `src/core/jobs/` (`pill.ts`, `answerLead.ts`); ARCHITECTURE §4g.
- **Plan checks:** `src/core/chain.ts` (`checkUnaskedSteps`, `checkDroppedSends`).
- **Config and keys:** `src/core/config.ts`, `src/core/secrets.ts`.
- **The settings gear:** `src/main/settingsGear.ts`.
- **Close-out procedure:** `.claude/skills/milestone-closeout/`.
