# M36 — live verification checklist

> **CLOSED 2026-12-05, after Sejal's live run: 7 of 13 boxes ticked** (H3, H4b, H5, H5b, H5c,
> H6, H10). The six still open were run by guarded scripts on the real app, not watched by a
> person: H1, H2, H4 (Sejal's own H4 failed and was fixed; its re-watch, H4b, is ticked), H7, H8
> and H9. The close-out record is in `spec.md` §9, M36.
>
> A ticked box means **a person at the keyboard saw or heard it**. No test, eval or script earns
> a tick here. An open box means *not seen by a person*, not *failing*.
>
> M36 lets the app see the screen and answer questions about it. `spec.md` §2 ("Added after v0
> (M36)") and §9 (M36) have the design.
> - **A screenshot** of the display under the mouse pointer goes with each instruction, unless
>   **Let it see my screen when I ask** is off in Settings. It is never saved.
> - **A question with no tool to run is answered** in a sentence or two, shown and spoken.
> - **"Where" questions point** with an arrow and a box, and say what the thing is.
> - **Follow-ups** see up to three recent turns from the last 10 minutes.
>
> **How results are marked** (same convention as the earlier checklists in `docs/`):
>
> - `[x]` **Human-verified**: a person saw, heard or did it.
> - `[ ]` **Not yet watched**, including everything that only a test or a script has shown.
>
> **Nothing here sends a message or files anything.** H7 opens a Slack confirm dialog, which you
> **Cancel**. Every other check only asks questions.

Run `npm run dev` (clear `ELECTRON_RUN_AS_NODE` first). Restart it after pulling. Have voice
output set up for H2 and H3 if you can; the checks still work without it, by reading.

For each check, also note the `[main]` line in the terminal: it ends with `screen: N KB` when a
picture went with the instruction, or `screen: none` when it did not.

## Already shown by machines (not ticks)

- `npm test`: 4163 passed, 112 skipped (after 8ed200a). Typecheck and build clean.
- `scripts/screen-talk-recon.cjs` 10/10: a real capture is a JPEG, long edge 1280, ~85 KB, in
  ~300 ms; a window protected with the shipped helper is absent from it, including after a hide
  and re-show; the request body carries exactly one image.
- `scripts/look-recon.cjs` 37/37, with the arrow in both corners, light and dark.
- The screen-talk eval (`tests/eval/screenTalk.eval.test.ts`, 7 cases x 5, gpt-5-mini, run
  2026-12-04): **35 of 35**. "Where do I change the font?" became `pointAt` with an explanation
  every time. Two things to listen for live: **follow-up answers came back long** (multi-option
  lists, not 1–3 sentences), and **calls took about 4–10 s**.

## Human-only

- [ ] **H1. An error dialog.** Open Notepad, type something, and try to save it into
      `C:\Windows\System32` so Windows shows an access-denied dialog. With the dialog showing,
      press the hotkey and ask **"what's this error?"**.
      Expect: a one-to-three-sentence answer that names the problem (no permission to save
      there) and suggests saving somewhere else. No tool narration, no "I did…". `[main]` shows
      `screen: N KB`.

- [ ] **H2. A chart or a page.** Open any page with a chart or a table (a stock chart, a GitHub
      insights page). Ask **"what does this chart say?"**, then something about a web page's
      text (**"what's this page about?"**). Do it once with some text copied (Ctrl+C a sentence
      anywhere first).
      Expect: answers drawn from what is on screen, spoken as well as shown. With text copied,
      the clipboard is still exactly that text afterwards (paste it somewhere to check): a
      question about the screen never rewrites it.

- [x] **H3. Where is it, with an arrow.** In Notepad (or Word), ask **"where do I change the
      font?"**.
      Expect: an arrow drawn in from the roomier side to a box around a control, the label at
      the arrow's tail, and a spoken line about THAT control before "Pointing at …". The arrow's
      tip does not cover the control. It stays about 15 seconds. In Windows 11 Notepad there is
      no Format menu (the font is under "More options", the ⋯ button), so the right answer is
      More options. Check that the explanation never names a control that is not there, and
      write down which control it picked: the scripted re-run picked View. "I couldn't find …"
      is a safe answer too.

- [ ] **H4. A follow-up.** Right after H1 or H3, ask **"and how do I fix it?"** (or "what's the
      other option?").
      Expect: an answer that clearly knows what the previous question was about. Note how long
      it is when spoken: the eval's follow-up answers were lists, not one to three sentences.

- [x] **H5. The toggle off.** In Settings, turn off **Let it see my screen when I ask**. Ask
      **"what's this error?"** with the dialog from H1 showing.
      Expect: `[main]` shows `screen: none`, and the answer does not describe the dialog (it may
      say it cannot see the screen). Turn the setting back on afterwards.

- [x] **H6. The app's own windows are not in the picture.** Start a screen share or a recording
      that shows the whole screen (Teams, Zoom, Xbox Game Bar's capture, or OBS's display
      capture). Open the command bar, let the pill show a job, and run H3 so the arrow shows.
      Expect: none of the three is visible in the shared or recorded picture, while you can see
      them on your own screen. Before M36 all three were visible.

- [ ] **H7. A send is unchanged.** Ask **"send hello to #social on Slack"**.
      Expect: the same confirm dialog as before M36, showing the exact text and the channel.
      Press **Cancel**. Nothing is sent.

- [ ] **H8. A plain question with nothing on screen.** On an empty desktop, ask **"what's the
      capital of France?"**.
      Expect: "Paris", shown and spoken. Before M36 this was refused.

- [ ] **H9. A waiting job and an approval question** (added after the jobStatus follow-up).
      1. Ask **"send hello to #social on Slack"**, and click outside the bar before the dialog
         opens, so the job waits (the pill turns amber).
      2. Copy the line *"Release notes draft needs a second pair of eyes before Friday."*
      3. Ask **"has anything asked for my OK?"**.
      Expect: either the jobs answer, or a typed answer that begins **"1 job is waiting for you.
      Open the status pill to answer."**, shown and spoken first. Never only an answer about
      the copied line. Afterwards, cancel the waiting send from the pill.

## Results

**2026-12-04 evening, Sejal at the keyboard** (rows from `action_log`, 18:27–18:31 UTC):

| Check | What happened |
|---|---|
| H3 "where do i change the font", asked three times | **Pointed at "Settings"** (top right of Notepad) every time, with "That is the Settings button — open it to find font and appearance options". The right control for Windows 11 Notepad. **Ticked.** |
| H4 "what are the other options", 36 s after H3 | **Failed: answered about the clipboard**, not the font question. The clipboard held `"idleCompaction": false`, and the answer was "…looks like a boolean so the other value would be true". See the finding below. |
| A spoken first try | Heard as "Bear de la Tuesday Fund." The model asked what that meant. A transcription miss, not counted against any check. |
| H6 (partly) | A screenshot taken while the bar was up **did not show the bar**; it was there again on screen afterwards. That is the protection H6 checks, seen for the bar in an ordinary screenshot. The pill and the arrow, and a screen share, are not yet seen, so H6 stays open. |
| H5, H6 (screen share) | Not done: the steps were unclear. They are reworded below. |

**Finding: a follow-up with no pronoun loses to the clipboard.** "What are the other options" names
nothing, and the model used the copied text instead of the previous turn. Two likely causes, not yet
measured:
- `renderPreviousTurn` (`core/llm/prompt.ts`) still labels the previous turn **"for resolving
  corrections/pronouns only — otherwise ignore"**. That label was written before M36 added
  follow-ups. The system prompt and the earlier-turns label both allow follow-up questions; this
  label does not.
- The clipboard text looked like a setting with options of its own.

H4's own example, "and how do I fix it?", has a pronoun ("it"), which is why the eval and the
scripted runs passed.

**Measured 2026-12-05 (paid eval, gpt-5-mini, 3 trials a case, about $0.037 in all).** Her rows
705-707 and clipboard were transcribed into `tests/eval/screenTalk.eval.test.ts` (group
"follow-up").
- **With the previous turn alone, the miss did not reproduce:** 3/3 answered about the font and
  Settings.
- **It reproduced only once the eval also sent the two earlier turns the app sends** (rows 705
  and 706): 2/3 on today's prompt. An eval without them could not see this failure. It now sends
  them.
- **The label is not the cause.** With the label reworded to allow follow-up questions, the
  whole case scored 1/3 (noise at three trials, and no gain). The pronoun-free case and the
  held-out case stayed 3/3. Both controls stayed 3/3: an explicit "rewrite this more formally"
  still rewrote, and "capital of France" was answered without fonts. **The change was reverted.**
  `prompt.ts` keeps a comment that records the measurement.
- **Fixed (2026-12-05).** When the copied text is exactly what it was at the previous request,
  the request now says so: "not copied since the previous request". The planner knows this from a
  hash it keeps in memory. Measured on the whole live case:
  - **6/6 with the change, against 2/6 before.**
  - Every control stayed 3/3, including "rewrite this more politely" right after summarizing the
    same unchanged text.
  - The details are in spec §9 M36. Live, it is H4b below.

- [x] **H4b. A follow-up with old copied text.**
  1. Copy a short line that looks like a setting, e.g. `"idleCompaction": false`.
  2. With Notepad in front, press the hotkey and ask **"where do I change the font?"**. Ask it
     again once it has pointed.
  3. Press the hotkey and ask **"what are the other options"**.
  4. **Expect** an answer about Notepad's font or settings. It must not be about the copied line
     ("the other value would be true").
  5. **Control:** press the hotkey and say **"rewrite this more formally"**. Expect it to rewrite
     the copied line, so the copied text is still used when asked for.

**Sejal's results, 2026-12-05 (from her words, her action log rows 710-713 and her terminal):**

| Check | What happened |
|---|---|
| H6 | "Worked right": the bar, the arrow and the pill were not in the shared or recorded picture. **Ticked.** |
| H10 | "Worked right". Her terminal shows `instruction hotkey refocused the recording bar`. **Ticked.** |
| H4b | Both steps went right: "what are the other options" got Notepad's settings and font options (row 712), and "rewrite this more formally" rewrote the copied line (713). **Not ticked:** her app was started at 23:55 and its build does not contain the fix (`e8553ca`, 01:23). It was the old code, which also got this right about 1 time in 3, so it says nothing about the fix. Run it again after restarting the app. |
| H5 | **Not reached: the bar stayed on top of Settings.** See the finding below. |

**Finding: the gear does not stop a recording, so the bar covers Settings and keeps listening.**
- **What happened:**
  - The hotkey opens the bar *and starts listening*.
  - The gear (`CommandBar.tsx`) only asks main to open Settings (`commandbar:open-settings`). It
    does not stop the capture.
  - A recording bar is pinned against blur (`WindowsShell.pinnedAgainstBlur`). So when Settings
    takes focus, the bar stays up, always on top, over it, with the microphone still live.
  - Her terminal shows the sequence: `instruction hotkey accepted`, then the gear, then
    `instruction hotkey refocused the recording bar` on the next press.
  - Nothing was sent: held audio goes only on Enter. The 90 s cap ends the recording.
- **Why no test caught it:** the M35 gear test types into the box first. That stops the capture,
  so the bar was never recording when the gear was clicked.
- **Fixed (2026-12-05, plan approved by Sejal).** The gear now ends the bar's own capture first,
  exactly as Escape does: the listening stops, nothing is transcribed or run, and the bar hides.
  Then Settings opens, in front. The terminal says `[main] settings gear ended the recording
  capture`. The details are in spec §9 M36. No workaround is needed: H5's steps below work as
  written, after the app is restarted.

**Sejal's results, 2026-12-05, after restarting the app on `7c6742c`:**
- **H4b ticked.** In her terminal, "what are the other options" (asked after two font
  questions, with `"idleCompaction": false` copied) was answered with Notepad's settings: font,
  theme, zoom, word wrap and the rest. "rewrite this more formally" then rewrote the copied line.
  The fixed build was running.
- **The gear fix, seen live.** Her terminal shows `[main] settings gear ended the recording
  capture` after a hotkey press and the gear.
- **H5 not finished.** She could not find the screen setting. It is in the Privacy section, near
  the bottom of Settings, below the fold. H5's step 2 now says where.

- **H5 ticked, with a finding.** The toggle went off (`[settings] screenshot with each
  instruction: off`). "what's on my screen" then went with `screen: none`, so no picture was sent,
  and the answer did not describe any window. That is what H5 checks.
- **Finding: with the screen off, a screen question is answered from the clipboard as if it were
  the screen.** The answer was "You have a single line of JSON-like text selected:
  `"idleCompaction": false` …".
  - **Why:** with no screenshot, the request says nothing about the screen. The prompt omits
    `SCREENSHOT_LINE` and adds nothing in its place. Meanwhile the clipboard is labelled
    "Selected text", so the model took it for what is in front of her.
  - **The harm:** nothing was edited (`rewritesForAScreenQuestion` guards only with a picture,
    and this was an answer). But it suggests the app saw her screen, or that the copied text is
    on it. Neither is true.
  - **Fixed (2026-12-05, plan approved by Sejal).** With the setting off, the request now says
    so: "No screenshot is attached: the user has turned off "Let it see my screen" in Settings, so
    you cannot see their screen". The terminal line says `screen: off`. Measured on the real
    model:
    - "what's on my screen": **0/3 before, 5/6 after**;
    - "rewrite this", "summarize this" and "capital of France": 3/3 each.
    - **Still weak:** "what am I looking at right now?" scored 1/3. Two answers described the
      copied line as "that line". See spec §9 M36.
  - [x] **H5b. Screen off, asked about.** *Ticked 2026-12-05 from Sejal's run on `494fef8`. The
    terminal showed `screen: off`. The answer was "I can't see your screen — permission to view
    it is turned off. Your clipboard contains: …", with the copied text named as the clipboard.
    "rewrite this more formally" then rewrote it, and the setting was turned back on.*
    1. Turn **Let it see my screen when I ask** off (Settings, Privacy).
    2. With something copied, ask **"what's on my screen"**.
    3. **Expect:** "I can't see your screen" or that the setting is off, and the terminal's line
       ends `screen: off]`. The copied text may be mentioned as the clipboard, never as what is on
       screen.
    4. **Control:** "rewrite this more formally" still rewrites the copied text.
    5. Turn the setting back on.
  - **Finding from H5b (Sejal, 2026-12-05):** the answer named the clipboard's contents. Her
    rule: *when I ask what's on my screen, it should not contain what's in the clipboard.*
  - **Fixed (2026-12-05, plan approved by Sejal).** With the setting off, a question that names
    the screen ("screen", "display", "monitor", "looking at", "in front of me") is sent **without
    the clipboard**. The model cannot quote what it never had. Measured on the real model: "what's
    on my screen" 6/6, "what am I looking at right now?" 3/3, with no clipboard words in any
    answer. See spec §9 M36.
  - [x] **H5c. Screen off, the clipboard not quoted.** *Ticked 2026-12-05 from Sejal's run on
    `7403531` (app restarted). The terminal showed `clipboard: withheld (screen question, screen
    off); screen: off`. The answer was "I can't see your screen — screen access is turned off …",
    with nothing from the clipboard. "rewrite this more formally" then rewrote it (`clipboard:
    281 chars`), and the setting was turned back on.* Restart the app first (the fix is in a new
    build).
    1. Turn **Let it see my screen when I ask** off (Settings, Privacy).
    2. Copy some text, then ask **"what's on my screen"**.
    3. **Expect:** "I can't see your screen" (or that the setting is off), with **nothing from
       what you copied**. The terminal's `[main]` line says
       `clipboard: withheld (screen question, screen off)` and `screen: off`.
    4. **Control:** "rewrite this more formally" still rewrites the copied text, and the terminal
       says `clipboard: N chars`.
    5. Turn the setting back on.

**H5 and H6, in plainer steps:**
- **H5. Screen off.**
  1. Press the hotkey, then click the gear in the bar to open Settings.
  2. **Scroll down** past "Gmail and Notion" to the **Privacy** heading. The second checkbox
     there is **Let it see my screen when I ask**. Turn it off, and close Settings. (The
     terminal should then say `screen OFF`.)
  3. Open any window with something readable in it (an error dialog, or this checklist), and
     ask **"what's on my screen?"**.

  Expect, at step 1: the bar closes and Settings comes up in front, with the listening stopped.
  The terminal shows `[main] settings gear ended the recording capture`.
  Expect, at step 3: the terminal's `[main]` line ends with `screen: none`, and the answer does
  not describe the window. It may say it cannot see the screen. Turn the setting back on.
- **H6. The app is not in a shared screen.**
  1. Start sharing your whole screen in a call (Google Meet, Zoom or Teams; a call with only
     yourself is fine), or start a screen recording (Win+Alt+R records with Xbox Game Bar).
  2. Open the bar with the hotkey, then ask "where do I change the font?" in Notepad so the
     arrow shows.
  3. Look at the shared or recorded picture.

  Expect: the bar, the arrow and the status pill are **missing from the picture**, while you
  can see them on your own screen. This is the same thing you saw with the screenshot, checked
  for all three windows.

**2026-12-04, a scripted attempt by Claude, stopped before H1.** It drove the desktop with
simulated keys (SendKeys), which go to whatever window has focus. Notepad opened behind the window
in front, and the setup text went into that window instead. Nothing was asked of the app, no box
is ticked. One finding before it stopped: the startup line still said "no screenshot is taken".
It now prints a separate `[main] screen ON/off` line.

**2026-12-04, a second scripted run by Claude, asked for by Sejal, with a guard.** Before every
key, the script checked which process owned the foreground window and stopped, sending nothing,
if it was not the expected one (it stopped once, correctly). The real app (`npm run dev`,
gpt-5-mini), the real hotkey, typed questions, results read from the `[main]` lines. **No box is
ticked**: nothing was heard, and the arrow cannot be seen in a capture (the overlay is excluded,
as it should be). What the machine saw:

| Check | Result |
|---|---|
| H1 error dialog (Notepad, "You don't have permission to save in this location") | **answered** correctly, `screen: 77 KB`, no tool |
| H4 follow-up "and how do I fix it?" | **answered** from the previous turn; a long bulleted list, as the eval showed |
| H3 "where do I change the font?" (Windows 11 Notepad) | **wrong explanation**: `say` was "Click the Format menu…"; this Notepad has no Format menu (font is in Settings). The chooser found nothing and the fixed sentence said so, so no wrong pointer |
| H3b "where are the settings?" | **pointed** at "More options"; `say` hedged "the gear icon or the three-dot menu" |
| H2 "what does this chart say?" (Edge, a bar chart), clipboard holding 106 chars | **ran `rewrite` on the clipboard** and replaced it with the rewrite. Restored from Windows clipboard history |
| H2 again, clipboard empty | **answered** from the chart (title, the rise, the week-9 note; "from near zero" is wrong) |
| H8 "what's 15 percent of 240?" | **answered** "36" |
| H6 (partial) | with the bar in front and focused (window 480,24–1440,984 on 1920x1080), a full-screen GDI capture does not show it. A screen-sharing app was not tried |
| H5, H7 | not run: the Settings toggle and a Slack dialog are left to a person |

**Findings, for M36 to fix before ticking** (1 and 2 are fixed; see the third run below):
1. **`say` is written before the controls are read**, so it describes what the model expects
   rather than what is there (a Format menu that this Notepad does not have). The eval missed
   it because its fixture draws the older Notepad, with a Format menu: an eval that does not see
   what the app sees (CLAUDE.md, M19).
2. **"this" plus a non-empty clipboard can pick a clipboard tool over the screen.** "What does
   this chart say?" became `rewrite`, which is `reversible`, unnarrated, and overwrites the
   clipboard (the M28 shape). "What's this error?" with the same clipboard was answered, so it
   depends on the phrase. One trial each: measure it in the eval with a clipboard fixture.
3. **Follow-up answers are long** (confirmed live).

**2026-12-04, after the fixes for findings 1 and 2 (spec §9 M36), a third guarded scripted run.**
No box is ticked.

| Check | Result |
|---|---|
| H2 "what does this chart say?", clipboard holding 106 chars | **answered** from the chart (`screen: 83 KB`); the clipboard was unchanged |
| H3 "where do I change the font?" (Windows 11 Notepad) | **pointed at "View"**, explained by the chooser: "That is the View menu — click it to find display and zoom options…". The sentence now matches the control pointed at, but the font is under More options. A knowledge limit, left for a person to judge |

Notepad's unsaved tab and the clipboard were left as they were.

**2026-12-04, a fourth guarded scripted run, asked for by Sejal, after the jobStatus follow-up
(8ed200a).** The same guard: before every key, the script checked which process owned the
foreground window, and stopped with nothing sent if it was the wrong one (it stopped twice,
correctly, in H4). The setup:
- the real app (`npm run dev`, gpt-5-mini, Slack in bot mode);
- typed questions, with results read from the `[main]` lines;
- the chart page in a private Edge window that the script opened and closed;
- the clipboard saved first and restored at the end.

**No box is ticked**: nothing was heard, and the arrow and pill are left out of captures by design.

| Check | Result |
|---|---|
| H1 "what's this error?" (Notepad's access-denied dialog) | **answered**: quoted the dialog, gave the cause (System32 needs admin rights) and the fix. `screen: 85 KB`, no tool |
| H4 "and how do I fix it?" | **answered** as a follow-up to H1. Long again (a bulleted list), and it suggested `takeown`/`icacls` on a System32 file, with a warning |
| H3 "where do I change the font?" (Windows 11 Notepad) | **pointed at "View"** again, explained by the chooser ("open it to find font or text size settings"). The same knowledge limit as the third run |
| H2 "what does this chart say?", 105 chars on the clipboard | **answered** from the chart; the clipboard was unchanged |
| H2 "what's this page about?" | **answered**, describing Notepad, the dashboard, and "a small assistant input overlay". That overlay was most likely Notepad's Alt key hints (the driver taps Alt) or the Claude window's input box. The bar was absent from a full-screen capture, but the app's own picture is not kept, so this cannot be proved |
| H8 "what's the capital of France?" | **answered** "The capital of France is Paris." |
| H7 "send hello to #social on Slack" | the dialog read **"Send to #social?" / "hello"**, with Send and Cancel. Cancelled twice, with **nothing sent** (`cancelled` both times). First by pressing the Cancel button found by name: an Escape sent right after the driver's Alt tap did nothing. Then by **Escape alone** with the dialog in front: it closed. Escape works; the Alt tap was the script's fault |
| H9 a waiting job and "has anything asked for my OK?", the "second pair of eyes" line copied | **as designed**: the job went to the pill on an outside click (`detached by outside-click`) and no dialog opened. The question got `[reply: model answer + jobs line]`: "1 job is waiting for you. Open the status pill to answer." first, then the model's answer about the screen. The pill's buttons are not exposed to UI Automation and the pill is not in captures, so the waiting send was **left by stopping the app**. It can only show as interrupted and never runs without an approval |
| H5, H6 | not run: the Settings toggle and a screen-sharing app are left to a person |

**A new finding: a recording bar that loses focus cannot be reached with the hotkey.** In H4's
first try, the hotkey was accepted but focus went straight back to Notepad (most likely Windows
handing activation to its open modal dialog). The next press was refused: "instruction hotkey
ignored - voice is recording". "No bar on screen" was a misreading: the bar is kept out of
captures, so a screenshot could never show it.

Reproduced deterministically the same evening (no model call, keys guarded):
1. Open the bar with the hotkey, so it is focused and recording.
2. Move focus to Notepad. The bar **stays visible and keeps recording**, because a recording
   bar is pinned against blur.
3. Press the hotkey: refused, "voice is recording". Again at 30 s: refused.
4. After the 90 s cap, press it again: refused, **"voice is stopped"**. The held audio waits
   for Enter in a bar that has no focus.
5. Only Escape (the bar's global shortcut while it is visible) or a click on the bar ends it.

The cause is the M32 guard in `instructionHotkey.ts` (1a): it ignores **every** press while
voice is capturing, to stop a second press from resetting the capture. That is right while the
bar has focus, and wrong when it does not, because the press is then the user's only way back.

Eleven tries at the exact H4 sequence (with and without Notepad's dialogs, with and without a
spoken answer) did not make press 1 lose focus again, so what took focus that once is not
pinned down. The trap after it is.

**Fixed (spec §9 M36).** A press during a capture now gives an unfocused bar the keyboard back,
without resetting anything. The guarded script, rerun on the fixed app, logged "instruction
hotkey refocused the recording bar", and the bar was in front.

- [x] **H10. Back into a listening bar** (added with the fix).
      1. Press the hotkey; the bar opens and listens.
      2. Click into another window. The bar stays up, still listening.
      3. Press the hotkey again.
      Expect: the bar takes the keyboard back, with the listening indicator still on. Say
      something and press Enter: it runs once, with all of what you said. Escape in step 3's
      place should close the bar and run nothing.

Also note: the screenshots sent during H1 and H4 included the Save-as dialog's Desktop file list,
so file names on the Desktop went to the model. That is the feature working as disclosed, and a
reason to remember that a dialog can show more than the question is about.

Write what you saw under each check, especially anything that was answered when it should have
pointed, pointed at the wrong thing, or described something not on screen.
