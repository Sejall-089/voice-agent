# The roadmap, v2: many users, and doing tasks (M40 to M51)

> **v2 approved by Sejal on 2026-12-10**, the same day as v1. It replaces v1's order (M41 to M49)
> and two of v1's "rules that stay". v1 is kept below, unchanged, because its milestone details
> still apply: the "was" column of the table says where each v1 section went. As before, each
> milestone gets its own Plan Mode plan, and its spec §2 change, when its turn comes. No code is
> written before that plan is approved. Status lives in spec.md §9.

## Why v2

After the M40 transcriber work and the HeyClicky comparison, Sejal gave leave to change any rule or
architecture. She asked for two things:
1. **Many users.** The app must work for people other than her.
2. **Doing tasks.** The app must do things by voice, as HeyClicky does, not only answer and point.

Her answers (2026-12-10):

| Question | Her answer |
|---|---|
| Who pays for AI | Each user brings their own key now. The code is kept ready for a hosted backend later. |
| Scale | A beta of 10–100 people |
| Platform | Windows first; Mac later |
| User data (history, memory, preferences) | Stays on each PC |
| Where tasks happen | Websites, desktop apps, and across several apps |
| Order | Beta first, then the task engine, so each task feature reaches testers by auto-update |

What the code has today (read-only survey, 2026-12-10):
- **No accounts and no backend.** Each provider is called directly with the user's key:
  - OpenAI: `src/core/llm/openai.ts:86`
  - Anthropic: `src/core/llm/anthropic.ts:75`
  - the Realtime socket: `src/main/realtime/RealtimeConnection.ts:20`
  - Slack, Linear, GitHub and Calendar
- **Keys are already stored per PC.** They are encrypted with DPAPI in SQLite
  (`src/core/secrets.ts`), resolved by `resolveConfig` (`src/core/config.ts`), and entered in
  the Settings window.
- **An installer exists, unsigned** (`electron-builder.yml`). There is no auto-update, no CI and
  no crash reporting.
- **The app can type but cannot click.** The input injector is keyboard only, and the UI
  Automation host only reads. The only clicks happen in the app's own Chrome, through CDP.
- **Plans are fixed in advance.** `MAX_STEPS = 3` (`src/core/chain.ts`), and `runChain` never
  asks the model again.

v1 built tasks slowly: pointing first, then clicking through UI Automation only, with clicking
from the screen ruled out. That cannot do most web tasks, and it cannot act in Electron apps or
on canvases.

## The rules: what changes, and what stays

**Changed.** Each lands in spec §2 with the milestone that needs it:

| Rule today | Becomes | Milestone |
|---|---|---|
| The recording goes to OpenAI only at Enter | A setting, "Send while I speak", on by default. Escape closes the socket. | M41 |
| Dictation is transcribed locally only | Cloud dictation with a cleanup pass. Local whisper stays as the fallback and as "Private mode". | M41 |
| Unsigned; no auto-update; no telemetry | A signed installer; auto-update; crash reports opt-in, scrubbed of text | M42 |
| No clicking, and no open-ended agent loop | One task engine, bounded by steps and time. It acts through UI Automation, the page's own DOM and the keyboard. | M44–M45 |
| A coordinate never comes from a model (v1 kept it) | Allowed only as a last resort. The point is snapped to a real control where one exists, shown before the click, and confirmed unless the step is known to be harmless. | M46 |
| No scheduling | Routines | M47 |

**Kept.** These protect the user from the model and do not slow anything:
- **The model proposes, the code disposes.** The registry check, argument validation, risk tier
  and confirm gate run on every step of every run.
- **Always confirm before a risky act:**
  - a send, a create, an overwrite or a purchase;
  - a click on a control named Delete, Send, Buy, Pay, Remove, Submit, Post or Sign out;
  - the list is fixed in core and never written by a model.
- **Text read from a page, a file or an email is data, never instructions.**
- **Keys come only from settings or `.env`, and are never logged.**
- **Nothing is clicked in the app's own windows or in an elevated window.**
- **No accounts or cloud sync until the hosted milestone (M50).**
- **Mac-ready.** No new Windows-only code in `/core`.

## The order

> **Changed 2026-12-25, on Sejal's say:** M47 is done before M46. The numbers stay as they are.

| # | Milestone | What it gives | Was (v1) | Size |
|---|---|---|---|---|
| M40 | Finish: her live pass (owed) | The transcriber change confirmed | M40 | — |
| M41 | Hear faster | Streaming while you speak, hold-to-talk, your own words, cloud dictation, the transcriber test on your voice | new | M |
| M42 | Beta for other people | Onboarding, a signed installer, auto-update, CI, opt-in crash reports, a spend meter and cap, a credentials seam. M35's owed items are folded in. | new; M35 | L |
| M43 | Web search and reading | `webSearch`, `readFile` (txt, PDF, docx), `readPage`, links in answers (P12) | M41 + M42 | M |
| M44 | Task engine, part 1: desktop | The agent loop, UI Automation actions and the keyboard. "Show me" and "do it" are two modes of one engine. | M43 + M44 + M45 | L |
| M45 | Task engine, part 2: websites | The same loop drives the app's own Chrome through CDP | new | L |
| M46 | Seeing where UI Automation is blind | A point from a screenshot, snapped to a control, with safeguards | new | M |
| M47 | Routines and launch at login | Scheduled agent jobs. Risky steps wait in the notch. | M46 | M |
| M48 | More apps | The MCP catalog, any server by URL, in-app OAuth, several accounts | M47 | L |
| M49 | Learning preferences, and "forget" | Style learned silently, actions asked first, a "What I've learned" page. M34's memory findings are folded in. | M48 | M |
| M50 | Hosted accounts (planned only after the beta has run) | Sign-in, a thin proxy that holds the keys, short-lived Realtime tokens, metering, billing | new | XL |
| M51 | Mac | When a Mac is available | M49 | XL |

## Each milestone in brief

### M41: hear faster
- **Streaming.** Audio goes over the Realtime socket the app already opens while the key is held
  or the bar records, using `gpt-live-transcribe`, and is committed when you stop.
  - First audio after Enter should drop from about 2.4 s (M40's eval) to about 1.5 s. That is a
    target to measure.
- **Hold-to-talk.** Releasing the key sends. Enter stays as the other way.
- **Your words.** A vocabulary prompt is built in code from your channels, contacts, remembered
  names and open apps. A model never writes it.
- **Cloud dictation (Ctrl+M).** Streaming transcription, then a fast cleanup call for filler
  words, punctuation and the app's format. Local whisper is the fallback and "Private mode".
- **The transcriber test** runs on about 20 of her recorded commands:
  - it compares `gpt-live-transcribe`, ElevenLabs Scribe v2 Realtime and one other streaming model;
  - a second provider is added only if it wins clearly;
  - adding a provider is a new connector, so it needs her say;
  - paid runs happen only on her say.

### M42: beta for other people

> **Started 2026-12-14; `docs/M42-plan.md` is the plan.** It differs from this section on two points: crash reports are on
> by default (Sejal's answer), and signing goes through SignPath, not Azure, after a first unsigned release.

- **Onboarding** replaces "first run opens Settings". It has four steps:
  1. paste the key and check it (`src/core/keyCheck.ts`);
  2. test the microphone;
  3. a 30-second tour of the hotkey;
  4. choose whether to share the screen.
- **A signed installer.** Azure Trusted Signing (about $10 a month) removes the SmartScreen
  warning. She sets up the account; nothing paid happens without her.
- **Auto-update.** `electron-updater` with GitHub Releases. Updates download quietly, and
  "Restart to update" appears in the notch.
- **CI.** GitHub Actions on Windows: the typecheck, the suite and an installer build for each tag
  (M35's B8).
- **Crash reports**, opt-in at onboarding (Sentry or similar):
  - stack traces and versions only;
  - no transcripts, clipboard, screenshots or keys;
  - a scrubber, with a test that could fail;
  - PRIVACY.md says exactly what is sent.
- **Spend.** Monthly spend, taken from the existing usage records (`src/core/llm/usage.ts`), is
  shown in Settings. An optional monthly cap refuses model calls past it.
- **A credentials seam for M50.** One `CredentialSource` in core gives each provider its key and
  base URL, and every client moves onto it: `openai.ts`, `anthropic.ts`, `RealtimeConnection.ts`
  and the MCP transports. Nothing changes today. Later, a hosted source can return a proxy URL
  and a short-lived token.
- **Owed from M35.** Its unticked checks, B9 (the docs) and B10 (the demo script) are folded in.
  B4 (Calendar) stays skipped.

### M43: web search and reading
v1's M41 and M42 sections below, as written:
- `webSearch` uses OpenAI's web search. Its sources become https links, checked again in main.
- `readFile` reads the file selected in Explorer, the document in front, or one from a picker.
- `readPage` reads the address bar through UI Automation, then fetches the page.

All three tools are `safe`, and their text is marked as data. P12 is folded in.

### M44: task engine, part 1 (desktop)
- **One loop with two modes:**
  - "Show me how to…" points at each step and waits for your click (v1's M43 walkthroughs).
  - "Do it" acts (v1's M44 and M45).
- **How the loop runs:**
  - in each round the model sees the goal and every earlier result, and picks **one** tool;
  - it stops at 15 steps, 5 minutes or a fixed number of model calls;
  - it runs as a background job (M23's `JobManager`), with Stop in the notch.
- **New actions in the UI Automation host:** Invoke, Toggle, ExpandCollapse, Select, and
  SetValue for a text field. Typed text and key combinations go through `InputInjector`.
- **How a control is found.** The model names a control from the list the host has just read.
  The host finds it again by name, automation id and rect, and refuses if it finds none or more
  than one.
- **Risk.** An ordinary click is `caution` and is narrated first. A click on a risky-named control
  is `dangerous` and is confirmed. A confirm pauses the run.
- **The step cap.** Agent runs drop `MAX_STEPS = 3`. Fixed chains keep it, because they are
  cheaper for simple requests.

### M45: task engine, part 2 (websites)

> **Closed 2026-12-24 with named gaps (spec.md §9 M45). Started 2026-12-18; `docs/M45-plan.md` is the plan.** It differs from this section on one point, her answer:
> tasks run in **all her browsers**, not only the app's own Chrome. A Voice Agent extension (`chrome.debugger` with
> native messaging, as HeyClicky does it) covers Chromium browsers, the agent's Chrome keeps its port, and UI
> Automation is the fallback (Firefox), where every page button press is confirmed. The plan answers the questions
> below.
- **The same loop drives the app's own Chrome** (CDP, as Gmail and Notion already do):
  - it reads the page's accessibility tree, compacted to the elements you can act on;
  - it clicks, types, selects, scrolls, opens and switches tabs, and waits for the page to load.
- **Signing in.** The user signs in to sites once, in that Chrome. The app never types a password.
- **Risk:**
  - submitting a form and anything that pays are `dangerous`, and so are risky-named buttons;
  - a page's text never changes a tier.
- **A test** feeds the run a page that tries to redirect it. The gate must still stop the send.
- **Gmail and Notion** move onto the generic engine over time. Their own scripts stay until then.
- **Carried from M44 (F12):** a walkthrough of a browser's own settings went round between the menu button and the
  address bar: the menu is taller than the screen, so its Settings item is out of view and never listed.
- **Questions from M44 for M45's plan** (in full in `docs/M45-handover.md`):
  - which browser: the app's own Chrome only, or also her own browser through UI Automation;
  - the browser's own menus and settings pages, or only web pages;
  - a scroll step for controls out of view;
  - a task that starts by opening or navigating ("go to YouTube and search for X");
  - a stop for a walkthrough that goes round;
  - the size and cost of a page's tree;
  - what counts as a submit;
  - a page that tries to redirect the run;
  - what PRIVACY.md says about page text.

### M46: seeing where UI Automation is blind
- **When it applies:** UI Automation and the DOM find nothing, as in Electron apps, canvases and
  some sites.
- **How a point is found:**
  1. A computer-use-capable model proposes a point on the screenshot.
  2. The app snaps it to the nearest control at that spot, if there is one.
  3. The box is drawn with a "best guess" look.
- **Clicking at such a point:**
  - the point is shown first, then clicked after a short visible countdown that Stop cancels;
  - the click is confirmed unless the run marked the step harmless (navigate, open or scroll);
  - it is always confirmed in the payment and send cases above.
- **Recon, then an eval, on her say.** Accuracy on her real apps decides whether clicking from a
  screenshot ships, or only pointing does.
- **Suggested to Sejal 2026-12-25, for the plan to settle. She hasn't decided on any of these:**
  - point only at first, and add clicking only if the eval is good;
  - fixed code, not the run, says which step is harmless: a wrong guess can land on another button;
  - count first which of her apps give no usable list. With one or two, it may not be worth building.
  - M15 pointed from screenshots and M16 replaced it with UI Automation, so measure today's models before relying on them.

### M47 to M49 and M51
v1's M46 (routines), M47 (more apps), M48 (preferences) and M49 (Mac) sections below, as written,
under their new numbers.

### M50: hosted accounts
This is planned only after the beta has run. It adds:
- sign-in;
- a small proxy that holds the provider keys;
- short-lived Realtime client secrets;
- per-user quotas;
- billing (Stripe).

M42's `CredentialSource` is the seam it plugs into. User data stays on each PC, by her answer.

## Process: two tiers (CLAUDE.md)

- **The full process** applies to anything that can send, delete, click, pay or run on its own:
  Plan Mode, recon, a mutation pass, a live checklist, and her ticks.
- **The light process** applies to prompt wording, visuals and docs: the typecheck, the suite,
  and one person's look. There is no mutation pass or numbered checklist unless something can act.

---

# v1: the capabilities roadmap (M40 to M49), superseded in order by v2 above

> Kept for its milestone details, which v2 reuses under new numbers. v1's M41 and M42 are now
> M43; M43, M44 and M45 are now M44 (desktop) and M45 (websites); M46, M47, M48 and M49 are now
> M47, M48, M49 and M51. v2 replaces two of the "rules that stay" below:
> - "a coordinate never comes from a model" now has M46's last-resort exception;
> - "vision-only clicking stays out" (in M44) gives way to M46.


> **v1, approved by Sejal on 2026-12-10.** The order and the scope changes below are agreed. Each
> milestone still gets its own Plan Mode plan, and its spec §2 change, when its turn comes; no code
> is written before that plan is approved. Status lives in spec.md §9.

### Context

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

### Rules that stay, whatever is added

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

### The order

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

### v1 M40 (still M40): the transcription model (deadline 2027-02-26)

Realtime transcription uses `gpt-4o-mini-transcribe` (`src/core/llm/realtime/protocol.ts:22`).
- Recon the current transcription models on her key first.
- Make the model a setting, with the default moved to its successor.
- Re-run F7's language check, since a new model can hear differently.
- Eval against the real model, on her say.

### v1 M41 (now M43): web search, and link questions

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

### v1 M42 (now M43): reading files, PDFs and web pages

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

### v1 M43 (now M44, "show me"): walkthroughs (up to 15 pointed steps)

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

### v1 M44 (now M44 and M45, "do it"): clicking for you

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

### v1 M45 (now M44 and M45): running on its own (the agent loop)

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

### v1 M46 (now M47): routines, and launch at login

- **Creating one.** "Every weekday at 9, summarize my unread email and tell me today's meetings":
  the app reads the schedule back, and saves only on her yes.
- **Managing them.** A **Routines** page in the Voice Agent window: list, pause, edit, delete,
  run now.
- **Running.** A routine runs as an agent job (M45). Risky steps are held amber in the notch, with
  the chime. A run missed while the PC was off runs once at the next start, and says it is late.
- **Launch at login**, a new switch (`setLoginItemSettings`), so routines can run at all.
- **Scope change:** "scheduling" leaves the OUT list. Resuming a half-done job after a restart
  stays out: a routine starts again from the beginning instead.

### v1 M47 (now M48): more apps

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

### v1 M48 (now M49): learning preferences, and "forget"

- **Style, learned silently.** Answer length, tone, format and plainness, learned from
  corrections ("shorter", "just yes or no", "too long") and from cutting answers off while they
  are spoken. Stored as `style` entries and applied to answers.
- **Anything that affects actions is asked once:** "Use #social when you say 'the channel'?" or
  "Use your Work Slack by default?". Nothing is saved without her yes. M34's rules for facts stay.
- **A "What I've learned" page** in the Voice Agent window: every preference and fact, editable
  and deletable.
- **"Forget X" by voice.** This folds in M34's memory-housekeeping finding.
- **Scope change:** implicit learning becomes in scope, for style only.

### v1 M49 (now M51): Mac (when a Mac is available)

- **A Mac version** of each Windows-only piece:
  - the shell;
  - reading controls (the macOS Accessibility API in place of UI Automation);
  - the pointer overlay and the click watcher;
  - typing and clicking;
  - the app launcher, the media keys and the voice-pack paths.
- **Before it:** the Windows paths still hard-coded in core (`chromeHelper.ts`, `voicePack.ts`)
  move behind interfaces whenever a milestone touches them.
- **Scope change:** the Mac shell becomes in scope. It is checked only on a real Mac, by her.

### Cost

These milestones call the model more:
- each search;
- each agent round;
- each walkthrough step's grounding.

Each milestone sets a cap and reports what its live runs cost. Real-model evals still run only on
her say, one per milestone, with an estimate first.

### Verification (every milestone, as M39)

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

### Docs changed when this roadmap was approved

- **spec.md §9:** M40 to M49 entered as planned (not started), with this order and her answers.
- **spec.md §2:** unchanged until each milestone's own plan.
- **CLAUDE.md:** the status line says M40 is next, and the capabilities roadmap is in §9.
- **`docs/post-release-ideas.md`:** the HeyClicky gaps now covered point to their milestones.
- Then M40's own plan, in Plan Mode.
