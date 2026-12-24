# CLAUDE.md — working rules for this repo

Read `spec.md` and `ARCHITECTURE.md` before writing code. `spec.md` is the source of
truth for scope, stack, and decisions.

## How to work here
- **Use Plan Mode for anything structural** (new module, interface change, data model
  edit). Propose the plan, wait for approval, then implement.
- **Build milestone by milestone** (spec.md §9 — every milestone there is ticked through
  M34. **M35, the public beta release, was finished inside M42** (B8–B10 and H-B7b done there; its H7, the
  demo video, is M42's open 5.3; checklist `docs/M35-release-checklist.md`). **M36, screen talk, closed 2026-12-05** with
  named gaps (`docs/M36-live-checklist.md`: 7 of 13 ticked, six run by script only): the first
  slice of the HeyClicky direction. **M37, realtime voice and captions, closed 2026-12-06**
  (`docs/M37-live-checklist.md`: 11 of 11 ticked): OpenAI Realtime hears and plans in text, Piper
  speaks sentence by sentence, the bar captions it. Of its four findings, 4 became taskbar
  pointing and 2 was fixed with it; 1 is queued and 3 is built (spec.md §9 M37 close-out). **Pointing at the taskbar closed 2026-12-07** (`docs/taskbar-live-checklist.md`: 14 of 14
  ticked, with named gaps in spec.md §9): it reverses M16's "foreground window only" line for the
  taskbar alone. **M38 (the top-centre island, the history thread, Clear history) closed 2026-12-07**
  (`docs/M38-live-checklist.md`: 32 of 35 ticked, with named gaps in spec.md §9 M38). **M39
  (the notch) closed 2026-12-10** after two live passes (`docs/M39-live-checklist.md`: 91 of 97
  ticked, with named gaps in spec.md §9 M39: 1.6 waits on F8, 2.4 needs the installed build, 5.7
  and 7.15 are optional, 6.4 is seen only by chance, 8.3 runs on her say). Carried out of it: P12
  ("give me the link for YouTube" refused, the model left `openTarget`'s url blank) is deferred on
  her call to her coming plan for the agent's capabilities, to be folded in there; P3 goes with F8
  to M34. **Roadmap v2 (M40 to M51) was approved 2026-12-10** (`docs/capabilities-roadmap.md`,
  top half; spec.md §9), replacing v1's order the same day. It covers many users and doing tasks
  by voice:
  - M41 hear faster;
  - M42 beta for other people (bring your own key, signed, auto-update);
  - M43 web search and reading;
  - M44 and M45 the task engine (desktop, then websites);
  - M46 points from a screenshot where UI Automation is blind;
  - M47 routines;
  - M48 more apps;
  - M49 preferences;
  - M50 hosted accounts;
  - M51 Mac.

  Each milestone gets its own Plan Mode plan and §2 change first. Until then §2 and the scope
  guardrails below stand as written. **M40 (moving off
  `gpt-4o-mini-transcribe`) is started, plan approved 2026-12-10** (`docs/M40-plan.md`): recon
  done, `gpt-transcribe` chosen as the default, M40c built (`LLM_TRANSCRIBE_MODEL`), the app-path
  eval 12 of 12; her live pass is owed (`docs/M40-live-checklist.md`, F7's re-watch folded in). **M41 (hear faster) is started, plan approved 2026-12-10** (`docs/M41-plan.md`): streaming while you speak, hold-to-talk, your words, cloud dictation. M41c (send while I speak), M41e (your words, off by default) and M41f (cloud dictation, its cleanup opt-in) are built with their mutation passes; M41d (hold-to-talk) is built (2026-12-12, mutation pass 11 of 12, the twelfth a dead check removed). Live pass 2026-12-14: 24 of 32 ticked (`docs/M41-live-checklist.md`); open are 4.4, 5.3 to 5.5, 7.6, 7.8 and §6 (your words). Its F1 (the notch flashing off centre) is fixed and re-watched; F2 (the jobs notch) is fixed, part re-watched; F3 (whisper heard "Notepad" as "note bag") is fixed with a hint of app names and re-watched (its §9). The bar hotkey is Alt+Space since 2026-12-12 (her pick: two touching keys), with Ctrl+Shift+Space as the fallback. **M42 (beta for other people) closed 2026-12-16** (`docs/M42-plan.md`, `docs/M42-live-checklist.md`: 23 of 26 ticked, with named gaps in spec.md §9 M42: 5.3, the demo video, and 5.5, testers, are hers for later, and 1.4 is watched only if it recurs; R1 to R7 re-watched on the published betas, up to beta.5; the SignPath application is drafted, `docs/signpath-application.md`, and waits for the video and testers). **M43 (web search and reading) closed 2026-12-17** with six named gaps (spec.md §9 M43: 1.1, the quick path
  unseen live because of F1, her call; 4.1 and 9.6 failed as written, their fixes re-watched; 7.1, 7.2 and 9.9
  optional, test-only). Its plan was approved 2026-12-16 (`docs/M43-plan.md`): M43a `webSearch` with links a tool vouches for and P12, then M43b `readPage` (the page's text through UI Automation, never fetched), then M43c `readFile` (the file selected in Explorer); full process; recon first. **M43a is built**
  (2026-12-16: the paid recon 6 of 6; `webSearch` sends the query and her country and time zone; links come
  only from the search's cited pages and main opens only those; P12's two lines; 20 mutations, all caught).
  Its eval ran 2026-12-16 (chat 30 of 33, Realtime 32 of 33, P12 9 of 9 on both; every miss "who won the
  match last night", asked back). Since then (2026-12-16, her asks): sources drawn as link chips; the
  out-of-credit error recognised (`credit_balance_exhausted`); and searches split **quick** (`gpt-6-luna`,
  median 3.3 s in the speed recon) or **careful** (terra), labelled by the planner, 6 mutations caught.
  All three checks ran (about $0.63; spec.md §9 M43a). The label was reworded after Realtime got careful 8 of
  15; now 18 of 18, its misses all toward careful, and chat 32 of 32. The "can't confirm" line is now for
  careful searches only. Voice planning is already the fastest (1.5 s).
  Her live pass 2026-12-16: 18 of 22 ticked (`docs/M43-live-checklist.md`). F2 and F4 are fixed and re-watched.
  Open, her call: F1 (typed text is planned by Realtime too). F3 (a link answered as unclickable text) and F5
  (spoken "give me the link" opened the site) are built as `giveLink` plus a link rule in the planner (10
  mutations caught; eval links 14/14 terra, 13/14 Realtime, opens 6/6), re-watched 2026-12-16: 5 of 6 (§8). Open:
  F6 (a personal reference the model guessed an address for got the site-addresses sentence) is fixed: a
  link under "my"/"our" is refused in code (5 mutations caught), re-watched 2026-12-16 (§8 now 6 of 6). M43b's recon is done (2026-12-16: TextPattern reads the page in all three browsers, 1 to 100 ms; a first read
  can be cold for about 1 s; PDFs give almost nothing; `docs/M43-plan.md`). **M43b is built** (2026-12-16: `readPage`, with Pointing on only, her call; 11 mutations caught); her live
  pass 2026-12-16: 7 of 9 (§9). F7 (a PDF answered from the screenshot, no tool) and F8 (`ask` filled with
  screenshot guesses) are fixed (5 mutations caught) and re-watched 2026-12-16 (§10, 4 of 4). M43c (`readFile`)'s
  recon is done (her runs, `docs/M43-plan.md`); **M43c part 1 is built** (2026-12-16: the file selected in Explorer or on
  the desktop, text, PDF and .docx, with Pointing on; the window in front picks readPage or readFile; 14 mutations
  caught; the packaged check passed; spec.md §9 M43c). **M43c part 2 is built** (2026-12-16: "Choose a file…" on
  the no-file reply opens Windows' open-file dialog on that press only; the file picked runs as a job; 12 mutations
  caught). Her live pass 2026-12-17: §11 15 of 15 ticked, no findings
  (the checklist 50 of 56). **M44 (task engine, desktop) closed 2026-12-18, plan approved by Sejal 2026-12-17**
  (`docs/M44-plan.md`). The §2 change is recorded. **M44a (recon) is done** (R1 to R5 run by her,
  `docs/M44a-recon-runs.md`; fixtures in `tests/fixtures/uia/m44`). **M44b (the engine against fakes) is built**
  (2026-12-17: `core/task/`, every step through `runStep`; 27 mutations caught; nothing offered to a model until
  M44e). **M44c (Show me) is built** (2026-12-17: `pointTo`, a held box, her press judged in DIP, one shared click
  watcher, the notch row; a step's line shown, not spoken, her answer; 28 mutations caught; its real-shell check
  `ask-recon task-step` runs on her say; her run passed 3 of 3). **M44d (Do it) is built** (2026-12-17: the do tools
through `runStep`, the risky names and closed keys in core, ordinary windows only, the control found again exactly
once before each act (`FIND` then `DOACT`), typing checked against the focus, no mouse clicks; its real-shell check
`ask-recon task-act` runs on her say). **M44e (wiring and words) is started, its own plan approved 2026-12-17**: M44e-1
(the focus recon, her four runs: Alt then `SetForegroundWindow` 8 of 8) and M44e-2 (a running task lives in the jobs
notch, the hotkey pauses it; 19 mutations caught) are done. M44e-3 (the window reader by root owner, the focus
hand-back as measured, main's `TaskSetup`; 33 of 34 mutations, the last equivalent) and M44e-4 (`task` offered with
Pointing on and OpenAI, a stub saying why otherwise, one prompt line; 9 of 9) are built. The eval ran on her say (spec.md §9 M44e:
chat 45 of 45, Realtime 42 of 45 after the wording fix; loop 14 of 15). **M44 closed 2026-12-18 with named gaps**
(`docs/M44-live-checklist.md`: 40 of 41 ticked; spec.md §9 M44): 5.4, a browser walkthrough going round (F12,
measured: the menu is taller than her screen), carried to M45; R.7 and R.8's Notepad control not run; F3 still Show me
about 1 in 3 on Realtime; F5 a hearing fault, queued; F13's wording deferred on her say. **M45 (task engine, websites, in all her browsers)
closed 2026-12-24 with named gaps** (`docs/M45-live-checklist.md`: 33 of 40, the re-watch 11 of 16, then 4 of 5; spec.md §9 M45), plan approved by Sejal 2026-12-18 in Plan Mode (`docs/M45-plan.md`, from `docs/M45-handover.md`; the §2
change is recorded, "Added after v0 (M45)"). It has one page engine in core and three tiers into a browser: CDP over
the agent's Chrome port; CDP through a Voice Agent extension (`chrome.debugger` with native messaging, HeyClicky's way)
in Chromium browsers; and UI Automation as the fallback (Firefox, or no extension), where a press of anything with a
risky name or id is confirmed (her call 2026-12-23; every button at first). Clicks are hit-tested CDP clicks, and her cursor never moves. Build order: M45a (docs, test site, recon) to
M45h, then the eval on her say. M45a is done; Firefox is not measured (she has none), so M45f puts that to her. **M45b is
built** (2026-12-19: `core/web/`, against captures of the local test site; nothing acts in a browser yet; 40 mutations
caught). **M45c (acting in a page over CDP) is built** (2026-12-19: `core/browser/CdpTaskHands.ts` acts, `core/web/act.ts`
judges; checked in a throwaway Chrome by `scripts/web-act-check.ts`; 48 mutations caught; Ctrl+C is confirmed now, on the
desktop too). **M45d (entry and following) is built** (2026-12-19: `core/web/taskPages.ts`, `openSite`, `openApp` in a task,
Settings added to the apps; `scripts/web-task-check.ts` and `scripts/task-windows-check.ts` passed; mutations in spec.md §9
M45d). The app acts in web pages now, in the agent's own Chrome only. `openSite` is confirmed when her words don't name the
site. Bringing a window forward is unseen on her desktop. **M45e (the extension) is built** (2026-12-19: `extension/`, `bridge/Bridge.cs`, `core/browser/` and
`main/browser/`; she adds it in Settings → Accounts, "Your browsers"; Cancel on the browser's bar ends the task; `scripts/extension-check.ts --window`
passed on a throwaway Chrome; 86 mutations caught). She has not added it to a browser yet. **M45f (the UI Automation fallback) is built** (2026-12-23: `core/web/plain.ts` and
`plainPages.ts`, five host commands; Chrome, Brave and Edge without the extension, a risky name or id confirmed (her call 2026-12-23), guest
windows worked in, fields refused by their words too, no download guard; Firefox, Opera, Vivaldi and Arc stay Show me until measured; `scripts/plain-task-check.ts`
passed in throwaway Chrome and Brave; 64 mutations caught). **M45g is built** (2026-12-23: up to 50 controls out of view listed, `scrollTo`
in both modes by ScrollItem or CDP, nothing out of view pointed at or acted on through UI Automation until scrolled to, the going-round stop in
`core/task/circles.ts`; checked in throwaway Chrome, Brave and Edge; 55 of 57 mutations caught, 2 equivalent). **M45h (words, docs) is done** (2026-12-23:
the task prompt's web lines, the chooser's line for sites, ARCHITECTURE.md §4o; its eval ran 2026-12-23 on her say: chat 42 of 42, Realtime 21 of 42 with the screen off and 33 of 42 with it on, whole
tasks 23 of 24). Realtime's R1 to R3 have guards in code (2026-12-23, plan approved by her: `core/webRequest.ts` and
`readerInsteadOfSummary`; 28 of 28 mutations; the eval scored on what the app runs: Realtime 36 of 42 screen off, 39 of 42 on,
chat 42 of 42; spec.md §9 M45). The live checklist is written (`docs/M45-live-checklist.md`, 40 boxes; every check script
passed on the final tree). **Her live pass 2026-12-24: 26 of 40 ticked, findings F1 to F18. The fixes are built the same day, plan approved
by her** (spec.md §9 M45): pausing never hands the keyboard back; no extension no longer fails; her words reach a task in more shapes
(`core/webRequest.ts`); a search she asked for and a tick in a form don't ask (§2 changed, her call); F11 is not to be built. 160 of 164 mutations
caught (2 equivalent, 2 in dead conditions since removed); the eval: Realtime 27 of 27 and 25 of 27 on her pass's phrases, every old case held; **her re-watch ticked 10 of 16**. Its R1 (the box stayed when its control moved: Exit came under it) and R2 (a flash on the next page) are fixed, 24 mutations
caught; R3 (a quick search answering with a question) is fixed in its wording, measured on 20 searches (6 of 6 asked back before, 0 of 14 after).
Her look 2026-12-24: 4 of 4. It found R4 (the wrong menu once was stopped as "going round") and R5
(a scroll took a step number), both fixed, 9 mutations caught, seen by her (11.21). The close-out found that R2's fix had never run in the app (`TaskPages` dropped the signal): fixed, 5 mutations caught, her look owed
(11.22). After it: the talk about keys and the speed-ups she put off until M45 closed, then M46, which needs its own plan. M40's and M41's open boxes wait on her say. Nothing else is started without a person's say. **The chat model is `gpt-6.1-terra` since 2026-12-14, through the Responses API** (spec.md §3f; the old ones were shut down): built, its paid evals 83 of 85 (both others safe); her live look 3 of 3 (`docs/M41-live-checklist.md` §8). **F7 (speech heard in another language) is built,
  1 of 2 re-watched, its guard seen firing three times in the app's log** (`docs/F7-live-checklist.md`; spec.md §9 F7). Queued: moving the
  Realtime transcription off `gpt-4o-mini-transcribe` before OpenAI shuts it down on 2027-02-26
  (spec.md §9 F7), and M34's seven open findings. **M37's finding 3 (the
  caption shows the sentence as written) is built and its re-watch is owed**
  (`docs/caption-live-checklist.md`). **M37's finding 1 (Notepad's font points at Settings, not
  at "View") is built and re-watched, 3 of 4** (`docs/notepad-font-live-checklist.md`). Its F3 (the
  island covered what it pointed at) is fixed and re-watched; its F4 (a tall island has no clear
  place, so the marker can still be drawn on it) is left as a known limit on her say; its F2 (a
  "how do I" question answered in words) is queued. M34's seven: memory
  housekeeping ("forget", stored junk, bare channel facts), the unknown-channel gap,
  paraphrased first writes refused, "Samurai is this."-shaped writes rule B cannot see, Win+H
  voice typing marked `typed`, the missing "#" (cause still unknown), and the older queue). Do
  not jump ahead. Each milestone must run and be committable
  before starting the next.
- **Respect the scope guardrails** (spec.md §2, which is the list — this is a summary of it).
  If a task seems to need anything still OUT of scope (mouse clicks, any vision-driven clicking
  or a point from a model (M46), acting in web pages beyond M45's tiers, a Mac/Linux shell, an agent loop
  beyond M44's bounded task loop, UI beyond the notch / pointing overlay / jobs notch (the M23 pill's
  window) / settings window / the app's own confirm dialog (M39) / Windows' open-file dialog on a press of
  "Choose a file…" (M43c), resuming a job after a
  restart, auth, accounts or cloud sync), stop and ask — don't
  scaffold it "just in case". **A new connector or
  surface is not out of scope, but ask before adding one** (spec.md §2: it is a cost
  question). Voice, DOM-based Gmail/Notion, pointing, fixed chains of up to three tools,
  MCP connectors, screenshots sent with an instruction and plain-text answers (M36), and the
  recording sent to OpenAI Realtime with "How it hears you" on Realtime (M37b) are all built —
  do not stop for those. **M44's bounded task loop is in scope from the part that builds it**
  (spec.md §2, "Added after v0 (M44)"). It has "Show me" and "Do it", acts through UI Automation
  patterns and a closed list of keys, and makes no mouse clicks. **M45's web tasks are in scope from the part that
  builds each** (spec.md §2, "Added after v0 (M45)"). They act in web pages through CDP (the agent's Chrome, or the
  Voice Agent extension) or UI Automation. A CDP click is hit-tested at the element's own box. There is no OS mouse
  click, and nothing is acted on in a browser's own interface, a cross-origin frame, a password, card, code or file
  field, Google's account pages or a private window. The extension and its native host are a surface she approved.
- **Two process tiers (roadmap v2, 2026-12-10).** The **full process** (Plan Mode, recon, a
  mutation pass, a live checklist, her ticks) applies to anything that can send, delete, click,
  pay or run on its own. The **light process** (the typecheck, the suite, one person's look)
  applies to prompt wording, visuals and docs. It has no mutation pass and no numbered checklist,
  unless the change lets something act.
- **MockShell first.** Build and test the core against `MockShell` before wiring the
  real `WindowsShell`. `/core` must never import `electron`.

## Non-negotiables
- TypeScript strict; no `any` in `/core`.
- The LLM proposes, the planner disposes: registry check + validation + confirm gate
  are deterministic and must never be bypassed.
- Every `dangerous`-tier call (`sendMessage`, `sendReply`, a connector create) always passes
  through `shell.confirm()`; every `caution`-tier call narrates first (`core/risk.ts`). One
  exception, Sejal's call in M39i: `pointAt` announces itself as the pointer icon in the notch,
  not in words, and is not spoken (`narrateAs: "pointing"`, read by the planner from the tool's
  declaration, never from a model).
- **The task loop (M44) is bounded in code:** 15 steps, 5 minutes of its own time, 20 model calls, one
  task at a time, and one tool per round. Every step goes through `runStep`, the same gates a lone call
  uses. Risky control names and risky keys come from fixed lists in core and are always confirmed, and no
  argument or model can lower a tier. A control is acted on only if the host finds it again exactly once.
  There are no mouse clicks, and nothing is acted on in the app's own windows, elevated windows, terminals,
  a browser's own interface or password fields (web pages: spec.md §2, M45). Screen text goes to the model as data and is never logged.
- Secrets only from `.env`; never log the API key or webhook URL.
- Unregistered requests → graceful refusal + `logMiss()`. Never invent a tool. Since M36 a
  question the model answers in plain text with no tool is an **answer** (shown, spoken, logged
  `answered`), not a miss; an empty reply is still the refusal, and an action still needs a tool.
- Since M36 a screenshot goes to the model with each instruction while "Let it see my screen"
  is on. It is never persisted or logged (a byte count at most), and a coordinate never comes
  from a model.
- Since M37b, with Realtime chosen, the recording goes to OpenAI at Enter, and never before it.
  **M41 changes this, from M41c on, with "Send while I speak" on (the default):** audio goes as
  you speak, from the moment the press's socket is ready, never before the press. A cancel
  clears the buffer and closes the socket. Dictation goes the same way unless "Private
  dictation" is on (M41f).
  Text the Realtime model writes beside a tool call is never shown or spoken, and an error event's
  message is never logged (a wrong key's quotes the key): a code at most.

## Testing discipline (learned the expensive way, M10-M14)

Every milestone from M10 on has produced at least one live bug no fixture caught. These are the
patterns behind them — each cost a real debugging session.

- **"Only a live run can prove it" excuses request SHAPING, not error CLASSIFICATION.**
  `GoogleCalendar.ts` shipped untested on that argument, and both bugs the first live run found
  were in the half that was ordinary branching — the half deciding what a person gets *told* when
  something breaks. Split the file's testable logic from its transport and test the logic.
- **A fake must never be more lenient than the real thing.** `FakeCalendar` matched substrings
  where Google ANDs its terms, so the bug it existed to catch was invisible under it. Write the
  fake's rules INDEPENDENTLY of the code under test — checking a transform with the transform
  only proves it agrees with itself. (M14's did this and caught a real bug before any live run.)
- **The tests run under node; the app runs under electron. Their ICU differs.** node formats
  `Wed 26 Aug`, electron formats `Wed, 26 Aug`. A rule anchored on the node shape silently did
  nothing in the app while every test passed. Never let a test ask the runtime to produce its own
  input — use literal strings covering every form the app might actually see.
- **Anything living in `main.ts` has no test that could fail**, because importing it boots
  electron. Extract handlers (`instructionHotkey.ts`, `dictate.ts`, `runInstruction.ts`) — a
  guard that was designed, approved and then never built shipped missing precisely because it
  lived where nothing could check for it.
- **An operation reporting success is not proof it did anything.** Notion saved nothing and said
  it worked; a synthesizer can exit 0 and produce an empty file. Verify by reading back.
- **Recon before fixtures.** Interrogate the real thing — DOM, API, binary — and transcribe what
  it does. `scripts/notion-recon.mjs` and `scripts/tts-recon.mjs` exist because a fixture written
  from an assumption passes every test and matches nothing.
- **A fake's FAILURE shape drifts out of sync with the real one, silently.** A test that
  exercises an error path can pass forever while validating the fake rather than the system.
  M16.7's chooser-failure test threw a bare `Error` because the fake did — but the real
  `ModelElementChooser` classifies a network failure into a `ChooserError` first, so the test was
  asserting on something the running app can never produce. Nothing failed; it was caught only by
  going and reading what the real implementation throws. Happy-path fakes get corrected the first
  time someone runs the app; failure-path fakes are rarely exercised for real, so they rot
  quietly. **Whenever a fake raises an error, check it raises the same TYPE the real
  implementation would** — and re-check at the step where the real thing first runs.
- **A fake that is synchronous where the real thing is async cannot test ordering — only
  call-sequence, a different and weaker property.** M16.9's snapshot-before-focus test used a
  fake `snapshotPointTarget()` that recorded its call and returned instantly. That proved the
  call happened before `showInput()`, which was true and worthless: the real implementation
  reads a window handle over an async PowerShell round trip, so what mattered was whether the
  *read* landed before focus moved, not whether the *call* did. `showInput()` ran synchronously
  in the same tick, the read always resolved after, and the shipped app answered every question
  about its own command bar — a bug the test was green through the whole time. Found only by a
  human at the keyboard (M16.11). **When the real implementation of something a test fakes is
  async, the fake must be too**, with its own artificial delay, or an ordering test against it
  proves nothing about ordering.
- **A log line proves what the app decided, not what the user saw.** M16.11's second live bug (a
  marker showing the *previous* answer, not the current one) was invisible to every check that
  read `[main]`-style outcome logs — the planner had computed the right answer every time; only
  the render was stale. Any code path ending in something drawn, played, or otherwise rendered
  needs a check that inspects the rendered thing itself (the live DOM, a screenshot, a person's
  eyes), not a log of the decision that produced it.
- **When a RULE changes, re-justify its existing tests — do not just re-run them.** A test can
  keep passing after a rule changes for a reason that has nothing to do with the new rule being
  correct. M16.5 narrowed the ambiguity gate from "any shared name refuses" to "refuse only when
  two entries are identical in every field the model saw". The four-`Filter dropdown` test stayed
  green throughout — but it asserted only *that four exist and one refuses*, never that they were
  identical on type and position, so it could not distinguish "the new rule fired" from "the old
  rule would have fired anyway". Its title still described the deleted rule. Ask what a test
  actually **distinguishes**, not whether it is green; a test that cannot fail under the wrong
  implementation is not testing that implementation. The fix is usually to assert the new rule's
  *precondition* alongside its outcome, and to add a case that the old rule would have failed.

- **A remote tool's NAME is not its capability (M19).** Linear's docs list no tools; the
  third-party directories that do said `create_issue`. The live server has `save_issue`, which
  creates when `id` is absent and *edits any issue* when it is present. An allowlist written
  from those directories would have shipped "edit anything" under the name "create", and every
  test would have passed against a fake built from the same wrong list. Two rules came out of it:
  **ask the real server what it offers before pinning anything** (`scripts/linear-recon.mjs`),
  and **define what a connector tool can do by a closed argument schema, never by which remote
  tool it calls** — then have the fake implement the dangerous half on purpose, so "it cannot
  reach it" is a test that could fail rather than an assumption.
- **A mutation that survives is a test that does not exist yet.** M19's adapter tests were
  green on the first run, which proves nothing. Breaking seven rules one at a time found that
  six were pinned and one — "code-fixed arguments beat the model's" — was not: Linear's schemas
  reject the key before the merge is reached, so no test with the real definition could tell
  which side won. It needed a definition written to *allow* the key. When a suite passes first
  time, break the code and check the suite notices. And do the breaking with the Edit tool — two "surviving" mutations in
  M19 were `sed`/heredoc edits that silently matched nothing, which is the same failure one
  level up: a check that reported nothing wrong because it never ran.
- **Recon the failure shapes, not just the happy path.** Linear reports every failure as a
  normal result with `isError: true` and throws nothing; a rejected key is the one thing that
  does throw, as a different type, at a different moment. A wrapper written from the happy-path
  capture alone would have reported a failed create as done.

- **A property that holds by SIDE EFFECT holds only on the path that produces the side effect
  (M19).** The confirm dialog was never covered by the always-on-top bar for fourteen
  milestones — not because anything arranged that, but because the dialog took focus, the bar
  blurred, and the blur handler hid it. A chain's step result re-shows the bar *unfocused*, an
  unfocused window never blurs, and step 3's dialog opened underneath it with both buttons
  hidden. Nothing was changed to break it; a new path simply did not pass through the accident.
  When something that must always be true (the gate is readable and clickable) turns out to be
  true only because of an unrelated handler, make it true ON PURPOSE at the one place it matters
  — and remember the test for it can only assert the decision. Which window is in front is done
  by the OS with real windows: measure it (`scripts/confirm-zorder-recon.cjs`) and have a person
  look.

- **Fixing a refusal can remove the only thing standing in front of a worse bug (M19).** A live
  run was refused for naming `functions.linear__create_issue`. The obvious fix — forgive the
  prefix — was correct, and shipping it alone would have been a regression: re-running the case
  showed the plan under the prefix skipped `readEmail` and filed the *clipboard* as the bug
  (0 of 3). The refusal was accidentally the gate. Before loosening any check, reproduce the
  whole failing case and look at what the now-accepted input goes on to DO.
- **An eval must see what the app sees, and one trial is an anecdote.** The first plan eval gave
  the model a Gmail window title the app never sends, and passed; the live-failing phrase then
  passed its first single trial having failed twice live. What moved the result was a variable
  nobody had recorded — what was on the clipboard. Build the eval's context from the app's own
  context code path, run each case several times, and when a live failure will not reproduce,
  ask what the live run had that the eval does not.

### M21 — seven more, each from a live finding

- **A confirm dialog must describe what will actually happen, and show the exact text that will
  be sent (M21).** `sendMessage`'s dialog previewed the model's raw `notes` — or showed no body
  at all — and the formatter ran *after* Send was pressed. Slack received the formatter's own
  "Please paste the rough notes you want formatted for the #bugs channel.", twice. The same
  dialog named the channel that was asked for while a webhook posted somewhere else. Both were
  approvals of a description rather than of the act. **Settle the act before the dialog
  (`Tool.prepare`), show all of it, and have the handler do exactly that and nothing more** —
  no model call, no reformatting, no second lookup between an approval and the thing approved.
  If something cannot be shown truthfully (where a webhook posts), say what is known and no more.
- **A live failure can have a different cause than the one suspected — find the root cause
  before editing (M21).** "I pressed the hotkey during a question and the question vanished"
  pointed straight at the hotkey guard, and the guard was fine: what was on screen was the
  model's own prose, produced because the previous run's refusal had been fed to the next
  planning call. An hour of "fixing" the guard would have changed working code and left the bug.
  What found it was refusing to edit until the failure was reproduced: read the code path, read
  the action log (a `no_tool` row where a chain was expected), then reproduce on a real window.
  **When a report names a cause, treat the cause as a hypothesis and the symptom as the fact.**
- **Fakes and unit tests do not see real-window behaviour — keep `scripts/ask-recon` and run it
  (M21).** The hotkey guard had a unit test over the real shell with a fake window, and it was
  green. Whether a real `BrowserWindow`, the real renderer and a key press arriving through the
  OS behave the same is exactly what that test cannot say; `hotkey-during-question` could, and
  cleared the guard. `dismissed-then-again` then reproduced the real bug, and `result-links`
  showed a real click reaching main and `window.open` going nowhere. Same for the dev server:
  only `scripts/vite-fs-probe.mjs` could say whether a renderer import from `src/core` would be
  served. **For anything that ends in a window, a key press or a browser, a script against the
  real thing is part of the test, not an extra.** They send keystrokes and flash windows; each
  header says so. One of them also picked up the real clipboard on its first run and the bug
  vanished — hold fixed whatever a recon is not measuring.
- **`.env` treats an unquoted `#` as a comment (M21).** `SLACK_WEBHOOK_CHANNEL=#social` parses
  to the empty string. Nothing failed; the setting silently did nothing — and it was written
  that way on this repo's own advice. Any value that can start with `#` (a channel, a colour, a
  fragment) must be documented **with quotes**, and a variable that is present but blank
  deserves a startup warning, because "unset" and "set to nothing by accident" look identical
  from inside the app. Check a config example with the real parser before publishing it.
- **A failure message must say which phase failed — "it may have gone through" is only true
  after a send (M21).** A first GitHub connection timed out while *connecting*, before any
  dialog, and the user was told the create "may or may not have gone through". A connect timeout
  and a call timeout are the identical error object, so the wording cannot be derived from the
  error: **the code that catches it must say where it was caught** (`classifyMcpFailure`'s
  required `phase`). The general form: a warning about a side effect belongs only on the path
  where the side effect could have happened. Everywhere before that, say "nothing was sent".
- **A model's prose reply can look exactly like an app prompt — never rely on looks (M21).** The
  model's "What is 'the bugs channel'? Tell me…" was displayed as an ordinary result and read,
  to a person, as a question waiting for an answer. Nothing was waiting: no state, no guard, no
  place for the answer to go. A real question is a *state the app is in* (`isAskPending()`), set
  before it is drawn and read by both hotkeys. **If the app needs something from the user, it
  must ask through a mechanism it can hold itself to — and anything a model writes should be
  assumed capable of imitating one.** The same reasoning is why a confirm button's label is a
  fixed string in a tool's code and never text a model, an email or a server wrote.
- **Break a rule on purpose to prove a test can fail — especially a test that passed the first
  time it ran (M21).** Several M21 suites were written before the code and still went green on
  their first run, because the code was written before they were *run*. "Tests first" that was
  never seen red is not evidence. Each time, the rule was broken with the Edit tool and the
  suite re-run: a handler that re-formats (18 tests noticed), a classifier that treats a connect
  timeout as a call (8), a hostname matched loosely (10), a label taken from an argument (5). It
  also found what first-run green hides: the formatter eval showed a `NO_NOTES` instruction
  refusing a genuine one-line note, 0 of 2 — a fault no fixture could have. **If a test has
  never failed, make it fail once before trusting it, and record which mutation it caught.**

### M23

- **Removing a refusal can expose a worse outcome — a retry included (M23).** The model packed
  three actions into one plan step named `multi_tool_use.parallel`, and the app refused it as
  an unknown tool. The fix — treat it as a multi-call answer and ask once more — was right, and
  it removed the only thing standing between the user and a quieter failure: a retried plan
  that fits the 3-step cap by *dropping* an action would run, narrated and confirmed, with
  nothing saying an action had gone. The refusal had been the guard. So the retry shipped with
  a visible line ("I planned N steps. If you asked for more, say the rest after.") on any plan
  that ran only after it — and live, the real model never produced such a plan (2 of 3 trials:
  the wrapper again). As M19's lesson says: before turning a refusal into a second chance, ask
  what the second answer can go on to do, and make the bad case visible if it cannot be stopped.

### M24

- **A bound written for one wait silently governs every other wait that reuses its helper
  (M24).** `RENDERER_REPLY_TIMEOUT_MS` (15 s) was written in M7 so a crashed renderer could not
  leave the recorder stuck — a bound on a *reply*. M14 reused the same helper to wait for a clip
  to finish *playing*, and from then on every utterance over 15 s was treated as finished at
  15 s: the chime played over it, and the next utterance cut it off. Nothing about the helper
  said what kind of wait its bound was for, so the reuse looked free. **When a timeout is reused,
  ask what it was sized for; a wait that lasts as long as the thing it waits on needs a bound
  computed from that thing.** And when the fix makes something run longer, re-check every rule
  that measured time against the old length — M24's own stale rule then dropped a "Sent." for
  waiting behind a clip that was finally allowed to finish.

### M25

- **A test cannot see a difference its runtime never produces — inject the source of it
  (M25).** `tellTime` builds "It's 2:51 PM." from Intl parts so no ICU separator reaches the
  speech engine; the mutation that took Intl's whole string instead *survived*, because this
  machine's node (ICU 78) puts a plain space before "PM" where others put U+202F. M14's lesson
  (literal expectations, never the runtime's own output) was followed and was not enough: the
  code under test asked the runtime, and the runtime gave the harmless answer. The fix was a
  parameter for where the parts come from, and a test that hands in the hostile ICU. **When the
  risk lives in what the runtime returns, make that a seam a test can feed.**
- **A change in who reaches a path changes what the path is for (M25).** M23 made a finished
  background job leave the pill after 8 s, reasoning that nothing was asked of the user — true
  when the only way into the background was pressing the hotkey for something else, which left
  sends and creates behind. M25's outside click and Escape send *thinking* jobs there, often a
  summary whose result is the whole point, and the live run watched that result vanish. Nothing
  in the 8 s rule changed; who arrives at it did. **When a change opens a mode to a new trigger,
  re-read the rules downstream of that mode for what they assumed about how it was reached.**

### M27

- **A rule that lives inside a script string (the pointer helper's C#) can't be tested from
  node (M27).** The discard-first-poll rule survived its mutation until the decision moved into
  a TypeScript function a test could reach (`judgeSample`); the host now only samples.

### M28

- **A prompt rule that fixes one plan-choice case competes with every rule around it — measure
  the controls, not just the failure (M28).** "Use selected text as given, however long it is"
  took the long-clipboard summarize steps from 5 of 9 to 0 of 9, and broke explicit "summarize"
  and the open-email verb rule (3 of 3 down to 1 of 3); made conditional on the verb rule, it
  fixed one of the two. Both were reverted. Only the controls in the same eval set showed it.
  And **record the fixture dimension that decides whether a failure reproduces**: a one-line
  clipboard never showed this bug (0 of 6), a long one did (4 of 6), and M27's live clipboard
  was not recorded.
- **A plan preview shows what the model SAYS each step does, not which tool it is — check the
  action log for the tool (M28).** Live, a step previewed as "Capture the selected text unchanged"
  was `rewrite`: it reworded the text and copied the rewrite over the user's clipboard, unnarrated
  because the tool is `reversible`, and every later try then used the rewrite as "the clipboard".
  The preview line is the step's model-written `describe`, and the tool's name appears only when
  that is empty. When a live report quotes a step's wording, read the tool name from the action
  log before reasoning about what ran.

### M35

- **"Expected an X, got X" means two copies of one module — on Windows, check the drive-letter
  case (M35).** A full run failed 32 GitHub-connector tests and two `sendMessage` groups, then
  passed on the next run with no change. The failure text read `expected a ConnectorError, got
  ConnectorError`: a timeout was the obvious suspect and was wrong. A probe in `errors.ts` showed it
  evaluated twice in one worker, as `file:///C:/…` and `file:///c:/…` — VS Code's terminal starts in
  `c:\…`, Node's real path says `C:\…`. About 1 run in 35 from the lowercase shell, 0 in 80 from
  an uppercase one. **Run tests with `npm test` or `node scripts/vitest.mjs run <file>`**, which
  start vitest in the real spelling; `vitest.config.ts` refuses a mis-spelled working directory with
  the reason. Two fixes that looked right made it worse and were caught only because the full suite
  was run after each: setting `root` alone broke the jsdom files (vitest itself loaded twice), and
  changing directory inside the config broke every file. A flaky `instanceof` is a module-identity
  question before it is a timing one — and a one-off that "didn't reproduce" four times was 1 in 35.

### M36

- **An explanation written before the thing it explains has been read is a guess (M36).** The
  planner wrote `pointAt`'s `say` from a screenshot, before UI Automation read the window, and in
  Windows 11 Notepad it said "Click the Format menu": there is no Format menu. The call that had
  read the real controls (the chooser) was not asked to explain, and it was given only the
  planner's paraphrase, not the user's words. Same shape as M21's dialog: **have the words written
  by the step that has seen what they describe**, and give that step the user's own words, not
  another model's restatement of them.
- **An eval passes on whatever differs from the app — check the fixture, the list, the model and
  the wrapper (M36).** The first chooser eval passed for four reasons the app does not share:
  - its control list held a "Settings" entry Notepad does not expose;
  - it ran on the provider default (gpt-5) where the app runs gpt-5-mini;
  - the call-counting wrapper silently dropped the image and the earlier turns;
  - the prompt's example sentence was copied verbatim into the answer.
  Live, the app then pointed at "View". **Take the fixture and the control list from the real
  thing (recon), build the client with the app's own resolved settings (the gate now does this
  for every eval: `asTheAppResolves`), and check the wrapper forwards every argument.** An eval that cannot see the live failure is measuring something
  else.
- **A rule written before a new input existed decides cases it never imagined (M36).** M19's
  "this means the clipboard" was right when the clipboard was the only "this" there was. With a
  screenshot attached, "what does this chart say?" rewrote the clipboard. When a milestone adds a
  new source of context, re-read the rules that decide what "this", "it" or "here" mean.
- **When a reply can be shown as the answer, an eval must record what it SAID, not just that no
  tool was called (M36).** jobStatus's "(no tool)" looked like the model ignoring a rule. Once
  the reply text was recorded it read "Nothing explicitly asks for your OK…" about the
  clipboard's standup notes. The cause was the context, not the rule, and the next prompt edit
  (aimed at the rule) made it worse and broke a control.
- **If something must not appear in an answer, do not send it to the model. A prompt cannot
  promise it (M36).** With the screen setting off, the request said so, and the answer said "I
  can't see your screen", then read out the clipboard anyway. In the eval the model still did
  that 6 times in 9. Only withholding the clipboard from screen questions, in code, made it 6
  of 6 clean. The model cannot quote what it never had. This is "the LLM proposes, the planner
  disposes" applied to what goes IN, not only to what comes out.
- **A test's setup can end the state the bug lives in (M36).** M35's gear test typed into the
  bar first, and typing stops a capture, so the test never clicked the gear on a *recording*
  bar. Live, that recording bar sat on top of Settings with the microphone open. When a fix
  depends on a state (recording, focused, waiting), set the state up directly. Then assert it
  still holds at the moment of the action under test.

### M37

- **Swapping the model re-opens every case the old model got right by default (M37b).** The plain
  question with a screenshot attached was in no eval, because gpt-5-mini always answered the
  question. The Realtime model answered the screenshot 12 times in 12 (the clipboard, live).
  When the model changes, include in the eval a plain request carrying EVERY kind of context the
  app attaches. The new model may answer that context instead.
- **State a test keeps on one instance may be per-job in the app (M37b).** The M36 "clipboard
  unchanged" label was remembered on the planner, and its test reused one planner. The app has
  built a planner per job since M23, so the label was never sent. Before trusting a test of
  remembered state, check how many instances the app really makes and how long each lives.
- **A line written for one case is read by every case (M37b).** "When the instruction is a
  question, answer it in one to three sentences" fixed H1, and turned "where do I change the
  font?" into words (0 of 3, from 3 of 3): "where" is a question too. Only the control cases in
  the same run showed it. It is M28's lesson again, on a new model.

### Taskbar pointing

- **A page's frame is not the screen's frame — check a fix for what appears on screen ON the
  screen (finding 1.1).** The marker showed the previous answer for 30-90 ms after each show: a
  hidden window keeps its last picture, and Chromium paints nothing while hidden. The obvious fix
  (show at opacity 0, wait two animation frames, then reveal) still flashed 7 times in 8, because
  the frames ran at about 30 ms and the new picture reached the screen at about 200. Only a recon
  reading pixels from the composed desktop (`scripts/overlay-flash-recon.cjs`) could tell. Prefer
  the fix that holds by construction (a new window has no old picture) over one that holds by
  timing, on a PC that has been loaded enough to take 9 s over one line of speech.
- **Showing the answer can move the thing it points at — a check made before the act cannot see
  a change the act causes (finding R.1).** The taskbar was read twice and matched both times, and
  the box still landed on the battery: the marker window, exactly the display's size, made Windows
  turn on Do Not Disturb, and its bell shifted every tray icon after the reads. It was in the 1.1
  photo too, ticked as a pass, because the label said "Volume" and the box was one icon off. When
  a person reports a pass from a photo, zoom the photo and check the box sits on the thing named;
  and when what is drawn could change what it is drawn over, measure the target with the drawing
  up (`scripts/overlay-tray-recon.cjs`).
- **When a recon finds a way in, build the fix the way the recon did it (finding 3.2, R.3).** The
  watcher read 29 taskbar controls while the taskbar read empty, by walking every window nested
  in it. The fix asked for one child by class instead (`FindWindowEx`), which looked like the same
  thing and read 0 on her desktop, and the first live re-watch failed. A fallback built by a
  different method from the one measured is a new, untested guess. Copy the recon's method, check
  it through the app's real host script, and have the log say which way the fallback went
  (`through its content window`, `its nested windows: none / empty / failed`), so a failed
  re-watch names its own cause.
- **A re-watch that never reaches the fixed path is not a pass (R.3).** R.3's first try put the
  marker on Brave, but the taskbar read normally that time, so the fallback never ran. Only the
  log line showed this. A re-watch box must name the log line that proves the fix's path ran, and
  stays open until a run shows it.

### M38

- **A rule restated by a second feature drifts from the first — call the owner's rule (finding
  F1).** Clear history's dialog promised to keep "jobs still in the status pill", and its query
  kept "background and not dismissed", which read the same and was wider: 24 jobs the pill had
  long stopped showing survived the clear on her machine, and no test noticed: none had a job the
  two rules disagreed on. Now the clear asks the pill's own `isShown`. When one
  feature acts on what another shows, use that feature's function, never a query that describes
  it.
- **A fix applied on an event can miss the state the event finds the thing in (finding F6).** The
  island is re-placed on `display-metrics-changed`, which works for a window on screen; a hidden
  one has its position converted to the new scale afterwards, and the re-placement is lost, so the
  next hotkey opened it off-centre. Measured with `scripts/scale-recon.cjs`, not guessed. Make the
  property hold at the moment it is needed (the bar is placed before every show), not at the
  moment something changed.
- **A recon whose timing decides what it measures must fix that timing and say when a run is
  invalid (R.4).** R.4's first run changed the scale during the one second the "hidden" windows
  were shown, so it measured the visible case and could not tell the fix from the bug. The script
  now keeps them hidden until the change and prints which windows were on screen at it, with a
  NOTE when the run must be repeated. A recon that can silently test the wrong case is R.3's
  lesson one level down.

### M41

- **A recon that samples points can miss what a person sees (F1).** M39a measured a centred window
  changing width as clean, 0 of 12, by reading five pixels. It was jumping for one frame about every
  other time, up to 180 px, and only Sejal's phone video showed it. Capture the whole strip of screen
  for every frame and look at the frames, and repeat the recon in the state the app is really in
  (hidden for seconds, then shown): the opening flash came 6 times in 9 after 8 s hidden and once in
  9 after 0.7 s.
- **A recon built for one fault cannot clear a fix of others (F1).** The first fix measured 0 of 24
  off centre and shipped with a new fault: the notch came in below the top edge, because its window
  was now tall and Windows scales a window as it opens. The frames showed it; the script only read
  sideways. After a fix, look at the before and after frames side by side for ANYTHING that
  differs, then add what you find to the script's own numbers.

### The model OpenAI shut down (2026-12-14)

- **A provider can retire the model you run on; look up the date, and ask the model itself.** gpt-5-mini
  was shut down on 2026-12-11 and the app failed with a message about Realtime. `GET /v1/models/gpt-5-mini`
  still said 200; a chat request said 404. When a model is adopted, note its shutdown date if there is one.
- **Read the new model's page before changing its name.** gpt-6.1-terra refuses tools on the API the
  app used, so the one-line swap would have broken every plan while each test, whose fake took any
  model name, stayed green. A request that is valid in form but over the model's limit is refused
  after the model's own rules are checked; it costs nothing on Chat Completions. On the Responses API the
  same request RAN (2 calls, a fraction of a cent): test that it refuses before relying on it.
- **A value the app itself offered must keep the app starting.** A closed list that stops the app on an
  unknown value also stops it on last month's good value. Retire a value (`RETIRED_VALUES`), don't
  just delete it.

### M42

- **A recon script rots like any fake: when a window's look or behaviour changes, update the script
  that checks it (M42a).** Three of them failed on Electron 45 and looked like upgrade regressions;
  all three were checking things the app had dropped milestones earlier (M35, M39f, M39i). Before
  blaming an upgrade, run the same script on the old version. And check the control first: a saved-key
  test "failed" on 45 only because the script quit before Windows' key file was written, so 33 could
  not read its own key either.
- **Install it the way a stranger would before calling an upgrade done (M42a).** The trial copy was
  installed with `--ignore-scripts`, every test passed, and the first plain `npm install` failed. A
  shortcut taken to get a trial going is a difference from the real thing: end on a fresh clone with
  the documented commands.
- **Same numbers is not same picture (M42a).** Fifteen window scripts gave identical results on both
  versions; only comparing screenshots showed that 45 makes no window shorter than 38 DIP.
- **"Electron tells us when a page crashes" was true in every recon and false in the app (M42b).** Node's
  spawn hands every inheritable handle to the program it starts. One started in the same moment as a page
  gets that page's pipe, and Chromium hears nothing of the page's death until that program ends. The recon
  crashed pages in an app that started nothing else; the real one starts the key watcher with its window,
  and missed the crash 2 times in 2. Crash the BUILT app, with everything it starts running. And when a
  recovery waits for an event, also check the thing itself (is the process there?).
- **A check that can be skipped must say it was skipped (M42b).** `recover-recon` printed ALL PASSED
  without its content-protection check: the jobs notch had no text, so the branch holding the check never
  ran. Read the list of passes for what is missing, not only for failures.

- **A program started from the Claude app has its own private AppData, and what an installer starts doesn't
  (M42f).** The updated app came back with the setup open again and its history gone, which is exactly what an
  update that loses a person's data looks like. There were two data folders. Run an install or update recon
  from an ordinary terminal, and have it check that something saved before is still there after.
- **What an installer leaves is not in its config: uninstall it and look (M42g).** electron-builder copies every
  installer into `%LOCALAPPDATA%\voice-agent-updater` for smaller updates, and its uninstaller never removes it:
  126 MB left on every PC, in no file of this repo. Only C3's real install and uninstall, run from an ordinary
  terminal, found it. The fix had to skip an update's uninstall, and `update-recon` now checks both ways.

### M44

- **A filter written for one feature decides what the next feature can do (F2).** Pointing's dedup rule hides a
  nested control whose name matches a larger one: right for a box, which covers both, and wrong for acting. Settings'
  Night light switch sits inside a same-named row that can do nothing, and the task reused pointing's list whole, so
  "turn off night light" could only point at the row: two live failures and a recon of the page. M24's lesson again,
  for a filter instead of a bound: when a feature reuses another's list, ask what each filter in it was for, and give
  the new feature its own rule where the purpose differs (`hidesForTask`).
- **"Which window was she in" has as many answers as the app has windows that stack (F11).** The hotkey's snapshot
  skips the app's own windows (right for pointing), so a task ran in the app behind the Voice Agent window. The first
  fix read the window truly in front, and the re-watch still went behind about half the time: pressed while the
  island showed the last reply, the island was in front and the Voice Agent window under it. List every window passed
  over, and re-watch in each state the app can be in at the press (the island up and hidden).
- **A refusal the handler would make belongs before the confirm (F10).** On the desktop, "delete this file" asked
  "Press Delete…?", she approved, and only then did the handler refuse, because the desktop is never acted on.
  Nothing was pressed, but she approved an act that could not happen: M21's lesson, met this time by a check placed
  after the gate rather than by a reformat. Judge every refusal an act can meet in what runs before the dialog (its
  narration and confirm summary), and again in the handler.

### M45

- **What a page is asked must be the last thing before the act (M45c).** The field was checked, then her window was asked
  about, then the text was sent: a page that moved the keyboard in between got the text in its other field. Order the
  checks so that the one the page can change comes last, and write the test so that the page changes during the wait.
- **A form can hide its own properties (M45c).** A field named `parentNode` makes `form.parentNode` that field, in an
  isolated world too. Read an ancestor through the prototype's getter. jsdom does not do this, so a test with the real
  markup passes with the rule broken: the test has to hide them itself.

- **Stopping a mutation run can leave the rule broken (M45d).** The runner was stopped mid-step, so its restore never ran
  and `src` kept a loosened rule. Break rules in a copy of the repo, or compare `src` with the baseline after any stop.
- **What a model may be talked into includes where to go (M45d).** Opening a site looked harmless, so the plan left it
  unconfirmed; an address can carry what a page showed to anyone. Ask of each new tool what it could send, not only what
  it changes.

- **A box is a claim about now (M45 R1).** A walkthrough drew it where a menu item had been read, the menu scrolled by itself, and
  the item under it became Exit. Do it checked the control again before each act; Show me did not, because she is the one who
  clicks. What is shown for a person to act on needs the same check as an act, for as long as it is shown.
- **"Worked right" and the log can both be true (M45 R1).** She got to Settings, so the box was reported as a pass; the log had a
  browser that went away and a click outside the box. Read the log for the passes too.

- **A layer that names each argument drops the next one added (M45 R2).** `act: (window, control, request) => hands.act(window,
  control, request)` compiled for good when `sent` became the fourth, and the box's fix never ran in the app. The tests called the
  layer below and passed, and so did her re-watch. Pass them whole (`(...asked) => hands.act(...asked)`), and test a new argument
  from the outermost layer the app calls.
- **Two halves of the suite at once is not the suite (M45).** Run together to save 20 s, they failed 3 tests in 8 runs: one that
  starts a program within 5 s, one that races a 20 ms timer. One `npm test` passed. Run it as one.

- **A check that fails once after passing is a finding, not noise (M45e).** The extension's real-browser check passed, then
  failed one line. Run 40 times with every step traced, that line was a race that broke opening any site about 1 time in 20:
  the browser hands over a new tab before its page is there. The fake handed it over ready. Loop the failing step and trace
  it before running the check again.

## Scope added mid-milestone

If something is added to a milestone's plan AFTER its build order is written, **fold it into the
build order**. M14's confirm-gate guard was designed, explicitly approved, and never built — the
build order was what got executed from, and the addendum had no route into the work. It shipped
missing and a live test found it.

## When you finish a milestone
- Run the test suite against MockShell.
- Update `spec.md` if any decision changed.
- Summarize what changed and what the next milestone needs.

The full close-out procedure is the `/milestone-closeout` skill
(`.claude/skills/milestone-closeout/`): the mutation pass, the live checklist
(`docs/M<N>-live-checklist.md`, written before the live pass), the stop for a person's live
results, and the doc updates — including re-checking this file's scope and status lines and
the status index in `docs/context/README.md`.
