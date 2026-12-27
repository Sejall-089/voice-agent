# Project Context — Update 14 (M44: the task engine on the desktop)

Read alongside `spec.md` (§2's "Added after v0 (M44)", and §9's M44 entry with its close-out), `docs/M44-plan.md`,
`docs/M44a-recon-runs.md`, `docs/M44-live-checklist.md`, `ARCHITECTURE.md` (§4n) and `CLAUDE.md` (the M44
lessons). Supersedes Update 13 for *status*. Update 13 stopped at M43's close, with M44 next.

## Status (2026-12-18)

- **M44, the task engine on the desktop, closed 2026-12-18 with named gaps** (her call). Started 2026-12-17, plan
  approved in Plan Mode, built in five parts (M44a to M44e), then her live pass: **40 of 41 ticked**, re-watches 5
  of 9. Thirteen findings (F1 to F5, F8 to F13; there is no F6 or F7). All are fixed and re-watched except F5 (a
  hearing fault, queued), F12 (5.4, left for M45) and F13's wording follow-up (deferred on her say).
- **It is the first milestone that acts on its own.** §2 now lets in one bounded task loop. Any loop without
  those bounds is still out, and so are mouse clicks and a point from a model (M46).
- **Still started, not closed:** M40 (her live pass owed) and M41 (its open boxes), both on her say.
- **Next: M45, the task engine on websites.** It gets its own Plan Mode plan and §2 change first, and carries F12.
  Nothing is built without her say.
- **Tests:** 6557 passed, 191 skipped (the opt-in real-model evals among them), 263 files run (+1 skipped), at
  M44's close. Typecheck clean.

## What M44 is

"Show me how to…" walks her through a task in the app in front, one box at a time: her click inside the box
shows the next. "Turn on…" does it through UI Automation patterns and a closed list of keys, never a mouse click.
It is offered with Pointing on and OpenAI as the provider; otherwise a stub says why.

- **The bounds, in code:** 15 steps, 5 minutes of its own time, 20 model calls, one task at a time, one tool per
  round (`core/task/bounds.ts`, `lock.ts`). Every step goes through the planner's `runStep`: registry,
  validation, tier, narration, confirm, the same gates as a lone call.
- **The mode is code's** (`core/task/mode.ts`). The model asks for show or do. Code can only turn do into show
  (a browser in front, Windows not in English, words asking to be shown), or refuse (Pointing off, or the Voice
  Agent window under the hotkey).
- **Risk:** risky control names and risky keys come from fixed lists in core (`riskyNames.ts`, `keys.ts`) and are
  always confirmed. No argument or model can lower a tier.
- **Where it acts:** ordinary windows only. Never the app's own windows, elevated windows, terminals, browsers,
  the desktop or a password field. A control is acted on only if the host finds it again exactly once (`FIND`,
  then `DOACT`).
- **Screen text** goes to the model as data and is never logged. The `[task]` log lines have fixed shapes: tool,
  control type, tier, outcome, time, calls.

**The parts:**
- **M44a, recon:** R1 to R5, her runs (`docs/M44a-recon-runs.md`; fixtures in `tests/fixtures/uia/m44`).
- **M44b, the engine against fakes** (`core/task/engine.ts`).
- **M44c, Show me:** `pointTo` holds a box until her press lands inside it (judged in DIP, one shared click
  watcher), up to 2 minutes. A step's line is shown in the notch row, not spoken (her answer).
- **M44d, Do it:** the do tools (`core/tools/task/act.ts`, `keys.ts`) and `WindowsTaskHands`.
- **M44e, wiring and words:**
  - a running task lives in the jobs notch;
  - the hotkey pauses it, and Resume carries on;
  - the focus hand-back sends Alt then `SetForegroundWindow`, as her recon measured (8 of 8);
  - the window reader follows the root owner;
  - main's `TaskSetup`;
  - `task` offered to the model with one prompt line.

**The live findings, and what changed:**
- **F1:** M43's reading rule turned an action into a read. "Delete this file" read the selected Word file and sent
  its text to OpenAI. Now a reader replaces an answer only when the request reads (`asksToRead`).
- **F2:** Settings' Night light switch was hidden by pointing's dedup rule. Now a task keeps a nested control that
  can do more than its row (`hidesForTask`).
- **F3 and F4:** the wording of `task` and `CHOOSE_SYSTEM`. Do for anything asked to be done, and one step no
  other tool does is a task too.
- **F8 and F9:** the planner is told the app in front by name, never the window's title ("App in front:
  Calculator", `core/screen/frontApp.ts`). Acting on a selected file in Explorer is a task.
- **F10:** every refusal an act can meet is judged before its confirm or line.
- **F11:** a task is refused when the Voice Agent window was among the windows the hotkey's snapshot passed
  over. The host's `FG` lists them.
- **F13:** the planner is told "App in front: Voice Agent" in that case.
- **F12:** measured, not fixed. A browser menu taller than her screen leaves its Settings item out of view. See
  Open, queued.

## Decisions made (by Sejal) that a fresh session must not undo

| Decision | Where it lives |
|---|---|
| Do it comes with Pointing, with no switch of its own; OpenAI only | spec §9 M44, her answers 2026-12-17 |
| A control with no UI Automation pattern is pointed at, never clicked: no mouse clicks in M44 | spec §2, §9 M44d |
| Steps shown in the jobs notch with the box drawn first; only the start, a confirm and the end are spoken | spec §9 M44c |
| A fresh screenshot each round only with "Let it see my screen" on | spec §9 M44 |
| A running task lives in the jobs notch; the hotkey pauses it, Resume carries on | spec §9 M44e |
| The planner is told the app in front by name only, never the window title | spec §9 M44 F8 |
| No task in the app's own windows, even when the island is over them | spec §9 M44 F11 |
| 5.4 (a browser walkthrough) left for M45; no "going round" stop added | spec §9 M44, F12 |
| F13's clearer refusal and prompt line deferred ("keep it for later"); refusing in code before the model was rejected, because questions and taskbar pointing must still work from that window | spec §9 M44 F13 |
| Everything Update 13's table lists | Update 13 |

## What is verified, and how strongly

- **Mutation passes:** 249 of 251 caught over the milestone. M44b 27, M44c 28, M44d 63, M44e-2 19, M44e-3 33 of 34
  (one equivalent), M44e-4 9, F1 12, F8 and F9 20, F10 9 of 10 (a deliberate duplicate), F11 12 then 6, F13 4, F2 7.
  The table is in spec §9 M44.
- **Paid checks, each on her say:** the task eval (`tests/eval/task.eval.test.ts`) and its re-runs after each
  wording change. The last whole run was chat 72 of 72 and Realtime 62 of 72; Realtime's misses were cases sent
  with no screenshot, which the eval cannot supply for those windows. At most about $2.85 in all, by the gate's
  estimates.
- **Scripts against the real thing:**
  - `ask-recon task-step` (3 of 3) and `task-act` (25 of 25);
  - `ask-recon focus-handback` (8 of 8);
  - `front-app-recon.ts`, `fg-front-recon.ts` and `browser-menu-recon.ts`, read-only, counts or handles only.
- **A person at the keyboard:** 40 of 41 boxes. Watched: Show me and Do it in Notepad, Settings, Calculator and
  File Explorer; confirms; every refusal kind except read-only fields; Stop, pause and Resume; switching; the
  jobs notch; the hand-back; privacy.
- **Named gaps:**
  - 5.4 (F12);
  - R.7 and R.8's Notepad control, not run;
  - R.2 open as written, its failed parts watched later;
  - F3 on Realtime, about 1 in 3 Show me in the eval;
  - F5;
  - F13's wording;
  - "open Settings and turn on night light" in one request;
  - four older evals sending titles the app never sends.

## What the next session needs

1. **Start M45 in Plan Mode** with the M45 handover (removed; in git history up to c1f3186) (the prompt, the decisions and discussions it
   carries, and the questions the plan must answer), from `docs/capabilities-roadmap.md` ("M45: task engine,
   part 2"). The same loop
   would drive the app's own Chrome through CDP. It needs a §2 change (acting in web pages is OUT today) and
   carries F12. Full process.
2. **Her live pass plans on Realtime** (`gpt-realtime-2.1-mini`). The task model is the chat model
   (`gpt-6.1-terra`, Responses API). An eval must send what the app sends: the app's name, never a title (F8).
3. **Reading a live run:**
   - `[task] round N | tool … | control <type> | tier … | outcome … | ms | calls`;
   - `[task] hand-back sent` and `focus handed back`;
   - `[pointing] app in front … (named)`;
   - `[main] confirm window shown` and `approved`.

   The action log (`memory.db`) has one row per step and one per task (`{"mode":"do","steps":N}`). The app log's
   times are UTC; she is on IST. No control name or screen text is logged.
4. **Her app is usually running.** Never kill it. Clear `ELECTRON_RUN_AS_NODE` before Electron or vite-node, and
   run TypeScript scripts with `npx vite-node` (tsx fails on top-level await). Tests: `npm test` or
   `node scripts/vitest.mjs run <file>`.
5. **A recon on her desktop that presses keys or clicks runs only when she asks**, and never ticks a box. Don't
   read her files. Recons print counts only, and fixtures are generated and redacted.

## Open, queued

- **From M44:**
  - F12 to M45;
  - F5 (heard wrong) with the transcription work;
  - F13's wording (a small paid eval, about $0.10 to $0.15, on her say);
  - "open Settings and turn on night light" in one request;
  - the four older evals' titles;
  - R.7 and R.8's Notepad control.
- **From Update 13, unchanged:**
  - M43's F1 (typed text planned by Realtime);
  - M40's live pass and M41's open boxes;
  - M42's 5.3 (the demo video) and 5.5 (testers), then SignPath;
  - F7's second re-watch;
  - M37's finding 3 re-watch;
  - notepad-font F2;
  - M39's F8 with P3;
  - M34's seven findings.

## Lessons

In `CLAUDE.md`'s testing discipline, under "M44":
- **A filter written for one feature decides what the next feature can do** (F2: pointing's dedup hid the switch).
- **"Which window was she in" has as many answers as the app has windows that stack** (F11: the island over the
  Voice Agent window).
- **A refusal the handler would make belongs before the confirm** (F10).

M44 also bore out older lessons:
- An eval sent a window title the app never sends (F8; M36's "an eval must see what the app sees").
- F12's first guess at a cause was measured and was wrong (M21's "the cause is a hypothesis").
- F1 was a rule written before tasks existed (M36).

## Where things are

- **The loop:** `src/core/task/`:
  - `engine.ts`, `bounds.ts` and `lock.ts`;
  - `mode.ts`, `targets.ts` (window kinds, `startedInVoiceAgent`) and `follow.ts`;
  - `controls.ts` (`taskWindow`, `hidesForTask`) and `request.ts`;
  - `riskyNames.ts`, `keys.ts` and `meta.ts` (the `task` meta-tool).
- **The tools:** `src/core/tools/task/` (`pointTo.ts`, `act.ts`, `keys.ts`, `shared.ts`).
- **The app in front:** `src/core/screen/frontApp.ts`.
- **Main:** `src/main/task/taskSetup.ts`, `WindowsTaskHands.ts`. The host's `FG`, `FRONTAPP`, `TASKENUM`,
  `TARGETFACTS`, `TASKFRONT`, `FIND`, `DOACT` and `FOCUS` are in `src/main/uia/WindowsElements.ts`.
- **Recon:** `scripts/ask-recon/` (`task-step`, `task-act`, `focus-handback`), `scripts/uia-*-recon.ps1`,
  `front-app-recon.ts`, `fg-front-recon.ts`, `browser-menu-recon.ts`.
- **Close-out procedure:** `.claude/skills/milestone-closeout/`.
