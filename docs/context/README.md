# Context file index

Read `PROJECT_CONTEXT.md` first for the project's foundational decisions,
philosophy, and design principles — those are still accurate and don't go
stale. Everything else is a dated log; later files supersede earlier ones
for *status*, not for reasoning or philosophy.

**Current status (as of 2026-12-24): M0-M39 (M35 finished inside M42), taskbar pointing, M42, M43, M44 and M45
shipped; M40 and M41 are started, their live boxes waiting on her say. M39
(the notch) closed 2026-12-10 after two live passes, 91 of 97 ticked (`docs/M39-live-checklist.md`),
with named gaps (1.6 waits on F8, 2.4 the installed build, 5.7 and 7.15 optional, 6.4 by chance, 8.3
on her say; spec.md §9 M39). The capabilities roadmap v1 (M40 to M49) was approved 2026-12-10, and
its order was replaced the same day by **roadmap v2 (M40 to M51)**, which covers many users and
doing tasks by voice (`docs/capabilities-roadmap.md`, top half). The v2 order:
- M41 hear faster;
- M42 beta for other people;
- M43 web search and reading, with P12 (a link request refused);
- M44 and M45 the task engine;
- M46 screen points;
- M47 routines;
- M48 more apps;
- M49 preferences;
- M50 hosted accounts;
- M51 Mac.

M40 is started, plan approved 2026-12-10 (`docs/M40-plan.md`): `gpt-transcribe` chosen, M40c
built, the app-path eval 12 of 12. Her live pass is owed (`docs/M40-live-checklist.md`). M41 (hear faster) is started, plan approved 2026-12-10 (`docs/M41-plan.md`); M41c (send while I speak), M41d (hold-to-talk), M41e (your words, off by default) and M41f (cloud dictation) are built; live pass 2026-12-14, 24 of 32 ticked (`docs/M41-live-checklist.md`). M42 (beta for other people) closed 2026-12-16 (`docs/M42-plan.md`): M42a to M42g built, M35's C1 to C7 passed, her live pass `docs/M42-live-checklist.md` 23 of 26 ticked with named gaps (5.3 the demo video and 5.5 testers, both hers for later; 1.4 only if it recurs), findings F1 to F8 fixed or measured, re-watches R1 to R7 passed on the published betas up to beta.5, and the SignPath application drafted (`docs/signpath-application.md`). 5647 tests passed, 156 skipped, 237 files. M43 (web search and reading) closed 2026-12-17 with six named gaps (spec.md §9 M43; plan approved 2026-12-16, `docs/M43-plan.md`): `webSearch`, then `readPage` through UI Automation, then `readFile`; recon first. M43a (`webSearch`, links a tool vouches for, P12) is built 2026-12-16 with a 20-mutation pass; its eval ran the same day (chat 30 of 33, Realtime 32 of 33, P12 9 of 9); quick and careful searches followed (spec.md §9 M43a); her live pass 2026-12-16 ticked 18 of 22 (`docs/M43-live-checklist.md`); F3 and F5 are built as `giveLink` with a link rule in the planner, re-watched, and F6 fixed and re-watched (§8 6 of 6; the checklist 24 of 28). M43b (`readPage`, with Pointing on) is built and live-passed 7 of 9 (§9); F7 and F8 are fixed and re-watched (§10, 4 of 4; the checklist 35 of 41). M43c's recon is done; M43c part 1 (`readFile`, the file selected in Explorer or on the desktop) is built 2026-12-16 with a 14-mutation pass and a packaged check; part 2 ("Choose a file…", Windows' open-file dialog on that press only) is built the same day with a 12-mutation pass. Her live pass 2026-12-17 ticked §11 15 of 15, no findings (the checklist 50 of 56). M44 (task engine, desktop) was started 2026-12-17, with the plan approved by Sejal (`docs/M44-plan.md`) and the §2 change recorded ("Added after v0 (M44)"). It is a bounded loop with "Show me" and "Do it", acting through UI Automation patterns and a closed list of keys, with no mouse clicks. M44a (recon) is done, R1 to R5 run by her. M44b (the engine against fakes, `core/task/`) is built, with 27 mutations caught; nothing is offered to a model until M44e. M44c (Show me: `pointTo`, a held box, her press judged in DIP, one shared click watcher, the notch row) is built, with 28 mutations caught; a step's line is shown, not spoken (her answer); its real-shell check passed 3 of 3 on her run. M44d (Do it: the do tools through `runStep`, the risky names and closed keys in core, ordinary windows only, the control found again exactly once before each act, no mouse clicks) is built; its real-shell check (`ask-recon task-act`) runs on her say. M44e (wiring and words) has its own plan, approved 2026-12-17: M44e-1 (the focus recon, her four runs: Alt then `SetForegroundWindow` 8 of 8) is done; M44e-2 (a running task lives in the jobs notch, the hotkey pauses it), M44e-3 (the window reader, the focus hand-back, main's wiring) and M44e-4 (`task` offered to the model with Pointing on and OpenAI) are built with their mutation passes. The eval ran on her say 2026-12-18 (chat 45 of 45, Realtime 42 of 45 after a wording fix; whole tasks 14 of 15), and `docs/M44-live-checklist.md` was written (41 boxes). **M44 closed 2026-12-18 with named gaps** after her live pass: 40 of 41 ticked, re-watches 5 of 9; findings F1 to F5 and F8 to F13, all fixed and re-watched except F5 (a hearing fault, queued), F12 (5.4, a browser walkthrough going round, measured and carried to M45) and F13's wording follow-up (deferred on her say); spec.md §9 M44. 6557 tests passed, 191 skipped, 263 of 264 files. **M45 (websites, in all her browsers) closed 2026-12-24 with named gaps** (`docs/M45-live-checklist.md`: 33 of 40, the re-watch 11 of 16, then 4 of 5; 7505 tests passed, 205 skipped, 289 of 290 files), plan approved by Sejal 2026-12-18 (`docs/M45-plan.md`; §2 "Added after v0 (M45)"): CDP over the agent's Chrome, a Voice Agent extension in Chromium browsers, UI Automation as the fallback. Next is M46, on her say. The chat model is `gpt-6.1-terra`
since 2026-12-14, through OpenAI's Responses API (spec.md §3f): its paid evals are 83 of 85 and her live look is 3 of 3. M35, the
public beta release, was finished inside M42 (`docs/M35-release-checklist.md`: B8 to B10 and H-B7b done
there; H7, the demo video, is M42's open 5.3). M36, screen talk (screenshots sent with an
instruction, plain answers, arrow pointing, follow-ups), closed 2026-12-05 after a live run by
a person, with named gaps (see M36 below). M37 (realtime voice, captions) closed 2026-12-06 with
all 11 live checks ticked (see M37 below). Pointing at the taskbar closed 2026-12-07 with
all 14 live checks ticked and named gaps (`docs/taskbar-live-checklist.md`; spec.md §9). M38
(the top-centre island, the history thread, Clear history) closed 2026-12-07 with 32 of 35 live
checks ticked and named gaps (`docs/M38-live-checklist.md`; spec.md §9; see M38 below). That ends
Phase 1. F7 (speech heard in another language) is built
(`docs/F7-live-checklist.md`, 1 of 2 ticked; spec.md §9 F7). Queued, nothing started without a
person's say: moving the Realtime transcription off `gpt-4o-mini-transcribe` before its
2027-02-26 shutdown, M34's seven open findings. M37's finding 3 (the caption
shows the sentence as written) is built and its re-watch is owed (`docs/caption-live-checklist.md`,
0 of 4 ticked). M37's finding 1 (Notepad's font points at Settings, not "View") is built and
re-watched (`docs/notepad-font-live-checklist.md`, 3 of 4 ticked). Its F3 (the island covered
what was pointed at) is fixed and re-watched; its F4 (a tall island has no clear place) is
left as a known limit on her say.**
The newest context file is `PROJECT_CONTEXT_UPDATE_14.md` (2026-12-18), a summary of M44 and what
comes next (M45); `PROJECT_CONTEXT_UPDATE_13.md` (2026-12-17) covers M40 to M43, and
`PROJECT_CONTEXT_UPDATE_12.md` (2026-12-10) M38 and M39. `PROJECT_CONTEXT_UPDATE_11.md` (2026-12-07) summarizes M37 and taskbar
pointing, and `PROJECT_CONTEXT_UPDATE_10.md` (2026-12-05) M20 to M36. The detail for M20 to M37 and taskbar pointing lives in `spec.md` (§9's entry for
each, and §6e / §6f / §5c / §4d for the design) and in each milestone's live checklist:

- **M20 - GitHub issues, the second connector.** `docs/M20-live-checklist.md`: 15 boxes
  ticked, 12 open.
- **M21 - references checked before a chain starts; ask instead of refuse.**
  `docs/M21-live-checklist.md`: 25 ticked, 6 open.
- **M22 - Slack bot-token mode.** Closed 2026-10-13 after a live run by a person.
  `docs/m22-live-checklist.md`: 32 ticked, 6 open. 2206 tests passed across 95 files at the
  close, and 2242 across 98 after the follow-ups after it (a model-error log row, the webhook
  timeout, the 429 tests).
- **M23 - background jobs, the status pill, the needs-you chime.** Closed 2026-10-22 after a
  live run by a person, with named gaps. `docs/M23-live-checklist.md`: 12 ticked, 30 open (25 of those covered by a
  scripted run against the real app or by tests). 2824 tests passed across 124 files at the
  close, 95 skipped.
- **M24 - speech longer than 15 s plays to its end.** Closed 2026-10-22 after a live run by a
  person and a loopback-recorded scripted run against the real app, with named gaps.
  `docs/M24-live-checklist.md`: 3 ticked, 11 open (9 of those machine-verified from what reached
  the speakers, 2 not run). Four live findings, none a regression, became M25. 2870 tests passed
  across 127 files at the close, 96 skipped.
- **M25 - "read the rest" after a short answer, a short time answer, Escape and an outside click
  on a running instruction, detach log lines.** Closed 2026-10-22 after a live run by a person
  and a loopback-recorded scripted run, with named gaps. `docs/M25-live-checklist.md`: 4 ticked,
  15 open (3 covered by the script, 12 by tests only). One live finding, investigated: a
  finished background job leaves the pill after about 10 s (M23's deliberate 8 s fade), and its
  result is unreadable after that; the fix is decided for M26 (keep a done job until seen). 2922
  tests passed across 132 files at the close, 96 skipped.
- **M26 - a finished background job stays in the pill until seen.** Closed 2026-10-22 after a
  live run by a person, with named gaps. `docs/M26-live-checklist.md`: 3 ticked, 0 open. Three
  live findings about the pill, none fixed, all planned for M27: Dismiss closes the list; an
  outside click does not; and the label shows only the most urgent group ("1 running" hides
  done jobs). 2934 tests passed across 132 files at the close, 96 skipped.
- **M27 - three pill fixes from M26's findings, and what grew from them.** Closed 2026-10-23
  after a live run by a person, with named gaps. `docs/M27-live-checklist.md`: 10 ticked, 16 open
  (all 16 covered by tests or scripts against real windows; the dictation hotkey and Escape with
  the list open not run). The label counts every group; Dismiss keeps the list open and Dismiss
  all sits beside the chime toggle; a click outside the pill closes its list (a PowerShell helper
  polls the mouse buttons while the list is open); a mid-step cancel says Cancelling, a too-late
  one says so, and a job cancelled after a step ran stays with its message. One finding **not
  fixed**, under investigation: with clipboard text selected, "create a linear issue and send to
  fun" planned an extra "summarize the clipboard" step. 3021 tests passed across 136 files at
  the close, 96 skipped.
- **M28 - refuse unfilled placeholders in plan arguments; the plan-choice eval set.** Closed
  2026-10-23 after a live run by a person; M27's plan-choice finding **still open**.
  `docs/M28-live-checklist.md`: 2 ticked, 0 open. Two live findings, not fixed: a step the
  preview called "Capture the selected text unchanged" was `rewrite`, which reworded the text
  and replaced the clipboard (preview lines are the model's own `describe`); and a prose reply
  asking for the text, with nothing waiting. The finding was reproduced and measured with a new eval set
  (gpt-5-mini, 3 trials a case): the extra summarize step comes with a long clipboard. Two
  wordings fixed it and each broke a control, so both were reverted; the baseline and the two
  runs are in `spec.md` §9 (M28). Shipped: the planner refuses a plan whose arguments hold a
  placeholder nothing fills (`{selected_text}`). `npm test` passed 3039 across 137 files, 96
  skipped, at M28's close (the opt-in real-model evals and real-Piper check).
- **M29 - `rewrite` leaves the clipboard alone inside a chain; fixed preview phrases.** Closed
  2026-10-23 after a live run by a person. `docs/M29-live-checklist.md`: 9 ticked, 0 open. Both
  fixes are for M28's first finding:
  - **Fix 1.** Inside a chain, `rewrite` returns only the rewritten text, with no clipboard
    write and no header line. `MockShell` now holds a clipboard that the next capture reads,
    as Windows does.
  - **Fix 2.** Each preview line, shown and spoken, is the tool's own `planPhrase`, never the
    model's `describe`; the `[main]` line names each step's tool beside it. The planning prompt
    is unchanged.

  The live rewrite step was reached with the fallback phrase "rewrite this and file it in
  Linear, then tell fun". Two carried-over findings were seen again and are not fixed: M27's
  plan-choice finding (an unrequested summarize step, or the text condensed inside the create)
  and M28's prose question with nothing waiting. `npm test`: 3195 across 138 files, 96 skipped,
  at M29's close.
- **M30 - refuse a summarize or rewrite step nobody asked for, before a create.** Closed
  2026-10-23 on replay, test and scripted evidence. `docs/M30-live-checklist.md`: 0 ticked, 6
  open. For M27's plan-choice finding:
  - **The check.** `checkUnaskedSteps` (`core/chain.ts`) refuses a plan with a step of a tool
    declaring the new `Tool.askedForBy` (only `summarize` and `rewrite`, each with its own word
    list) before a create, unless the instruction says one of that tool's words. Two fixed
    wordings, by whether anything was copied. Kept out of the next previous turn. No lone-call
    call site. The `[main]` line also says where each create's description came from.
  - **New files.** `tests/unaskedSteps.test.ts`, `tests/planner.unaskedSteps.test.ts`,
    `tests/fixtures/unaskedSteps/replay.ts` (M28's eval table and 8 live runs),
    `tests/fixtures/planChoice/clipboards.ts` (the M28 eval's clipboards, moved),
    `scripts/m30-say-refusal.ts` (speaks the refusal through real Piper, for box 1.2).
  - **Evidence.** The replay refuses 30 of 30 unasked steps and runs 5 of 5 asked-for ones. In 12
    scripted live trials with faked connectors the model planned no unasked step, so the refusal
    was **not** seen against a real plan; "summarize this and file it" passed 5 of 5.
  - **Known gaps.** "file a one-line issue from this" and "sum the whole thing up" are wrongly
    refused; inflected forms; a listed word inside the bug lets the step through.
  - **M31 candidate.** In 4 of those 12 trials the planner made a lone create and dropped the
    send. Not fixed.

  `npm test`: 3292 across 140 files, 96 skipped (3291 plus the guard test for the new script).

- **M31 - refuse a create plan that drops a requested send.** Closed 2026-10-23 after a live run
  by a person. `docs/M31-live-checklist.md`: 2 ticked, 0 open (H1: the refusal heard through
  Piper, natural, no slash; H2: "create a linear issue and send to fun" in the real app planned
  create then send, cancelled, nothing filed). For M30's open finding:
  - **The check.** `checkDroppedSends` (`core/chain.ts`) refuses a plan or lone call holding a
    create and no step of a tool declaring the new `Tool.askedWithCreateBy` (only `sendMessage`),
    when the instruction says one of its words with a destination memory knows (a `#name`, a
    phrase memory resolves to a `#channel`, or a bare name whose `#channel` memory holds). On the
    lone-call path and the plan path; kept out of the next previous turn.
  - **New files.** `tests/droppedSends.test.ts`, `tests/planner.droppedSends.test.ts`,
    `tests/fixtures/sendDropped/drops.ts` (the 5 drops on record). `scripts/m30-say-refusal.ts`
    gained `--dropped-send`.
  - **Evidence.** Recon: fresh-log trials dropped 3 of 6, shared-log 0 of 6, all lone tool calls.
    Scripted live with faked connectors (36 calls): 4 drops refused, 9 create > send plans ran to
    the dialog, the control never refused, and M30's refusal fired against a real plan 5 times.
  - **Known gaps.** Only sends; a channel never taught to memory; more than three words between
    "send" and "to"; a known channel inside the bug text.
  - **Candidates.** Re-ask the model once on either refusal (9 of 18 send requests refused); the
    bot-mode channel list (a network call, needs a design decision); other dropped steps (row
    559's Notion step); the fresh-log effect; a live prose reply that read the chat page on
    screen as context.

  `npm test`: 3350 across 142 files, 96 skipped (run with a scratch SQLite build; the dev app
  held the real one).
- **M32 - small items.** Closed 2026-10-30 after a live run by a person.
  `docs/M32-live-checklist.md`: 6 ticked, 0 open (H1-H6, including the decision that Escape does
  not close the pill list).
  - **The changes.**
    - A second instruction-hotkey press during voice capture is ignored; `VoiceLike` gained
      `getState()`.
    - A previous turn older than `PREVIOUS_TURN_MAX_AGE_MS` (10 minutes) is not sent to the
      model, by an injected clock (the `Planner`'s new last parameter, `now`).
    - A reply in the model's own words is shown and spoken after `PROSE_LEAD` ("Nothing ran. The
      model said: ") through `toSpokenWithLead`, and `[main]` says `[reply: model prose]` or
      `[reply: fixed refusal]`.
    - `tellTime` takes `what: "both"`.
    - New tests for Escape with the pill list open; no behaviour change.
  - **The cause of M31's live prose reply** was row 666's rewrite, through the previous turn and
    the clipboard, not the screen: the app captures only the clipboard.
  - **New files.** `tests/previousTurnAndProse.test.ts`. `scripts/m30-say-refusal.ts` gained
    `--framed-prose` and `--date-time`.
  - **Evidence.** Scripted live with faked connectors, 33 calls: the prose reply 0 of 6 before and
    after the change, so A and B are proven by tests and the two log rows, not live; the combined
    time phrasings picked "both" 4 of 4 with no control regressed.
  - **Open findings.**
    - A correction can plan a `remember` that overwrites a fact (`team` = `#social` to "social");
      the first item of the next investigation.
    - A scripted channel refusal was a test-setup artefact.
    - A and B are unproven live.
    - Left out on purpose: "what did that job say?" (its decisions open) and fixes C/D/E (need an
      eval).
    - M31's refusal rate (about half of send requests) is still open.
    - From M31: an untaught Slack channel; row 559's Notion step.
    - The spend gate's process-ID reuse.

  `npm test`: 3384 across 143 files, 96 skipped (run with a scratch SQLite build; an electron
  instance held the real one).
- **M33 - confirm before `remember` replaces a different value.** Closed 2026-10-30 after a live
  run by a person. `docs/M33-live-checklist.md`: 3 ticked, 1 open (H4, optional, not run: it
  could write a junk fact to the real memory).
  - **The changes.**
    - `remember`'s tier depends on its arguments. It is `dangerous` when an active fact with
      exactly this subject holds a different value: *Change what I remember for "team" from
      #social to #fun?*, with the button "Change it".
    - `prepare` settles the saved value: the bot-mode channel check moved there from the
      handler, and `PrepareDeps` gained `senderMode: "bot"`, present only in bot mode.
    - **The same-channel rule** (`sameName` and `judge`): values match ignoring one leading
      "#", case and spaces.
      - "social" for a stored #social writes nothing (*Already remembered "team" as #social.*).
      - "#social" over a stored "social" is a silent upgrade to v2.
    - A new `Tool.speakConfirm` field: `remember` says a leading "#" as "hash" in the spoken
      dialog only.
  - **New files.**
    - `tests/remember.overwrite.test.ts`;
    - `tests/fixtures/rememberCalls/` (the replay of every recorded `remember` call);
    - `scripts/m33-live.ts`, the live harness, committed this time: faked connectors, a real
      in-memory SQLite that keeps writes, fake checks before any model call, and `--scripted`
      for the dry run.
    - `scripts/m30-say-refusal.ts` gained `--remember-change`.
  - **Evidence.**
    - Scripted live with faked connectors, 42 calls: the hazard 0 of 24 correction trials, and
      no seeded fact changed. One control ("no, I meant the design channel") planned `team` =
      "the design channel", and the dialog caught it.
    - 14 mutations, all caught.
    - Her real-app H1-H3.
  - **Open findings (M34 candidates).**
    - A "#" missing from instructions as logged (rows 672 and 674), cause unknown.
    - New facts are never asked about (5 of 27 junk writes).
    - The unknown-channel gap (a cache-only directory method; Plan Mode; seven decisions).
    - "forget" unbuilt; the "samurai" clipboard fact left in place; bare facts invisible to M31.
    - `remember`'s "do NOT re-run" description line (not editable, M28).
    - A same-value `remember` refreshes confidence and the updated time.
    - The log does not record typed or spoken.
    - The older queue: re-ask on refusal, "what did that job say?", a third connector, screen
      Q&A, the demo recording.

  `npm test`: 3482 across 144 files, 96 skipped (plain `npm test`; nothing held the SQLite binary).
- **M34 - stop junk first writes; record typed vs spoken.** Closed 2026-10-30 after a live run
  by a person. `docs/M34-live-checklist.md`: 2 ticked, 1 not run (H3, the spoken check, skipped
  by choice).
  - **The changes.**
    - **The marker:** `jobs.input` = `typed` | `spoken`, NULL (unknown) before M34, added by the
      guarded migration. `JobManager.submit` and the job runner take it, and the instruction
      hotkey sets it from the same test that picks typed text over the transcript. Action-log
      rows join to it by `job_id`. The planner is never told.
    - `PrepareDeps.memory` is `resolve` + `query` (both reads). `remember`'s tier, `prepare` and
      handler share one `writeJudgement`.
    - **Rule B** (`subjectInInstruction`, `UNNAMED_FACT`): a FIRST write is refused unless every
      word of its subject is a word of the instruction. Plurals match. `name` and `tone` are
      exempt. A replacement is never judged (it asks, M33). Bot mode refuses before Slack is asked.
    - **The `target:` decision:** one leading `target:` is set aside before judging, since it is
      the app's URL prefix and nobody says it. Only at the start, and a bare `target:` names
      nothing.
    - **Rule D** (`FACT_VALUE_MAX` = 500, `TOO_LONG_FACT`): any write whose value has a line break
      or is over 500 characters is refused.
    - `WhisperCppTranscriber` gained an `argsPrefix` test seam; main.ts never sets it.
  - **New files.**
    - `tests/instructionInput.test.ts`;
    - `tests/remember.firstWrite.test.ts`;
    - `tests/remember.longValue.test.ts`;
    - `tests/fixtures/fakeWhisper.mjs`.
    - The replay (`tests/fixtures/rememberCalls/replay.ts`) grew to 34 calls and gained
      `ROW_591_SHAPE`.
    - `scripts/m33-live.ts` gained three cases and `--first-writes`.
    - `scripts/m30-say-refusal.ts` gained `--first-write-refusal`.
  - **Evidence.**
    - The replay: 5 junk first writes refused, 13 genuine ones pass.
    - 13 mutations, all caught.
    - Scripted live with faked connectors, 27 calls: 0 junk writes, 9 of 9 controls. The live
      model never reached B or D.
    - Her real-app H1-H2. The log check found H2's row 680 marked `typed` with its "#", and no
      new fact.
  - **Open findings (M35 candidates).**
    - "forget" unbuilt; stored junk left as is (bare `help` channel facts, `samurai`, the
      duplicate `channel:social`).
    - The unknown-channel gap (a cache-only directory method; Plan Mode; seven decisions).
    - Paraphrased first writes refused (three pinned cases).
    - B cannot see "Samurai is this."-shaped writes.
    - Win+H voice typing is marked `typed`.
    - The missing "#" in rows 672 and 674, cause still unknown.
    - The older queue.

  `npm test`: 3555 across 147 files, 96 skipped (plain `npm test`; nothing held the SQLite binary).

- **M35 - the public beta release.** Paused after B7b (2026-12-04), when Sejal chose to start
  M36 first. B8-B10 and H-B7b are still owed: `docs/M35-release-checklist.md`.
- **M36 - screen talk (Phase 1 of the HeyClicky direction).** Closed 2026-12-05 after a live run
  by a person, with named gaps. `docs/M36-live-checklist.md`: 7 ticked of 13 (H3, H4b, H5, H5b,
  H5c, H6, H10), 6 open, all run by guarded scripts on the real app (H1, H2, H4, H7, H8, H9).
  - **What it does:** a screenshot of the display under the pointer goes with each instruction
    unless "Let it see my screen when I ask" is off; a question with no tool is answered;
    "where" questions point with an arrow; follow-ups see recent turns.
  - **Five live findings fixed and re-watched:** a follow-up lost to an unchanged clipboard; the
    gear left a recording bar over Settings; with the screen off, an answer from the clipboard
    as if it were the screen, then the clipboard quoted (now withheld from screen questions); the
    hotkey could not reach an unfocused recording bar.
  - **Open limits:** follow-up answers are long; calls take 4-10 s (M37's baseline); an
    approval question with nothing waiting can be answered from the clipboard; an earlier
    turn's result can still carry copied text.

  `npm test`: 4226 across 180 files, 125 skipped (a scratch node build of SQLite, since the dev
  app held the real one).
- **M37 - realtime voice and captions (Phase 1, second slice).** Closed 2026-12-06 after a live
  run by a person. `docs/M37-live-checklist.md`: 11 ticked of 11, 0 open.
  - **What it does:** by default OpenAI Realtime hears a spoken instruction and decides in text
    (Settings → Privacy → *How it hears you*; whisper on this PC is the other choice). Piper
    speaks sentence by sentence, and the bar captions the sentence being said. First audio is
    about 2.4–2.9 s after Enter, against 5.8 s before.
  - **Fixed during the live pass, re-watched:**
    - the Realtime model answered the clipboard or the screenshot instead of the question (the
      request now ends with the instruction);
    - the first reply waited 3.5 s for the voice (loaded at startup now);
    - a one-sentence answer was drawn twice.
  - **Fixed, not seen live:** M36's "clipboard unchanged" label had never been sent (a planner
    per job); the memory is now the runner's.
  - **Queued:**
    - Windows 11 Notepad pointing lands on "View";
    - the pointing narration guesses a menu;
    - the caption shows the speech form of the text;
    - the taskbar cannot be pointed at (next).

  `npm test`: 4351 across 185 files, 131 skipped (a scratch node build of SQLite again).
- **Taskbar pointing (after M37, before M38).** Built 2026-12-06; closed 2026-12-07 by Sejal,
  with named gaps (spec.md §9).
  `docs/taskbar-live-checklist.md`: 14 ticked of 14 (R.3, the empty taskbar read through its content window, re-watched 2026-12-07). The taskbar reading empty was traced to
  Windows (Start or Search empties its tree for 5-13 s, once longer) and fixed and re-watched
  2026-12-07 (R.2). The "changed" refusal (Show Hidden Icons and Show Desktop both keyed
  "show") and the Start menu read as taskbar buttons were fixed 2026-12-07, and an empty
  taskbar is now read through its content window (it once stayed empty 241 s). Earlier: (1.2 took 41 s once; with every pointing
  stage now timed it took 8.6 s, the chooser 4.5 s of it; the 41 s is unconfirmed, likely the
  network). Pointing reads the Windows taskbar as well as
  the window in front, so "where's the volume?" works from any window or the desktop. Reverses
  M16's "foreground window only" line for the taskbar alone (spec.md §2, §6d, §9).
  `npm test`: 4448 across 190 files, 139 skipped. Live finding 0.1 (a late reply from the
  window reader handed to the next request, since M16) is fixed and re-watched (0.1 ticked).
  1.1's two findings (the previous marker flashing; an answer too long to hear) are fixed and
  were seen in R.1. R.1 also found the box on the battery: a display-sized marker window turns on
  Do Not Disturb and the tray shifts; fixed (the window is one DIP shorter) and re-watched (1.1
  ticked again).
- **M38 (the island, the history thread, Clear history).** Built 2026-12-07, in three commits
  (M38a, b, c); closed 2026-12-07 by Sejal. `docs/M38-live-checklist.md`: 32 ticked of 35 (run
  2026-12-07; open: 3.2's link half, never watched, and 3.4 and 6.2, failed and superseded by
  their re-watches). 3.4 failed (F3: a second typed instruction was dropped and the shown answer vanished;
  F4: status questions never reached the thread; both fixed the same day and re-watched, R.2 and
  R.3). 1.7 failed (F6: the island did not grow with the display scale; it was off-centre after a
  scale change while hidden, fixed by placing it before every show; 1.7 then ticked). 6.2 failed: Clear history kept old background jobs the pill no longer shows (F1,
  fixed the same day by using the pill's own rule; re-watched, R.1 ticked). The command bar is now an island at the top centre, as tall as what it
  shows. Above its input is a thread of past turns read from the `jobs` table, with the turns a
  follow-up would use marked by the planner's own function. Settings → Your data has "Clear
  history", which deletes them, rebuilds the file (read back in a test) and empties the log.
  Deviations from the plan, both recorded in spec.md §9: nothing is resized on hide (a recon
  showed that flashing the old answer), and older turns load from an "Earlier" button, not on
  scroll. F3 and F4 fixed 2026-12-07 (the island takes the next typed instruction; status
  questions are in the thread), re-watched (R.2, R.3). F6's off-centre placement after a scale change fixed the same day
  and re-watched (R.4). The answered line turns grey instead of
  blue-selected (Sejal found the highlight ugly), re-watched (R.5). `npm test`: 4579 across 198 files
  (197 run), 139 skipped.
- **M39 (the notch).** Built 2026-12-08 in slices M39a to M39g (`docs/M39-plan.md`, approved after a
  mockup review): the bar drawn as a notch, dictation's states in it, the pill replaced by a jobs
  notch, the app's own confirm window, the pointer's flight, the Voice Agent window with History.
  `docs/M39-live-checklist.md`: live pass 1 (2026-12-08) ticked 13 of 74, with findings F1–F11.
  **M39i** (built 2026-12-09) fixes F1–F7, F9 and F11 on her calls: the width follows the content,
  no caret or "Writing down" line, the pointer icon instead of "Checking the controls" (the one
  exception to caution narration), the island always at the top and folding over the marker, the
  box hugging the word, long answers rolling in three lines, the gear on hover. F8 stays with M34;
  F10 was settled by rewriting 1.8. Live pass 2 (2026-12-10) ticked 25 of 91: P1 (a long answer
  not rolling: its words were not found) and P5 (the gear partly clickable under the faded bars)
  are fixed, and P2 (a send's result as a status line over the quoted text) is built on her call,
  all three re-watched and working, and 1.13 and 1.15 then worked, then 9.12, 2.1 and 2.2, then 10.4 and 2.3, then 10.5 and 10.6 then 10.7, then 1.14 and 3.1–3.5 (46 of 95 ticked); P9 (Enter did not finish dictation over an elevated Notepad) is fixed and re-watched; section 4 worked, the chime too once logged and run quietly (P10); P11 (the list's scroll bar) is fixed and re-watched; P7 (the marker over the Voice Agent window) is fixed and re-watched, with its re-check at the draw; P8 (a near-empty read) did not reproduce; P6 (a switch `.env` held still moved) is fixed and re-watched; P3 is queued with M34; P4 was the transcript, not the notch, and is
  left as it is. `npm test`: 5132 across 216 files (215 run), 143 skipped.

- **M44 (task engine, desktop: Show me and Do it).** Closed 2026-12-18 with named gaps (`docs/M44-plan.md`, M44a to
  M44e). `docs/M44-live-checklist.md`: 40 of 41 ticked, re-watches 5 of 9; 5.4 (F12) is left for M45. Mutation passes
  249 of 251 (the two left an equivalent and a deliberate duplicate). `npm test`: 6557 across 263 of 264 files, 191
  skipped.

- **M45 (task engine, websites, in all her browsers).** Closed 2026-12-24 with named gaps (spec.md §9 M45). Started 2026-12-18, plan approved (`docs/M45-plan.md`,
  M45a to M45h). M45a (docs, the local test site, recon W1 to W6 and X1) is done; Firefox is
  not measured (she has none), which M45f must settle. M45b (the page engine in core, `src/core/web/`, against fakes) is built 2026-12-19. M45c
  (clicking, typing, choosing and keys in a page over CDP, checked on the local test site) is built the same day, and so is
  M45d (which tab is hers, `openSite`, following what a task opens): the app acts in web pages now, in the agent's own
  Chrome. M45e (the Voice Agent extension and its bridge program, for her other browsers) is built 2026-12-19 and checked in
  a throwaway Chrome. M45f (the UI Automation fallback: Chrome, Brave and Edge without the extension, a risky name
  asked about, her call) is built 2026-12-23 and checked in throwaway Chrome and Brave. M45g (controls out of view listed,
  `scrollTo`, the going-round stop) is built the same day and checked in throwaway Chrome, Brave and Edge. M45h (the
  prompt's web lines, ARCHITECTURE.md §4o, the docs) is done the same day. The eval ran 2026-12-23, and Realtime's three
  wrong picks it found got guards in code. The live checklist is written (`docs/M45-live-checklist.md`, 40 boxes; every
  check script passed on the final tree). Her live pass
  2026-12-24 ticked 26 of 40 and found F1 to F18; the fixes are built the same day (plan approved by her; spec.md §9 M45), with 7,491 tests
  passed. Her re-watch ticked 10 of
  16 (the first pass is now 32 of 40); R1 to R3 from it are fixed the same day, and seen by her (11.17 to 11.20; the first
  pass is now 33 of 40). R4 and R5 from that look are fixed and seen too (11.21).
  The close-out found R2's fix had never run in the app and fixed it; 11.22 is owed. `npm test` at the close: 7505, 205 skipped.

An open box in a checklist means *not seen by a person*, not *failing*; each checklist says
which. `docs/M19-live-checklist.md` and `docs/M18-live-checklist.md` also still have open items.

M19 (MCP support, with Linear as the first connector) was run live and ticked on 2026-10-09
**with named gaps**: the Gmail -> Linear -> Slack chain, the confirm dialogs and one run of the
plan-choice fix were seen by a person; the decline/failure cases, the long-email dialog, the
injected-instruction email and the `functions.` prefix rule are covered by tests only. Plan
choice with a non-empty clipboard was improved after the close (verb-keyed wording, a confirm
label, a log line) and that fix's live re-run passed on 2026-10-09; it still cannot be made
certain.

This index is re-checked at every milestone close-out (`.claude/skills/milestone-closeout/`).

## Read order for a fresh session
1. `PROJECT_CONTEXT.md` — philosophy, still current
2. `PROJECT_CONTEXT_UPDATE_14.md` — status through M44 (the task engine on the desktop); M45's status is above and in spec.md §9,
   with `docs/M45-handover.md` (the prompt for the M45 session and the questions its plan must answer)
3. `PROJECT_CONTEXT_UPDATE_13.md` — M40 to M43 (roadmap v2, hearing, the beta, web search and reading)
4. `docs/capabilities-roadmap.md` — roadmap v2, M40 to M51
5. `PROJECT_CONTEXT_UPDATE_12.md` — M38 and M39
6. `PROJECT_CONTEXT_UPDATE_11.md` — M37 and taskbar pointing
7. `PROJECT_CONTEXT_UPDATE_10.md` — M20 to M36
8. `spec.md` §9 (M20 to M44) and the checklists above — the detail behind them
9. `PROJECT_CONTEXT_UPDATE_9.md` — M17 to M19, if you need them
10. Only if you need the history of *how* we got here: `PROJECT_CONTEXT_UPDATE.md`
    through `PROJECT_CONTEXT_UPDATE_8.md` in numeric order, plus
   `future_scope_post_m14.md`

## What's superseded (don't treat these as current status)
- `PROJECT_CONTEXT_UPDATE.md`, `PROJECT_CONTEXT_UPDATE_2.md`: reply/compose
  feature scoping — resolved, see `PROJECT_CONTEXT_UPDATE_3.md`
- `PROJECT_CONTEXT_UPDATE_3.md`: Gmail decision locked (DOM-based, not
  vision) — shipped as M10, see `PROJECT_CONTEXT_UPDATE_7.md`
- `PROJECT_CONTEXT_UPDATE_4.md`: Gmail (M10) build going live, likely Notion
  (M11) too — *verify this description against the actual file, noted with
  lower confidence than the rest of this index* — superseded, see
  `PROJECT_CONTEXT_UPDATE_7.md`
- `PROJECT_CONTEXT_UPDATE_5.md`: carry-forward ("TTS then vision-guidance
  next") — both happened, see `PROJECT_CONTEXT_UPDATE_6.md` and `_7.md`
- `PROJECT_CONTEXT_UPDATE_6.md`: carry-forward (latency fix vs. next
  milestone) — resolved, see `PROJECT_CONTEXT_UPDATE_7.md`.
  `future_scope_post_m14.md`'s items are now unblocked (M14's issues it was
  waiting on are fixed) but still not started.
- `PROJECT_CONTEXT_UPDATE_7.md`: M15's failure and the decision to rebuild
  on UI Automation — reasoning still holds and is worth reading for *why*,
  but its "M16 decided, not yet started" status line is superseded by
  `PROJECT_CONTEXT_UPDATE_8.md`, which covers the actual build.
- `PROJECT_CONTEXT_UPDATE_8.md`: M16 built and live-verified - still accurate about M16, but
  it stops there. M17 (chained plans), M18 (apps and media keys) and M19 (MCP, Linear) are
  covered by `PROJECT_CONTEXT_UPDATE_9.md`.
- `PROJECT_CONTEXT_UPDATE_9.md`: M17 to M19 - still accurate about them, but its "what the next
  session needs" is long done. M20 to M36 are covered by `PROJECT_CONTEXT_UPDATE_10.md`.
- `PROJECT_CONTEXT_UPDATE_10.md`: M20 to M36 - still accurate about them, but its status and
  "what the next session needs" (M37) are done. M37 and taskbar pointing are covered by
  `PROJECT_CONTEXT_UPDATE_11.md`.
- `PROJECT_CONTEXT_UPDATE_11.md`: M37 and taskbar pointing - still accurate about them, but its
  status and "what the next session needs" (M38) are done. M38 and M39 are covered by
  `PROJECT_CONTEXT_UPDATE_12.md`.
- `PROJECT_CONTEXT_UPDATE_12.md`: M38 and M39 - still accurate about them, but its status and "what the next
  session needs" are done. M40 to M43 are covered by `PROJECT_CONTEXT_UPDATE_13.md`.
- `PROJECT_CONTEXT_UPDATE_13.md`: M40 to M43 - still accurate about them, but its status and "what the next
  session needs" (start M44) are done. M44 is covered by `PROJECT_CONTEXT_UPDATE_14.md`.
