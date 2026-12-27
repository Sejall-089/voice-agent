# CLAUDE.md — working rules for this repo

Read `docs/STATUS.md`, then the parts of `spec.md` and `ARCHITECTURE.md` your work touches, before writing code.
`spec.md` is the source of truth for scope, stack, and decisions.

## How to work here
- **Use Plan Mode for anything structural** (new module, interface change, data model
  edit). Propose the plan, wait for approval, then implement.
- **Start with `docs/STATUS.md`**: one page, what is open, next and queued. Then read `spec.md` §2 and the sections your
  change touches, and ARCHITECTURE.md's part for it. Finished milestones are in `docs/milestones/`, one file each; "spec.md §9
  M44" means `docs/milestones/M44.md`. Read one when your change touches what it built.
- **Build milestone by milestone** (spec.md §9). Do not jump ahead, and start nothing without a person's say. Each milestone gets
  its own Plan Mode plan and §2 change first; until then §2 and the guardrails below stand as written. Each milestone must run and
  be committable before starting the next.
- **Write status once, in `docs/STATUS.md`**, and a milestone's numbers and findings once, in its record. Not here, and not in
  `docs/context/README.md`.
- **Live checks go in one sitting.** The checklist is finished before she starts. She does every box and reports them together;
  then every finding is fixed together, checked together, and seen in one re-watch. Only a blocker interrupts: something that
  acts where it shouldn't, or that stops the rest of the list. The steps are in `/milestone-closeout`.
- **Respect the scope guardrails** (spec.md §2, which is the list — this is a summary of it).
  If a task seems to need anything still OUT of scope (mouse clicks, any vision-driven clicking
  or a point from a model (M46), acting in web pages beyond M45's tiers, a Mac/Linux shell, an agent loop
  beyond M44's bounded task loop, UI beyond the notch / pointing overlay / jobs notch (the M23 pill's
  window) / settings window / the app's own confirm dialog (M39) / Windows' open-file dialog on a press of
  "Choose a file…" (M43c), resuming a job after a
  restart, auth, accounts or cloud sync, and in a routine (M47) anything its closed list in core refuses), stop and ask — don't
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
  click (an older Windows dialog's push button is sent Windows' own press message: `docs/dialogs-plan.md`), and nothing is acted on in a browser's own interface, a cross-origin frame, a password, card, code or file
  field, Google's account pages or a private window. The extension and its native host are a surface she approved.
  **M47's routines and launch at login are in scope from the part that builds each** (spec.md §2, "Added after v0 (M47)" and "(M47 part 2)"): look-ups run
  alone, and a send or a create in one still waits for her yes at every run. Part 2 adds hourly, monthly and once-only schedules, volume and media keys alone, everything else on
  the screen after her Start, and Google sign-in with read-only email.
  **Fixes and speed after the 50-task test are in scope from the part that builds each** (spec.md §2, "fixes and speed"): a closed list of plain requests picked by code with the same
  gates after it, a few fixed words spoken while it works, and one Realtime connection kept ready up to 5 minutes with nothing of hers on it before a press.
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
  uses. Risky control names come from fixed lists in core and are always confirmed. A key is judged in core by what it
  would do where the keyboard is, and one that can't be told asks (spec.md §2, Keys). No argument or model can lower a
  tier. A control is acted on only if the host finds it again exactly once.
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
  time, break the code and check the suite notices. And do the breaking with `node scripts/mutate.mjs <list>`, which works in
  copies of the repo and refuses a change that doesn't land (or with the Edit tool) — two "surviving" mutations in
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

- **A hidden browser is given a different page than hers (keys, K1).** The recon passed Google's search box in a headless Chrome; in a Brave window its
  form also has a file picker, and the rule refused it. For a real site, look in a visible window of the browser she uses.
- **A checklist's own instructions can change what they test (keys, K3).** She copied each sentence from the list, so "paste what I copied" had the sentence
  itself to paste. Say when to type and not copy, and check the log's sizes before trusting a finding.

- **"None" for a moment is not "someone else" (dialogs, D2).** As a window closes, Windows says for up to 1 ms that no window is in front. The task read that
  as her leaving, and most likely dropped the press she had just approved. Ask again, with a limit, before believing an empty answer.
- **A stop must log which reason it was (dialogs, D2).** "switched" covered several different causes, so the log could not prove the one fixed. After a second
  failed re-watch, reproduce it on windows a script opens and make the log tell the causes apart, before asking her again.

### The 50-task test

- **A better total can hide tasks that got worse.** 126 of 150 became 145, and three tasks had got worse. Put two runs side by side task by task, and find the cause of each one that
  got worse. Read every miss by hand first: two of the test's own pass rules were wrong.
- **Keep every answer a paid run bought.** A rule in code that judges the model's answer can be replayed over the saved ones for free. The rule for a send that was left out was tried on 246: it fired on 3, all
  of them misses, and on nothing that was right.
- **Know which copy she ran before reading her report.** `npm run dev` closed without a word because the installed app was open, and two checks were made on the old version. Look in the log for the
  version, and for a line that only the new code writes.
- **Give her only what nothing else can show.** Of 14 boxes she was given, the paid run and the scripts had covered ten.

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
results, and the doc updates — including re-checking this file's scope lines and
`docs/STATUS.md`.
