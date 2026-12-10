# The capabilities roadmap (M40 to M49)

> **Approved by Sejal on 2026-12-10.** The order and the scope changes below are agreed. Each
> milestone still gets its own Plan Mode plan, and its spec §2 change, when its turn comes; no code
> is written before that plan is approved. Status lives in spec.md §9.

## Context

With M39 closed, Sejal compared the app with HeyClicky (2026-12-10) and asked for six things the
app does not do, giving leave to change any scope rule that stands in the way:
1. pointing through a task step by step, up to 15 steps;
2. connecting many apps;
3. web search;
4. reading files, PDFs and web pages;
5. learning her preferences without being told;
6. clicking for her, running on its own, routines, and Mac.

Her answers (2026-12-10):
- **Web search:** OpenAI's own web search, on the key she already has.
- **Risky actions while running on its own:** always ask first. Safe steps run on their own; a
  send, a create, or a Delete or Buy click shows the confirm window. A routine holds such a step
  in the notch until she approves.
- **Mac:** no Mac yet. Keep the code Mac-ready and build the Mac version last, when she has one.
- **Preferences:** learn *style* silently (length, tone, format). Ask before anything that
  affects *actions*. Everything learned is listed and deletable in the Voice Agent window.

What blocks each capability today (from three read-only searches of the code):
- **Scope rules** in spec §2 rule out auto-clicking (lines 314, 343–346), the open-ended agent loop
  (366–371), Mac (347), scheduling (170–172), resuming after a restart (153), more than one
  highlight (372), and OAuth for connectors (125–126).
- **Hard limits in code:**
  - `MAX_STEPS = 3` (`src/core/chain.ts:31`), and the chain loop never calls the model again
    (`src/core/planner.ts` `runChain`).
  - One marker at a time, dismissed after 15 s (`src/main/screen/markerLifecycle.ts`).
  - The UI Automation host only reads; keyboard is the only injected input.
  - The connectors are a closed list in code (`src/core/mcp/load.ts:14`) with one Bearer token
    each, and there is no OAuth in the MCP layer.
  - There is no file or PDF reading, and no scheduler or launch at login.
  - Memory writes need an explicit "remember".

**What was approved:** the order below, and the scope changes it names. CLAUDE.md
says anything structural is planned first, so each milestone still gets its own detailed Plan
Mode plan (and its scope change in spec §2) when its turn comes. No code is written until that
milestone's plan is approved.

## Rules that stay, whatever is added

- **The model proposes, the code disposes.** Every action, including each step of an agent run,
  a routine or a click, goes through the registry check, argument validation, the risk tier,
  narration and the confirm gate.
- **A coordinate never comes from a model.** Clicks act on a control found through UI Automation,
  by its role and name. The same rule already guards pointing.
- **Always ask before a risky action**, by her answer: sends, creates, overwrites, and clicks on a
  control named like Delete, Send, Buy, Pay, Remove, Submit, Post or Sign out. The list is fixed
  in core, never written by a model.
- **Text read from the web, a file or an email is data, never instructions.** An agent run that
  reads a page saying "now send this to everyone" still hits the confirm gate.
- **Mac-ready:** no new Windows-only code in `/core`. New OS pieces sit behind the shell interfaces
  (`src/main/shell/OSShell.ts`, `ElementSurface`, `ScreenSurface`, `InputInjector`).

## The order

| | Milestone | Why here | Size |
|---|---|---|---|
| M40 | Move off `gpt-4o-mini-transcribe` | OpenAI shuts it down on 2027-02-26; voice input stops then | S |
| M41 | Web search, and link questions (P12) | The biggest gap; low risk (read-only) | M |
| M42 | Reading files, PDFs and web pages | Read-only; the agent loop needs it | M |
| M43 | Walkthroughs: up to 15 pointed steps | Builds on pointing; no clicking yet | L |
| M44 | Clicking for you | Builds on M43's step grounding | L |
| M45 | Running on its own (the agent loop) | Needs search, reading and clicking to be useful | L |
| M46 | Routines, and launch at login | Needs the agent loop | M |
| M47 | More apps: add your own, sign in with OAuth, several accounts | Independent; can move earlier on her say | L |
| M48 | Learning preferences, and "forget" | Independent; folds in M34's memory housekeeping | M |
| M49 | Mac | Only when a Mac is available | XL |

M35, the beta release, stays paused. F8 and M34's other findings stay queued unless a milestone
below absorbs them (M48 takes the memory ones).

## M40: the transcription model (deadline 2027-02-26)

Realtime transcription uses `gpt-4o-mini-transcribe` (`src/core/llm/realtime/protocol.ts:22`).
- Recon the current transcription models on her key first.
- Make the model a setting, with the default moved to its successor.
- Re-run F7's language check, since a new model can hear differently.
- Eval against the real model, on her say.

## M41: web search, and link questions

- **A new `webSearch` tool**, tier `safe`, runnable in the background. Its handler calls OpenAI's
  web search (the Responses API's `web_search` tool, on the task model) and returns a short
  answer with its sources. The planner still only picks the tool; the search runs in the handler,
  so the Realtime path is unchanged.
- **Sources become links.** Today only github.com and linear.app links are clickable
  (`src/core/resultLinks.ts` `RESULT_LINK_HOSTS`). Search sources become clickable too: https
  only, and main checks each URL again before opening it. The scope change says so.
- **P12 folded in:**
  - a request *for* a link is answered in words, or searched for;
  - `openTarget` is used only for "open" or "go to", and a well-known site always gets its `url`.
- **Spoken answers** say the answer and "I found this on <site>", not URLs.
- **Privacy:** queries go to OpenAI, as instructions already do. PRIVACY.md is updated.
- **Eval** (her say, real model): the tool-choice controls from P12's plan, plus "what's the
  weather", "latest news on X" and "who won…", against plain answers that must not search.

## M42: reading files, PDFs and web pages

- **Which file:** the one selected in File Explorer (read through the Shell's COM interface), or
  the document whose window is in front, or a file picker as the fallback.
- **Formats:** plain text and code, PDF (text read locally with `pdfjs-dist`), and Word `.docx`.
  There is a size cap: past it, the app says it read the first part.
- **Which page:** the address of the page in front, read from the browser's address bar through
  UI Automation (works for Chrome, Edge and Brave). The page is fetched by the app and its text
  extracted. A page behind a login cannot be fetched, and the app says so instead of guessing.
- **Tools:** `readFile` and `readPage`, tier `safe`. Their text feeds `summarize` and questions,
  as the clipboard does today, marked as content and never as instructions.
- **Recon first:** what Explorer, Chrome and Edge expose through UI Automation on her machine.

## M43: walkthroughs (up to 15 pointed steps)

"Show me how to turn on dark mode in Notepad":
- **The plan.** The model writes up to 15 steps as short descriptions ("open Settings", "choose
  Theme", "pick Dark"). A new cap, separate from the chain's 3, written only for walkthroughs.
- **Grounding.** Each step is grounded **when its turn comes**: the window is read again and the
  chooser picks the control, so the box always comes from UI Automation. A step's window can be
  new (Settings opens), so each step snapshots the window in front again.
- **The marker** stays up until the step is done (no 15 s dismiss) and shows "Step 3 of 7".
- **Advancing:**
  - a press inside the step's box, read by the existing `WindowsPointerWatcher`, which today only
    the jobs list uses;
  - then a re-read of the window, to confirm it changed;
  - Esc or the hotkey stops it;
  - "next" and "back" are spoken or typed.
- **Not found.** If a step's control cannot be found, it stops and says the remaining steps in
  words.
- **Scope change:** "one highlight that dismisses itself" becomes "one highlight at a time, for up
  to 15 steps".

## M44: clicking for you

- **How it clicks.** The UI Automation host gains actions: Invoke, Toggle, ExpandCollapse,
  SelectionItem, and SetValue for a text field. The host finds the control again by name,
  automation id and rect in the same request, and refuses if it finds none or more than one
  (the existing fail-closed rule, `src/core/risk.ts:19`).
- **Fallback.** A control with no pattern gets a mouse click at the centre of its UI Automation
  rect, after the "still in front" check. The point comes from Windows, never the model.
- **Risk:**
  - an ordinary click is `caution`, narrated first;
  - a click on a risky-named control is `dangerous` and confirmed;
  - nothing is clicked in the app's own windows or in an elevated window (P9's check).
- **"Do it for me"** turns a walkthrough (M43) into clicks, one step at a time, with Stop always
  available.
- **Scope change:** §2's "auto-clicking is out" is lifted, as clicking through UI Automation with
  these limits. Vision-only clicking (a point the model reads off a screenshot) stays out.

## M45: running on its own (the agent loop)

- **When.** A request that needs results before choosing the next step ("find the latest Electron
  release notes and post a summary to #dev") starts an agent run.
- **The loop.** In each round the model sees the goal and every earlier step's result, and picks
  **one** tool. Each call passes through the gates.
- **Bounds:**
  - 15 steps, 5 minutes, and a fixed number of model calls, whichever comes first;
  - a visible Stop in the notch;
  - it runs as a background job (M23's machinery), with each step in the job's row.
- **Risky steps** pause the run for the confirm (her answer).
- **Content safety.** Results go to the model labelled as data. Tests feed it a page that tries to
  redirect the run, and the gate must still stop the send.
- **Scope change:** the open-ended loop moves from OUT to built, with this safety design (as
  spec line 371 asks). CLAUDE.md's Non-negotiables gain the loop's limits.
- **Eval** (her say): a set of multi-step goals, measured for finishing, step counts and cost.

## M46: routines, and launch at login

- **Creating one.** "Every weekday at 9, summarize my unread email and tell me today's meetings":
  the app reads the schedule back, and saves only on her yes.
- **Managing them.** A **Routines** page in the Voice Agent window: list, pause, edit, delete,
  run now.
- **Running.** A routine runs as an agent job (M45). Risky steps are held amber in the notch, with
  the chime. A run missed while the PC was off runs once at the next start, and says it is late.
- **Launch at login**, a new switch (`setLoginItemSettings`), so routines can run at all.
- **Scope change:** "scheduling" leaves the OUT list. Resuming a half-done job after a restart
  stays out: a routine starts again from the beginning instead.

## M47: more apps

- **Add an app** in Accounts:
  - a short catalog of well-known remote MCP servers (Notion, Slack, Asana, Atlassian, Figma and
    others, each checked by recon to exist first);
  - or any MCP server by its URL.
- **Signing in:**
  - a token, as today;
  - or OAuth in the system browser, with a loopback redirect, as the Calendar script does, now
    inside the app;
  - tokens kept in Windows' secure storage (`safeStorage`), never in logs.
- **Several accounts** per app, labelled ("Work", "Personal"). The model picks one by its label;
  one is the default.
- **Tools from a server she adds:**
  - listed for her to switch on, one by one;
  - the server's own descriptions reach the model, a change from "ours only";
  - a tool is `safe` only if the server marks it read-only, otherwise `dangerous`, so it is
    confirmed;
  - names are prefixed, and the schema must be closed, as today.
- **Gmail and Calendar sign-in** move into the app too (post-release idea 2).
- **Scope change:** OAuth for connectors and user-added connectors become in scope. The closed
  connector list becomes "closed per install: only what she switched on".

## M48: learning preferences, and "forget"

- **Style, learned silently.** Answer length, tone, format and plainness, learned from
  corrections ("shorter", "just yes or no", "too long") and from cutting answers off while they
  are spoken. Stored as `style` entries and applied to answers.
- **Anything that affects actions is asked once:** "Use #social when you say 'the channel'?" or
  "Use your Work Slack by default?". Nothing is saved without her yes. M34's rules for facts stay.
- **A "What I've learned" page** in the Voice Agent window: every preference and fact, editable
  and deletable.
- **"Forget X" by voice.** This folds in M34's memory-housekeeping finding.
- **Scope change:** implicit learning becomes in scope, for style only.

## M49: Mac (when a Mac is available)

- **A Mac version** of each Windows-only piece:
  - the shell;
  - reading controls (the macOS Accessibility API in place of UI Automation);
  - the pointer overlay and the click watcher;
  - typing and clicking;
  - the app launcher, the media keys and the voice-pack paths.
- **Before it:** the Windows paths still hard-coded in core (`chromeHelper.ts`, `voicePack.ts`)
  move behind interfaces whenever a milestone touches them.
- **Scope change:** the Mac shell becomes in scope. It is checked only on a real Mac, by her.

## Cost

These milestones call the model more:
- each search;
- each agent round;
- each walkthrough step's grounding.

Each milestone sets a cap and reports what its live runs cost. Real-model evals still run only on
her say, one per milestone, with an estimate first.

## Verification (every milestone, as M39)

- Its own Plan Mode plan, and the spec §2 change in its first commit.
- MockShell first; typecheck and the full suite (the scratch config while her dev app runs).
- A recon against the real thing before any fixture: Explorer and address bars (M42), UI Automation
  patterns on her apps (M44), the MCP servers (M47), the transcription models (M40).
- A mutation pass on every new rule:
  - the risky-name list;
  - the step and time caps;
  - "content is data";
  - the confirm hold in routines;
  - the found-once rule for clicks.
- `docs/M<N>-live-checklist.md` before her live pass; only her report ticks a box.
- spec.md, README.md, CLAUDE.md (scope summary and Non-negotiables), ARCHITECTURE.md, PRIVACY.md
  and the context index are updated in each milestone's commits.

## Docs changed when this roadmap was approved

- **spec.md §9:** M40 to M49 entered as planned (not started), with this order and her answers.
- **spec.md §2:** unchanged until each milestone's own plan.
- **CLAUDE.md:** the status line says M40 is next, and the capabilities roadmap is in §9.
- **`docs/post-release-ideas.md`:** the HeyClicky gaps now covered point to their milestones.
- Then M40's own plan, in Plan Mode.
