# M39 — the notch: design and build plan

**Approved by Sejal 2026-12-08** (plan mode, after a design review of every visual and a
three-part tour). This file is M39's build order: anything added later is folded in here
(CLAUDE.md, "Scope added mid-milestone"). Progress and results are recorded in spec.md §9 M39.

**Changed after live pass 1 (M39i, 2026-12-09, Sejal's calls; spec.md §9 M39i).** Part A below
is the design as approved on 2026-12-08, kept as it was; where M39i changed it, M39i wins:
- the notch's width follows its content (no fixed width per state); a long question wraps;
- no light sheet: a long answer rolls inside the notch, three lines, the last faded, a click
  opens it in place; no "Read all";
- no bottom anchor and no floating shape: the island stays at the top and folds to one row
  over the pointer's box;
- pointing's "checking" line is the pointer icon, not words, and is not spoken;
- the gear shows only while the pointer is over the notch, in every state but dictation and an
  ask;
- the pointer's box hugs the word or glyph where UI Automation has it.

## Context

Sejal asked (2026-12-08) for the command-bar island to become a MacBook-style notch, for the
bottom-right status pill to fold into it, for the native confirm dialog to become the app's own
window, for the pointer to fly out of the notch and trace a box, and for Settings to become a
"Voice Agent" window with History in it. Every visual was agreed from mockups, one item at a
time, and then re-checked in a three-part tour. Part A below is the agreed design, the spec this
build must match. Part B is how to build it.

Code read for this plan (2026-12-08):
- **The island:** `main.ts` createCommandBar, `core/island.ts`, `main/islandPlacement.ts` and
  `CommandBar.tsx`. The island is the only window that records and plays sound, so it is never
  recreated.
- **The pill:** `core/jobs/pill.ts`, `pillView.ts`, `PillController` and `PillWindow`.
- **The confirm:** `WindowsShell.presentConfirm` (`dialog.showMessageBox`) and `ConfirmBroker`.
  Detached confirms are parented to the pill.
- **Settings and history:** `SettingsWindow`, `Settings.tsx`, `settingsForm.ts`,
  `settingsHandlers.ts`, `JobStore.listHistory`, `HistoryThread.tsx` and `clearHistory.ts`.
- **The pointer:** `PointerOverlay`, `markerLifecycle`, `overlay.html`, `arrow.ts` and
  `markerPlacement.ts`.
- **Speech:** `SpeechSession` (a caption per sentence; each clip's length known in main through
  `wavDurationMs`) and the recorder's `level()` (in the renderer).

### Things the code does differently from the mockups, and how this plan settles them
1. **The confirm question keeps its full truthful wording.** The mockup showed only "Send to
   #standup?". Today's `confirmSummary` says "Send to #x via your Slack webhook?" and, when it
   applies, the note about where a webhook really posts. M21's rule (show what will actually
   happen) is a non-negotiable, so that text stays word for word. The design's "no subtitle"
   still holds: nothing is added beside it.
2. **"Cancelled. Nothing was sent." is a new string.** It is used only where it is true:
   - one-step sends: "Cancelled. Nothing was sent.";
   - creates: "Cancelled. Nothing was created.";
   - inside a chain, whose earlier steps may have done things: today's "You didn't approve that,
     so I stopped there." stays.

   The wording follows the tool's risk tier, decided in core, never by a model (M21: say which
   phase).
3. **"Open" on a finished job is new.** Today a result shows only inside the pill row. Open
   shows the job's answer in the notch, as an answer, and marks it seen.
4. **Three small calls of mine (Sejal can overrule at approval):**
   - The chime's mute moves to a bell icon in the job list's header. Sounds stay as today.
   - A running job's row shows a spinner. Its × cancels it, as today's Cancel does.
   - "Ask again" in History opens the notch with the question filled in. Enter runs it; it does
     not run by itself.
5. **The bottom-anchored island (notepad-font F3/F4) is drawn as a floating rounded shape,** with
   no shoulders, because a notch only makes sense against the top edge.
6. **The design's "window stays at its largest size" note is replaced.** M38 measured resizing a
   shown window as clean (the new size drawn in 20–36 ms, no flash). The window takes the union
   of the old and new shapes at the start of a change and the final shape at the end, so a click
   outside the notch still reaches the app beneath without a new click-through mechanism. The
   recon (M39a) confirms this before anything is built on it. *(M39a: confirmed, for the width
   and the height, by `notch-width-recon.cjs`. See below.)*

### What M39a's recon changed in this plan (2026-12-08)
The numbers are in spec §9 M39a. Each change is folded into its slice below.
1. **The island window is exactly as wide and tall as the shape and its shoulders**, centred:
   grown (both ways) before a shape grows, shrunk after a shape shrinks, the shape centred in the
   window by CSS. Clean in 6 of 6 each way, for height (`notch-recon`) and for width
   (`notch-width-recon`): no frame showed the notch moved or a new area unpainted. The check was
   shown able to fail: a page with the shape pinned to the window's left edge was caught at once.
   *(The first run kept the width fixed at 588 DIP, from a guess that a width change would make
   the notch jump. Measured, it does not; Sejal asked for the measurement, 2026-12-08.)*
   **Reversed 2026-12-13 (M41 F1):** it does jump, for a frame, about every other change. The
   window is fixed again and its outline (`setShape`) follows the shape. See spec §9 M41 F1.
2. **A transparent pixel inside the window still takes the click** (Windows reports the app's
   window there). That is why change 1 matters: with the window fitted to the shape, only the
   corners beside the shoulder curves (14 DIP square) are transparent and still the app's; a point
   4 DIP beside the window is the app beneath. The jobs notch window is sized to its shape the
   same way.
3. **The confirm window is owned by the island** (`parent`), shown last, and raised again
   (`moveTop`) after any jobs-notch or pointer-overlay show while it is up. The pointer marker is
   cleared when a confirm opens. Without the owner, a re-shown island covered it (0 of 9 points
   clear); with it, 9 of 9, also with the island hidden. A jobs notch shown after it covered part of
   it (3 of 9) until it was raised again.
4. **The jobs notch is never hidden for the island: it stays up underneath it.** A shown
   transparent window fades in over about 150 ms; hiding is immediate. Every order that hid one
   window as the other was shown let the desktop show through (6 of 6), and waiting for the fade
   left the island up 250 ms after it was dismissed. Left up instead:
   - opening the island over it: a cross-fade between two black shapes, no gap (0 of 6);
   - closing the island: the jobs notch's current picture is there at once, also when its content
     changed while covered (0 of 6 with the change 1 s into a 3 s cover, 0 of 6 with it 30 ms
     before the island went). No old picture, no gap, no delay.

   Two rules come with it. **The island's smallest shape contains the jobs notch's compact shape**,
   or the jobs notch would show beside it (a test in core, over both size functions). And **an open
   job list folds when the island shows**, since it hangs below the notch and the island would
   cover only part of it.
5. **The Voice Agent window hides its title bar** (`titleBarStyle: 'hidden'` with
   `titleBarOverlay`, so Windows still draws the minimise, maximise and close buttons). Mica works
   on her build in light and dark, but the native title bar takes her accent colour and would sit
   as a blue band above the Mica.
6. **No change from the flight:** a fresh window per marker never showed the previous box (0 of 6)
   and drew nothing before release (0 of 6); frames held at 16.7 ms.

Not measured in M39a, and where each goes instead:
- the seam at 100 % and 125 % (her display is 150 %, and the scale was not changed on her PC):
  M39h's checklist;
- the confirm taking focus from the app in front, and Alt+F4 or a taskbar close cancelling (it
  needs keys or clicks): M39e's fake-window tests and its checklist;
- hover on a window that cannot take focus: already proven, since M23's pill reports hover.

---

## Part A — the agreed design (unchanged from the review; this is the spec)

### Notch island
- Solid black MacBook-style notch at the top centre; no glass on it. Drawn as ONE SVG path (body,
  rounded bottom corners, 14 px concave shoulders): never separate corner pieces (her screenshot
  showed a grey seam where pieces met).
- Typing: input, mic and gear only. No chips, no "Earlier", no screen eye.
- Listening → thinking: one row and one set of five bars at the right edge.
  - Listening: the bars follow the mic level in TEAL #2EE6C5, and the mic icon is teal.
  - Thinking: the same bars ease into a calm, regular VIOLET #A78BFA ripple. A violet light sweeps
    across the grey question (ear icon) and rolls on into the bars, about 1.7 s a cycle. There is
    no spinner and no "Thinking" word.
  - Speaking: the bars fade out.
- "What it heard" is the grey question line at the top of thinking and answer.
- Short answers (up to ~3 lines) sit inside the black notch. Longer ones use a light sheet under a
  slim notch (dark grey in dark mode), which scrolls; links open in the browser.
- Reading aloud: words light up as they are spoken and stay lit (grey to white in the notch,
  light grey to dark in the sheet). There is no sentence block and no separate caption line.
- Ask-back (amber), steps list, error (red), can't-do (grey), as in the mockups.
- 90 s stop: one amber line, "Stopped at 90 seconds · enter to run · esc to discard".
- Colour rule:
  - amber: needs you;
  - red: broke;
  - grey: can't do;
  - teal: listening;
  - violet: thinking;
  - green: dictation;
  - blue: everything else;
  - the pointer's own colour: #2B60E4.

### Background jobs (the pill is replaced)
- A compact notch shows while anything runs or waits: the job's app icon and a coloured status
  word (a spinner with a verb, amber "Needs your OK", blue "Answer ready", red "Didn't work",
  "+N"). The full label shows for 4 s after a change, then just the icon and a dot.
- A finished job peeks for 4 s, then folds away.
- Hovering opens the list:
  - "Clear all" sits at the top-left.
  - Each row has a Review or Open button. Pointing at that button slides it left and shows a ×
    that dismisses the row.
  - × on a waiting send cancels it ("Cancelled. Nothing was sent.").
  - Clear all removes finished and failed rows only, never a waiting send.

### Confirm dialog
- The app's own window, centred, with no title bar and no subtitle.
- It holds the service icon, the question, the exact text, and two equal filled buttons: Cancel,
  then the tool's own word.
- Cancel is the default; Enter with nothing focused, and Esc, both cancel. There is never a
  ring: Tab focus is style F (lift 2 px, a glow in the button's own colour, a top-light gradient).
  Style F applies to every focusable button in the app.
- While it is up, the notch says "Waiting for your OK". After: "Sending…" then "Sent to …", or
  the cancel wording above.

### Pointer
- Colour #2B60E4: cursor (white edge), traced box, ~14 % fill, glow, name tag (white text) and the
  notch's "Pointing at …" dot.
- The cursor flies from the notch on a curve (~0.9 s, ease-out), then traces a snug box like a pen:
  3 px from the target, corners about 12 px, capped for small targets. A small ripple shows where
  it lands.
- It rests at the box's bottom-right corner with the tag on its tail.
- Timing: it flies and draws as the voice starts the sentence that names the target. With the
  voice off, it goes when the answer shows.
- Taskbar: the cursor is always upright, its tip rests on the box's right edge, and the tag sits
  above. The box is centred on the control with an equal gap on every side.
- Can't point: words only in the notch (grey question line with a pointer icon, today's
  sentences), with nothing drawn. When Pointing is off, a white "Turn on" button.

### Dictation (Ctrl+M)
- A slim notch with a green keyboard icon: "Dictating into <app>", the bars and an "Enter" hint.
- Then:
  - amber "10 seconds left";
  - "Writing down what you said…";
  - "Typing into <app>…";
  - "Typed N words into <app>" (the text is not repeated), then it folds away.
- Nothing heard: grey "Didn't catch that. Nothing was typed."
- Refused: red "Couldn't type into that window.", with a "Copy what you said" chip.

### "Not set up" replies
- The service's logo in its original colours, the fixed sentence, and a white button ("Set up";
  "Turn on" for Pointing).
- The button opens the Voice Agent window on the right page, with that card open and briefly lit.
- Google Calendar, which this version doesn't include: grey, with no button.
- First run with no key: "Add your OpenAI key to start", with an "Open settings" button.

### Voice Agent window (the gear)
- A sidebar with History, Accounts, Voice and privacy, Your data and Status. Mica on this window
  only; light and dark follow Windows.
- **History:**
  - a timeline;
  - long answers clamp to 3 lines with the third line fading out, and a click opens them;
  - actions are icons only (copy, ask again, delete); copy shows a green check for 1.5 s;
  - delete is instant, with a 5 s Undo;
  - an underline search beside the title: status words filter by tag, Ctrl+F focuses it, Esc
    clears it;
  - an empty state.
- **Accounts:**
  - one card per connection, Connected or Not set up;
  - each card has masked keys with an eye, Test, "Where do I get this?" and Save;
  - Slack has a Bot token / Webhook switch, and OpenAI's models sit in an Advanced fold;
  - a restart banner appears only after a save that needs it, and "Restart now" never wraps.
- **Voice and privacy:**
  - VOICE: the voice files and their download states;
  - HOW IT HEARS YOU: two choice cards;
  - WHAT IT CAN SEE: Pointing (moved here), "Let it see my screen" and "Include what I copied".
- **Your data:** Data folder, Export log (with its switch), Clear history… ("still waiting in the
  notch"), and Delete all my data (the only red card, today's words).
- **Status:** today's rows with dots and "Set up →", plus the hotkeys Windows actually granted.
- **Gmail and Notion card:** today's two buttons, sentences and warning, and its states. No Stop
  button.

### Motion and sounds
- "Smooth": an easy curve with no bounce, about 380 ms per change, with content cross-fading.
  "Quick" when Windows animations are off (`prefers-reduced-motion`).
- Sounds unchanged: only the needs-you chime.

---

## Part B — build plan

**Milestone M39 — the notch.** It is built in eight slices, each one run, tested and committed
before the next (CLAUDE.md). README.md and spec.md are updated in each slice's commit.
`/core` stays free of electron; MockShell comes first.

### Scope (spec §2, written in M39a's commit)
A new section, "Added after v0 (M39)", and an amended OUT entry for UI:
- **The pill window stays and becomes the compact notch** (same window count). Its job is wider:
  hover opens the list; rows offer Review, Open, × and Clear all; it holds the chime bell.
- **The confirm becomes the app's own window**, replacing `dialog.showMessageBox`. That is a new
  window kind, asked for. The gate rules are unchanged.
- **History moves from the island into the Voice Agent window** (the Settings window, renamed),
  with search, delete-one with Undo, copy and ask again. This reverses two of M38's "Still out"
  items, history search and a history surface outside the island. It is not a separate window.
- **Still out:** an always-visible idle notch, a second monitor, voice-answered confirms, and
  everything already out.
- CLAUDE.md's scope summary ("status pill (M23)") is updated to match.

### M39a — recon first (scripts only, read-only, no keys sent)
- `scripts/notch-recon.cjs`: a bar-like window drawing the notch SVG.
  - Union-then-shrink resizing while shown: count stale or black frames from the composed
    desktop. This decision 6 above rests on it.
  - `WindowFromPoint` beside a narrow notch must answer another process.
  - The shoulders must show no seam at 100 %, 125 % and 150 % scale, from a screenshot zoomed on
    the corners.
  - The tray must not move (R.1) with the notch at its tallest.
- `scripts/jobs-notch-recon.cjs`: the pill window, moved to the top centre at its compact size.
  - Hover enter and leave events must reach a `focusable:false` window.
  - Showing it and the island over each other: which is in front, and whether there is a flash.
- `scripts/own-confirm-recon.cjs`: a frameless, focusable, always-on-top confirm window.
  - It must be in front of the shown island, the jobs notch and the pointer overlay, at 9 of 9
    points (`confirm-zorder-recon`'s method).
  - It must take keyboard focus from a foreground app.
  - Closing it from the taskbar or with Alt+F4 must cancel.
- `scripts/mica-recon.cjs`: `backgroundMaterial: 'mica'` on her Windows build, with a
  transparent page background; light and dark pictures, looked at by Sejal.
- `scripts/flight-recon.cjs`: the overlay drawing the flight from the notch's screen point. The
  frame timing must hold, and taskbar finding 1.1's fresh-window rule must still hold (no stale
  picture).
- Each script's header says what it does. Results go into spec §9 M39a. Any finding that changes
  this plan is brought to Sejal before M39b.

### M39b — the notch shape and states (the island renderer)
- **Core (new, pure, tested):**
  - `core/notch/shape.ts`: `notchPath(w, h, r, shoulder)` and `floatingPath` (the bottom anchor);
    `notchSize(state, content)`, the width and height per state, with the clamp kept from
    `core/island.ts`.
  - `core/notch/look.ts`: `resultLook(outcome)` maps the run's outcome to answer, error, refusal,
    not-set-up, cant-point or first-run. Today the bar gets untyped text, so this replaces
    guessing from the text.
  - `core/notch/wordTiming.ts`: `wordSchedule(sentence, clipMs)`, the start time of each word by
    character share. `litWords(...)` maps the spoken sentence (`captionsFor`) to word ranges in
    the shown answer.
- **Main:**
  - `commandbar:echo` carries `{text, look, action?}`;
  - `commandbar:caption` carries `{text, clipMs}` (`SpeechSession` already knows `clipMs`);
  - a new `commandbar:steps` (plan preview plus each step's start and end, from `previewPlan` and
    the planner's step events);
  - `IslandPlacement` sizes the window to the shape and its shoulders, centred, in width and
    height: the union of the two shapes during a change, the final one after it (M39a change 1);
  - the first-run path shows the first-run look instead of `RUN_FAILED`.
- **Renderer:**
  - `CommandBar.tsx` is split into `Notch.tsx` (the SVG shape and the morph), `NotchStates.tsx`,
    `LongSheet.tsx`, `Bars.tsx` (five bars driven by `recorder.level()`, plus the thinking
    ripple and sweep) and `LitText.tsx`.
  - `theme.css` gains the notch colour tokens.
  - `HistoryThread` is removed from the island. Its tests move with the History page in M39g.
- **The not-set-up button:**
  - `setup.ts` keeps the fixed sentences without the "Open Settings (the gear in this bar)"
    clause;
  - the echo action is `{kind: 'open-settings', page, card}`;
  - logo SVGs are bundled from each brand's official artwork, and the download is asked first.
- **Tests:** `notchShape`, `resultLook` (each outcome), `wordTiming` (punctuation, 0 ms,
  unknown sentence), and `CommandBar.test.tsx` rewritten per state, including one long answer
  through the sheet.
- **Recons re-run:** `caption-recon` and `history-recon` (now the sheet), `look-recon` and
  `island-avoid-recon`.

### M39c — dictation in the notch
- `DictationSession` emits structured states (`dictating{app}`, `warning`, `transcribing`,
  `inserting{app}`, `typed{words, app}`, `nothing`, `refused{text}`) instead of free text.
- The app name comes from the captured window (the same source as today's title).
- Words are counted in core (`countWords`).
- "Copy what you said" writes the clipboard only on that click.
- **Tests:** `DictationSession.test.ts` (each state), `dictate.test.ts`, and the renderer states.

### M39d — background jobs in the compact notch (the pill replaced)
- `pill.ts`:
  - `pillBounds` becomes `jobsNotchBounds` (top centre), the window sized to the shape exactly,
    the list included when it is open (M39a change 2);
  - the label groups become one icon and one word for the most urgent job, plus "+N";
  - a 4 s full label, then the dot;
  - a 4 s peek for a finished job, then it folds away;
  - hover opens the list (click no longer needed).
- `isShown` is kept: Clear history still calls it (M38 F1).
- `actionsOf`:
  - waiting: `[review, cancel]`, with × meaning cancel;
  - running: `[cancel]` (×);
  - ended: `[open, dismiss]`;
  - `dismissAllTargets` is unchanged (finished, failed, expired, cancelled; never needs-you or
    interrupted).
- **Open** is a new `PillAction`. Main shows the job's result in the island as an answer, with
  `markSeen` and `acknowledge` after.
- **While the island is shown, the jobs notch stays up underneath it** (M39a change 4), covered,
  and the island carries "Waiting for your OK" when its own job waits. Nothing is hidden or
  delayed for the swap. An open job list folds when the island shows. A core test checks the
  island's smallest shape contains the jobs notch's compact shape. The detached confirm's owner
  moves to the confirm window itself (M39e).
- **Cancel wording:** `messages.ts` gains `CANCELLED_NOTHING_SENT` and `CANCELLED_NOTHING_CREATED`,
  chosen by the tool's tier and kind in core. Chains keep `DECLINED`.
- Wording that names the pill:
  - `statusAnswer.ts` "Open the status pill to answer." becomes "Open it from the notch at the
    top of the screen.";
  - `answerLead.ts`;
  - `CLEAR_HISTORY_CONFIRM` ("still waiting in the notch"), and its test.
- **Tests:** the pill suites re-justified, not just re-run (CLAUDE.md: a changed rule), with
  cases the old rule would fail (Open, hover-opens, Clear all skipping needs-you, × on a waiting
  job cancelling). Also `jobs.simulation.test.ts` and `render.test.ts`.
- **Recons:** `pill-*` re-pointed to the top centre; `pill-click-recon` is re-run only with
  Sejal's say (it sends clicks).
- **Built 2026-12-08 (spec.md §9 M39d), where it differs from the above:**
  - "A 4 s peek, then it folds away": the label folds to the dot after 4 s, but the notch stays
    until the job is seen. Folding it away would undo M26 (done stays until seen).
  - "Click no longer needed": a click still opens, and only opens. A toggle would close the
    list the hover had just opened.
  - The cancel wording is chosen in core from the tool's own confirm label ("Send…" or
    "Create…"), at both of the planner's stops; a chain keeps the general sentence.
  - `CLEAR_HISTORY_CONFIRM` says "still listed in the notch", not "still waiting": the jobs it
    keeps include finished ones the list still shows.
  - **Moved to M39e:** the island saying "Waiting for your OK" while its own job waits (that is
    the confirm's state), and the wording after a foreground job's dialog is declined.
  - **Added, found by recon:** the open list no longer grows to fill its window (it could never
    shrink to its rows), and Linear's and GitHub's white marks are inverted on the light list.

### M39e — the app's own confirm window, and focus style F
- `ConfirmPresenter` interface in main: `present({question, text, approveLabel, icon}) →
  Promise<boolean>`.
- `WindowsShell.presentConfirm` calls it instead of `dialog.showMessageBox`. `ConfirmBroker`
  (one at a time), the Escape handling and `afterConfirm` are unchanged.
- `ConfirmWindow`:
  - frameless, focusable and always on top, centred on the display under the cursor;
  - owned by the island (`parent`), shown last; the pointer marker is cleared when it opens; it is
    raised again (`moveTop`) after any jobs-notch or overlay show while it is up (M39a change 3);
  - a new one each time (no stale picture);
  - sandboxed with its own preload and the CSP;
  - it answers once, with the request's nonce, and only from its own webContents.
- **Fail-closed rules (each a test):**
  - close, crash, `render-process-gone`, unresponsive or a load failure all count as No;
  - a second answer is ignored;
  - another window's message is ignored;
  - Enter with nothing focused means Cancel, and so does Esc;
  - Tab order is Cancel, then the action.
- The label is `approveLabel()` (the tool's fixed string) and the text is the request's message,
  both set with `textContent`. The question and the text are split at the first blank line of
  `confirmSummary`. Nothing is dropped: a test checks that every character of the message is on
  the page.
- The icon comes from the tool's service, fixed in code (sendMessage Slack, sendReply Gmail,
  Linear, GitHub, Calendar, otherwise a neutral icon).
- The island stays shown, inactive, as "Waiting for your OK", instead of hiding. The blur rules
  are re-read so this does not detach or hide it (M25's lesson).
- **Focus style F:** a shared `.btn` and `:focus-visible` in `theme.css` (lift, glow from
  `--btn-glow`, a top-light gradient), with `outline: none` everywhere. It is used by every
  window's buttons.
- MockShell is unchanged in behaviour (`confirms[]`). The real presenter is tested through a fake
  window that fails the way a real one does (close mid-wait, a crash event: CLAUDE.md's failure
  shapes).
- **Recons:** `confirm-zorder-recon` and `pill-click-recon` re-run for the new window; Sejal looks
  at it.
- **Built 2026-12-08 (spec.md §9 M39e), where it differs from the above:**
  - A window that fails (crash, load failure, hang, never ready within 5 s) fails the run as an
    error, not as a No. Both approve nothing; an error does not tell her she cancelled a question
    she never saw. Closing it (Alt+F4) is still No. My call, for Sejal to overrule.
  - The detached confirm is owned by the island too, not by itself: owned by the island it was in
    front at 9 of 9 points with the island shown or hidden (`own-confirm-recon`). The "no status
    pill" refusal is gone with the pill owner.
  - The attached confirm still ends a question or capture open in the island, explicitly now
    (hiding the island used to do it).
  - The wording M39d moved here: a lone declined confirm now shows "Cancelled. Nothing was sent."
    (or "…created.", from the tool's label), shown and not spoken; a chain keeps its stop. Without
    it the island, no longer hidden for the dialog, had nothing to take it down after a Cancel.
  - The confirm-wait chain of `ConfirmBroker` is unchanged; `ConfirmOptions` gained `tool` (the
    registered name), which picks the icon and is never shown.
  - Recons: `look-recon` draws the window (four views, light and dark, 91/91) and the island's
    waiting state. `confirm-zorder-recon` and `pill-click-recon` were not re-run (they need her
    say); `own-confirm-recon` (M39a) is the measurement the window is built on.
  - **Known limit:** when the confirm closes, Windows activates its owner, the island, if it is
    on screen; on the voice path that can take the keyboard from the app she was in.

### M39f — the pointer: flight, trace, tag, timed to speech
- **Core:**
  - `core/screen/flight.ts`: `flightPath(start, box)` (a quadratic curve), `tracePath(box, k)`
    (a rounded rect starting at the right edge), `restPoint(box, mode)` (corner or edge),
    `tagPlacement(rest, box, view, mode)` (on the cursor tail, or above the box at the bottom
    edge, kept inside the view).
  - `markerFootprint` is rewritten from these, so the island's `avoid()` still keeps clear of
    what is drawn. `arrow.ts` and its tests are deleted.
- **The overlay page** (`overlay.html`, `marker.ts`): the cursor SVG, a stroke-dash trace synced
  to the cursor, the fill and glow after, the ripple and the tag, all in #2B60E4. With reduced
  motion it draws at once. Its params gain `sx, sy` (the notch's point, in window coordinates)
  and `mode`.
- **Timing:**
  - `PointerOverlay.point` opens the window hidden-ready and waits for `release()`.
  - Main calls release when the caption for the sentence naming the target starts
    (`pointingCue(captions, label)` in core picks the index), or when the answer shows with
    speech off or failed.
  - A 3 s fallback ends any wait, so a marker is never lost.
  - The 15 s dismiss starts at release.
- The bottom-anchored island draws `floatingPath`, and the flight starts from wherever the island
  is.
- **Tests:** `flight.test.ts` (the taskbar: tip on the right edge, tag above, an equal gap),
  `markerFootprint` re-justified, `pointingCue` (label in sentence 1, 2 or none), and
  `markerLifecycle` (release, fallback, clear before release).
- **Recons:** `overlay-flash-recon`, `overlay-tray-recon`, `island-avoid-recon` and
  `flight-recon`. A tray icon picture is zoomed to check the box is centred (taskbar lesson R.1).
- **Built 2026-12-08 (spec.md §9 M39f), where it differs from the above:**
  - The fallback restarts at the answer and after each sentence that does not name the target
    (its clip, then 3 s), not only at the point, so a long first sentence keeps the timing. A
    sentence heard before the answer is shown is ignored: it belongs to something said earlier.
  - "Names the target" is whole words, case and curly quotes ignored ("Preview" does not name
    "View").
  - Release is `executeJavaScript` of the page's own function, as `flight-recon` did it (no
    preload, no IPC); the release log line names why (`[main] pointer released: …`).
  - The island's "Pointing at" dot is a blue dot leading the answer while the marker is drawn,
    not a separate line: pointAt's sentence already says "Pointing at".
  - `PointerTarget.surface: "taskbar"` carries the mode; a window's control is the default.
  - Recons: `look-recon` draws the built page (107/107). `overlay-flash-recon`,
    `overlay-tray-recon` and `island-avoid-recon` were not re-run: they draw pages of their own and
    measure what M39f leaves unchanged. The tray-icon photo is M39h's.

### M39g — the Voice Agent window
- `SettingsWindow`:
  - titled "Voice Agent", `backgroundMaterial: 'mica'` with a transparent page background, about
    900×640;
  - the title bar hidden (`titleBarStyle: 'hidden'`, `titleBarOverlay` for the window buttons),
    so the accent-coloured bar does not sit above the Mica (M39a change 5);
  - `open({page, card})` deep-links over IPC `settings:navigate`.
- **Pages:** `Settings.tsx` is split into `pages/History.tsx`, `Accounts.tsx`, `VoicePrivacy.tsx`,
  `YourData.tsx` and `Status.tsx`, plus a `Sidebar`. Fields, validation and handlers are reused
  unchanged (`SECTIONS`, `validateChanges`, `createSettingsIpc`).
- **The Save footer goes:**
  - each card saves itself;
  - a save that needs a restart shows the banner (one line, `white-space: nowrap`, no-shrink
    button);
  - `featureStatus` detail text loses "below", and its links carry `{page, card}`.
- **Slack switch:** it shows the fields of the mode `slackMode` would pick. Switching shows the
  other set; saving one never deletes the other's key.
- **Status:** the hotkeys come from a late-bound getter (`main.ts` registers them after the
  Settings IPC).
- **History, in core and main:**
  - `JobStore.searchHistory({query, before})`: instruction and result `LIKE`, with status words
    mapped to states;
  - `deleteHistoryEntry(db, id)`: the job and its action-log rows, refused while `isShown` or
    live. It is the same rule as Clear history, by calling `clearHistory`'s own filter, not a
    copy (M38 F1);
  - Undo is a 5 s delay before the delete commits, held in main. Closing the window or quitting
    commits it;
  - a new `settings:history-page` channel (the Settings sender check; `history:page` stays
    bar-only and is removed with the thread);
  - "Ask again" sends `{instruction}` to the island, filled in, not run;
  - Copy writes the answer's shown text;
  - the follow-up mark ("follow-ups can use this") stays on entries, using `historyPage`'s rule.
- **Your data:** the red Delete card and today's `DELETE_CONFIRM` words. The dialog becomes the
  M39e window in its red variant, with Cancel as the default.
- **Tests:**
  - `settingsHandlers` (navigate, history page, delete and undo, the sender checks);
  - `searchHistory` against both stores, each with a fake as strict as SQLite's `LIKE` (CLAUDE.md:
    fakes no more lenient);
  - `deleteHistoryEntry` with a disk read-back, like `clearHistory`'s;
  - the renderer pages (clamp and fade, icons, copied check, search, Ctrl+F and Esc, empty).
- **Recons:** `look-recon` (every page, light and dark, Mica pictures) and `history-recon`
  pointed at the window.
- **Built 2026-12-08 (spec.md §9 M39g), where it differs from the above:**
  - "Ask again" and Copy send an entry ID, and main reads the instruction or answer from the
    store itself; both refuse an entry whose delete is waiting. Links in an answer go through
    `settings:open-link`, checked again with `isAllowedResultLink`.
  - The delete is checked at once by the same rule (a kept entry is refused with a sentence,
    nothing hidden), and again at the commit. The rule is one function, `keptFromDeletion`,
    shared with Clear history; the delete compacts the file afterwards, as Clear history does.
  - Deep links are pulled, not pushed: main holds the target and pings `settings:navigate`; the
    page takes it (`settings:take-target`), so one asked for while the page loads is not lost.
  - Clear history also moved to the app's confirm window (normal tone), beside Delete all (red).
  - The clipboard switch reads "Include what I copied"; "below" left the Status sentences and the
    disclosure ("in Voice and privacy").
  - The look recon found four things, all fixed: every answer faded (now only one three lines
    really cut), head-less cards padded twice, the pointing switch mid-row, and Linear's and
    GitHub's white marks invisible on light cards. Mica pictures need the window active, so
    `look-recon --mica` exists but was not run (it takes focus): M39h's checklist.
  - Recons: `look-recon` 137/137, `history-recon` 19/19.

### M39h — close-out (`/milestone-closeout M39`)
- Typecheck and `npm test`.
- Mutation pass, with the Edit tool, on every new rule:
  - the fail-closed confirm rules;
  - Enter with nothing focused cancelling;
  - the nonce check;
  - text completeness;
  - Clear all skipping needs-you;
  - Open marking seen;
  - × cancelling a waiting job;
  - `pointingCue`;
  - the release fallback;
  - word timing;
  - `resultLook`;
  - the delete rule calling `isShown`;
  - Undo committing on close;
  - the Settings sender check on history.
- `docs/M39-live-checklist.md` is written before the live pass. Every box names its proof log
  line. Boxes include each notch state, each dictation state, the jobs list hover, × and Clear
  all, the confirm by mouse, Tab and Enter and Esc, Alt+F4 cancelling, the pointer in a window
  and on a tray icon (centred), the Voice Agent pages, and Mica in light and dark.
- Stop for Sejal's live results. Only her report ticks a box.

### Files most touched
- **Island:** `src/main/main.ts`, `src/main/shell/WindowsShell.ts`, `src/main/islandPlacement.ts`,
  `src/core/island.ts`.
- **Notch renderer:** `src/renderer/CommandBar.tsx` (split), `src/renderer/styles.css`,
  `src/renderer/theme.css`.
- **Jobs and the pill:** `src/core/jobs/pill.ts`, `src/core/jobs/pillView.ts`,
  `src/main/pill/PillController.ts`, `src/main/pill/PillWindow.ts`, `src/renderer/pill/*`,
  `src/core/jobs/messages.ts`.
- **Confirm:** a new `src/main/confirm/ConfirmWindow.ts`, a new `src/renderer/confirm/*`, a new
  preload; `src/main/shell/ConfirmBroker.ts` is unchanged.
- **Pointer:** `src/main/screen/PointerOverlay.ts`, `markerLifecycle.ts`, `src/renderer/overlay.html`,
  `overlay/marker.ts`, `src/core/screen/markerPlacement.ts`, a new `src/core/screen/flight.ts`.
- **Speech and dictation:** `src/main/shell/SpeechSession.ts` (caption plus clipMs),
  `src/main/shell/DictationSession.ts`.
- **Setup:** `src/core/setup.ts` and the other "not set up" sentences, which become structured.
- **Voice Agent window:** `src/main/settings/*`, `src/renderer/settings/*`, `src/core/settingsForm.ts`.
- **History:** `src/core/jobs/JobStore.ts`, `src/core/memory/clearHistory.ts`.
- **Build:** `electron.vite.config.ts` (a confirm renderer input).

### Verification (end to end)
- `npm run typecheck` and `npm test` after every slice. The suite's count and file count are
  recorded in spec §9.
- Each slice's recon is run and its result written into spec §9. Recons that send keys or clicks
  are run only with Sejal's say.
- `npm run dev` (clear `ELECTRON_RUN_AS_NODE` first) after each slice for a look. Sejal watches the
  live checklist at close.
- No real-model evals unless she asks. Nothing creates, posts or sends automatically.
