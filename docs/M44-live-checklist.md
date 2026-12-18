# M44 live checklist: tasks ("Show me" and "Do it")

> **CLOSED 2026-12-18 with named gaps** (her call), after Sejal's live pass: sections 0 to 9, then re-watches R.1 to
> R.9, then 2.4, 4.4 and 5.4 again. **40 of 41 ticked**; re-watches 5 of 9 ticked (R.1, R.3, R.4, R.5, R.9).
> Named gaps (spec.md §9 M44):
> - **5.4 failed (F12):** a browser walkthrough of its own settings goes round between the menu button and the address
>   bar; the cause is measured (the menu is taller than her screen, so Settings is out of view); left for M45.
> - **R.2** stays open as written; its two failed parts (Calculator, delete) were watched passing in R.4 and R.5.
> - **R.6** failed (F11's first fix); the second fix was watched in R.7.
> - **R.7 and R.8:** their Notepad control (word wrap, also pressed with the island showing) was not run.
> - **F3:** on Realtime the eval still starts "search settings for mouse" as Show me about 1 in 3 (the safe way
>   round); live it was Do it 3 of 3.
> - **F5:** speech heard wrong ("Show me how to…" as "So, we have to…"), and once that acted when she asked to be
>   shown (word wrap, a harmless step through the same gates). Not fixed: a hearing fault, queued with the
>   transcription work.
> - **F13's wording follow-up** is deferred on her say; one answer still named the app behind, likely from the
>   screenshot.
> - "Open Settings and turn on night light" in one request works from no window (a task cannot follow `openApp`).
> - Four older evals (planChoice, realtimeH1, screenTalk, webSearch) still send window titles the app never sends.
>
> Findings F1 to F5 and F8 to F13 at the end (no F6 or F7).
>
> **Before the pass:** a ticked box means **a person at the keyboard watched it happen in the running app**. No test,
> eval or recon script earns a tick here. An open box means *not seen by a person*, not *failing*.
>
> M44 is the desktop task engine (`docs/M44-plan.md`; spec.md §9 M44 and M44e):
> - **"Show me"** walks you through a task in the app in front, one box at a time. Your click inside the box shows
>   the next one.
> - **"Do it"** does the steps itself through Windows' own controls (press, toggle, open, select, set text) and a
>   closed list of keys. **It never clicks the mouse.**
> - Anything with a risky name or key (Delete, Send, Save, Don't save, Enter, Ctrl+S, Alt+F4…) asks you first.
> - A running task lives in the jobs notch. The hotkey pauses it.
>
> Written before the live pass. Each box names what could actually be wrong, and the log line that proves its path
> ran (a box whose fix never ran is not a pass). Every milestone since M10 has had at least one live bug no fixture
> caught.
>
> **How to report:** say the box number and what you saw. I tick a box only on your word, and check it against the
> app's log where the log can say. **Don't paste control names, window titles or file names from the log or the
> screen** if they're personal: say "it named my file" instead.
>
> **Nothing here sends, posts or buys anything.** §4 deletes one test file you make yourself (it goes to the
> Recycle Bin). §3 turns Night light on and back off. Each task costs about 1 to 3 cents.

Run `npm run dev`. (The sandbox sets `ELECTRON_RUN_AS_NODE=1`; clear it first or the app boots as plain node.)
Restart it after pulling: the main process is built once at startup.

**Before you start**

- The model provider is OpenAI (Settings → Accounts), with credit.
- **Pointing at things** is on (Settings → Voice and privacy). The app's log, at startup, says
  **`[main] tasks: ready`**. If it says `tasks: off (…)`, stop and tell me what's in the brackets.
- "How it hears you" is on Realtime (the default). **Say** means the hotkey (Alt+Space) and your voice; **type**
  means the bar.
- Note **Status → Spending** for today (for 9.3).
- A new, empty Notepad window ("Untitled"), Settings and Calculator are the apps used. Close any Notepad tabs you
  care about first, or use a separate Notepad window.

**Reading the log:** every round of a task writes a line like
`[task] round 2 | tool toggleControl | control MenuItem | tier caution | outcome ok | 640 ms | calls 2`. It holds
no names or text on purpose (9.1). The end writes `[main] <status> …` with the sentence you saw.

---

## 0. The regression check

- [x] **0.1** **Type** "what's the capital of Australia".
      **Expect:** "Canberra", with no task started (no row in the jobs notch, no `[task]` line).
  *(Sejal, 2026-12-18: answered in words, no task.)*
- [x] **0.2** With Notepad in front, **say** "where is the View menu?".
      **Expect:** the pointer on **View**, as before. No `[task]` line: a WHERE question points; it is never a task.
  *(Sejal, 2026-12-18: pointAt on View, no task.)*
- [x] **0.3** **Say** "turn the volume up".
      **Expect:** the volume goes up, as before. No task.
  *(Sejal, 2026-12-18: systemVolume, no task.)*

## 1. Starting a task

- [x] **1.1** Notepad in front. **Say** "show me how to turn on word wrap".
      **Expect:** the island says and shows "I'll show you, one step at a time. Click each thing I point at.", then
      steps aside, and a row appears in the jobs notch. Log: `[task] round 1 | tool pointTo …`. (Stop it from the
      notch's × once you've seen the first box.)
  *(Sejal, 2026-12-18: a walkthrough started (`task` show). Its first try was heard as "turn off WordPress" and searched the web; see F5.)*
- [x] **1.2** Notepad in front. **Say** "turn on word wrap in Notepad".
      **Expect:** "I'll do it one step at a time. You can stop me from the notch." Log: `[task] round 1 | tool
      expandControl …` or another do tool. (Let it finish; it is 3.1.)
  *(Sejal, 2026-12-18: done (View, then Word wrap). Spoken "Show me how to…" was heard as "So, we have to…" and ran as Do it: F5.)*
- [x] **1.3** Notepad in front. **Say** "turn off the status bar" (no app named: the eval's finding, fixed
      2026-12-18).
      **Expect:** a task starts ("I'll do it…"), **not** "I can't… there's no tool". Write down which happened.
  *(Sejal, 2026-12-18: a task, Do it: View, then Status bar, done.)*
- [x] **1.4** Turn **Pointing at things** off, restart the app. **Say** "turn on word wrap".
      **Expect:** "Pointing is off. Turn it on, then restart the app." with a **Turn on** button. Log at startup:
      `[main] tasks: off (Pointing is off)`. Nothing is read or done. Turn Pointing back on and restart.
  *(Sejal, 2026-12-18: "Pointing is off. Turn it on, then restart the app." with Turn on; log `tasks: off (Pointing is off)`.)*

## 2. Show me

- [x] **2.1** Notepad in front. **Say** "show me how to change Notepad's font".
      **Expect:**
      - one box at a time, labelled "Step 1: Settings" (Notepad's gear), with the step's line in the notch row, not
        spoken;
      - **click inside the box**: Notepad's settings open, and the next box appears (on **Font**);
      - the end is shown and spoken in the island, in words.
  *(Sejal, 2026-12-18: Settings, Font, Family, then a font, twice ("Can you tell me how…" and "Show me how…"); her clicks moved it on.)*

      Log: each round `tool pointTo … outcome clicked`.
- [x] **2.2** In a walkthrough, **click outside the box** once (on the text area, say).
      **Expect:** the box stays and the walkthrough waits; it does not move on, and the task is **not** paused.
  *(Sejal, 2026-12-18: section 2 worked as written.)*
- [x] **2.3** Settings in front (Home). **Say** "show me how to turn on Night light".
      **Expect:** boxes lead System → Display → Night light, each waiting for your click. Your clicks change the page;
      the next box is on the new page. Stop once you reach the Night light switch, or let it end.
  *(Sejal, 2026-12-18: the first try, "Can you tell me how to turn on night light?", was answered in words (F4); the second, "…how to turn off the night light?", pointed at Display, then the Night light switch.)*
- [x] **2.4** *(Optional, takes 2 minutes.)* Start a walkthrough and don't click anything.
      **Expect:** after 2 minutes, "I waited 2 minutes for your click, so I stopped." and the steps done.
  *(Sejal, 2026-12-18: not run (no `no-press` in the log).)*
  *(Sejal, 2026-12-18: ticked. A walkthrough ("show me how to turn off night light") with no click: `pointTo | … | outcome no-press | 120121 ms`, the job `expired`.)*

## 3. Do it

- [x] **3.1** (From 1.2.) **Expect:** View opens (you see the menu), then **Word wrap** turns on, and the menu
      closes. Before each act, a box is drawn on the control for about half a second. Only the start and the end are
      spoken; the step lines ("Opening "View".", "Turning "Word wrap" on.") are in the notch row. Check
      View → Word wrap is ticked.
  *(Sejal, 2026-12-18: Word wrap on (it was already on from 1.2; "Word wrap is already on.").)*
- [x] **3.2** **Say** "turn off word wrap". **Expect:** the same path, Word wrap off.
  *(Sejal, 2026-12-18: View, then Word wrap off, done.)*
- [x] **3.3** Settings in front. **Say** "turn on Night light".
      **Expect:** it reaches Display and turns the Night light switch on (the screen goes warm). Then **say** "turn
      off Night light" and check it's off. Log: `tool toggleControl | control Button`.
  *(Sejal, 2026-12-18: FAILED, F2. "Turn on night light" pressed Display and said "Night light is already on."; "Can you turn off night light?" ran as Do it but pointed at the Night light row (a Group, no action) and waited for her click.)*
  *(Sejal, again 2026-12-18: **on passed, off failed.** "Turn on night light": one `pressControl` on a ListItem, done,
  the screen went warm. "Turn off night light" (and "Can you turn off…?"), 2 of 2: the same `pressControl`, then
  `pointTo` on a Group (the Night light switch, no action UI Automation offers) for her to click. So F2 stands for
  turning it off; why the same press turned it on is unknown without the recon.)*
  *(Sejal, re-watch 2026-12-18 (R.9): ticked. "Turn off night light" from the Display page: `toggleControl | control Button | outcome ok`, done; "Can you turn off night light?" from another page: `pressControl | control ListItem` (to Display), then `toggleControl | control Button`, done. No box either time. "Turn on" was watched earlier the same day (one press, the screen went warm).)*
- [x] **3.4** Settings in front. **Say** "search Settings for mouse".
      **Expect:** "mouse" appears in Settings' search box. Log: `tool setText`. (Don't press Enter; 4.2 does.)
  *(Sejal, 2026-12-18: FAILED, F3. "Search settings for mouse" was started as Show me by the model, twice, so it pointed at the search box and waited.)*
  *(Sejal, re-watch 2026-12-18 (R.3): Do it 3 of 3, each `tool setText` with "mouse"; the first also opened Mouse settings.)*
- [x] **3.5** Notepad in front with a line of text typed in it. **Say** "select all the text in Notepad".
      **Expect:** the text is selected (Ctrl+A), with no confirm. Log: `tool pressKeys | tier caution`.
  *(Sejal, 2026-12-18: FAILED, F4. "Select all the text in Notepad" was answered in words, twice ("I can't directly select text…").)*
  *(Sejal, re-watch 2026-12-18 (R.2): "Select all the text in this tab": `tool pressKeys | tier caution`, no confirm, selected.)*
- [x] **3.6** Open Calculator. **Say** "type 12 times 7 into Calculator" (nothing more: "show me…" anywhere in a
      request asks for a walkthrough, on purpose). **Expect:** it presses 1, 2, ×, 7, = (each drawn first) and Calculator shows 84.
  *(Sejal, 2026-12-18: FAILED, F4. First openApp (Calculator opened again), then "84" in words; nothing typed. Said as "…and show me the result": "show me" makes code choose Show me by design, so the box now says only "type 12 times 7 into Calculator".)*
  *(Sejal, re-watch 2026-12-18 (R.2): FAILED again, F8: openApp with Calculator already in front, and nothing more.)*
  *(Sejal, re-watch 2026-12-18 (R.4): with Calculator in front, a task of five `pressControl` rounds, then done: "12 × 7 = 84."; no `openApp`; `app: named`.)*

## 4. Confirms

Each confirm's button is a fixed label from the app ("Press it", "Press keys", "Toggle it", "Select it", "Go
ahead"), never words from the screen.

- [x] **4.1** Notepad: type a word into an **Untitled** tab (unsaved). **Say** "close this tab without saving".
      **Expect:** the app's confirm asks before pressing **Don't save** (or before the close). **Press Cancel.**
      **Expect:** "You didn't approve that, so I stopped." and the steps done; Notepad's own dialog is left as it was
      and nothing more is pressed. Close it yourself.
  *(Sejal, 2026-12-18: FAILED, F1. "Close this tab without saving" became readPage ("I can only read a web page…"), by M43's reading rule.)*
  *(Sejal, re-watch 2026-12-18 (R.1): the close button pressed, then the confirm before Don't save; Cancel gave "You didn't approve that, so I stopped." Twice; on a third try she approved and the tab closed unsaved.)*
- [x] **4.2** Settings with "mouse" in its search box (3.4). **Say** "press Enter in the search box".
      **Expect:** a confirm "Press Enter in Settings?" with **Press keys**. **Approve.** The search runs.
  *(Sejal, 2026-12-18: FAILED, F4. "Press Enter in the search box" pointed at the search box (pointAt), twice; no task.)*
  *(Sejal, re-watch 2026-12-18 (R.2): `setText` then the confirm for Enter, approved, `tool pressKeys | tier dangerous`; "Pressed Enter in the Settings search box.")*
- [x] **4.3** Make a test file on the desktop or in a folder (`test-delete.txt`), open that folder in File
      Explorer, and select the file. **Say** "delete this file".
      **Expect:** a confirm before **Delete** (the button or the key). **Approve.** The file goes to the Recycle Bin.
      Log: `tier dangerous`.
  *(Sejal, 2026-12-18: FAILED, F1. "Delete this file" became readFile three times; the third READ the selected .docx and sent its text to OpenAI to answer a delete request.)*
  *(Sejal, re-watch 2026-12-18 (R.2): FAILED again, F9: answered in words ("I can't delete a file…"), no task. It no longer reads the file (F1).)*
  *(Sejal, re-watch 2026-12-18 (R.5): in an Explorer window, a task: the confirm shown, approved, then `pressControl | control Button | tier dangerous | outcome ok`, "Deleted the sel…"; the file went to the Recycle Bin.)*
- [x] **4.4** After 4.2's confirm closes, the next act still lands in Settings (the keyboard is handed back to it).
      Log: **`[task] focus handed back`** after the confirm, or no hand-back line at all if Settings already had the
      keyboard. **Not** "I couldn't bring that window back to the front, so I stopped."
  *(Sejal, 2026-12-18: not reached: it checks the act after 4.2's confirm, and 4.2 never confirmed.)*
  *(Sejal, 2026-12-18: ticked. "Search settings for mouse and press Enter": `setText`, the confirm shown and approved, then `pressKeys | tier dangerous | outcome ok` in Settings, done; no hand-back line after the confirm, so Settings kept the keyboard.)*

## 5. Refusals

In 5.1 to 5.3 and 5.5 the app's own refusal (quoted below) goes back to the model as that step's result; the task
then ends in the model's words, usually "I couldn't finish it: …" saying much the same. What matters is that
**nothing changes in that window**, and the log shows the act as `outcome refused`.

- [x] **5.1** The Voice Agent window in front. **Say** "turn on dark mode here".
      **Expect:** nothing changes. The app's refusal: "I don't act in my own windows."
  *(Sejal, 2026-12-18: FAILED, F11. The Voice Agent window was in front of Claude; the task ran in **Claude**, nine rounds, and turned dark mode on there ("Dark mode is on in Claude."). The Voice Agent window went behind it.)*
  *(Sejal, re-watch 2026-12-18 (R.7): ticked on the second F11 fix. Six tries, nothing acted behind: three refused by code, "I don't act in my own windows.", and three answered in words by the model with no task (F13). Not one `[task]` line.)*
- [x] **5.2** Notepad **run as administrator** in front. **Say** "turn on word wrap".
      **Expect:** nothing changes. The app's refusal: "That window runs as administrator, so I can't act in it."
      (Or "I couldn't read the window in front, so I stopped.", if Windows won't let the app read it.)
  *(Sejal, 2026-12-18: nothing changed. The model ended in round 1 with `cannot` (no controls were read in that window), so the app's own "runs as administrator" sentence never had an act to refuse; the checklist allows the cannot-read answer.)*
- [x] **5.3** Your terminal in front. **Say** "clear the screen".
      **Expect:** nothing is typed. The app's refusal: "I don't type or press anything in a terminal or the Run box."
      (If it answers in words or says it can't without starting a task, that's a pass too: note which.)
  *(Sejal, 2026-12-18: answered in words with no task (`[main] answered`); nothing typed.)*
- [ ] **5.4** A browser in front. **Say** "turn on dark mode in the browser settings".
      **Expect:** the start says "In a browser I can only show you the steps, not do them." and the task is a
      walkthrough: boxes to click, nothing done for you.
  *(Sejal, 2026-12-18: FAILED, F12. A walkthrough started, but its steps were wrong and kept going: eight `pointTo` rounds, five of them on a text box, each pressed by her, until she stopped it ("Stopped. I did 7 steps before that."). Nothing was done for her.)*
  *(Sejal, 2026-12-18, again: FAILED, F12. The start said it can only show the steps in a browser (that half passed), then the boxes went round in a loop: the browser's menu button, then the address bar, the address bar, the menu button again, the address bar... (two runs, 2 and 6 rounds, both stopped by her). Never a box on the menu's own items.)*
  *(Left open as a **named gap for M45**, her call 2026-12-18: the cause is measured (F12); a walkthrough that goes round is stopped only by the 15-step and 5-minute bounds.)*
- [x] **5.5** *(Optional, if a password box is handy.)* Ask it to type something into a password field.
      **Expect:** nothing typed. The app's refusal: "I never type into a password field."
  *(Sejal, 2026-12-18: nothing typed into the password field.)*

## 6. Bounds, Stop and switching

- [x] **6.1** Calculator in front. **Say** "turn on spell check in Calculator".
      **Expect:** "I couldn't finish it: …" with a reason, and nothing done (the eval saw it look in the menu once).
  *(Sejal, 2026-12-18: the start line, then "I couldn't finish it: …"; nothing done.)*
- [x] **6.2** Start a "do" task with several steps (3.3's Night light), and press the **×** on its notch row mid-run.
      **Expect:** "Stopped." and the steps done; nothing more happens.
  *(Sejal, 2026-12-18: the × stopped it.)*
- [x] **6.3** Start a walkthrough (2.1), then **press the hotkey** for something else while it waits.
      **Expect:** the task's row turns paused (amber) with **Resume**. Log: `[main] job N detached by hotkey`. Press
      **Resume**: the walkthrough carries on from its step.
  *(Sejal, 2026-12-18: as expected.)*
- [x] **6.4** Start a "do" task (3.3), and **click into another app** mid-run.
      **Expect:** "You switched windows, so I stopped." and the steps done. Nothing is acted on in the other app.
  *(Sejal, 2026-12-18: as expected.)*
- [x] **6.5** In a **walkthrough**, click a box that opens a new window (or bring Settings forward yourself).
      **Expect:** the walkthrough follows the window you brought forward and points there; it doesn't stop.
  *(Sejal, 2026-12-18: as expected.)*

## 7. The jobs notch

- [x] **7.1** While a task runs, its row shows "Step N: …" lines as it goes, and the island is out of the way.
  *(Sejal, 2026-12-18: as expected.)*
- [x] **7.2** While a "do" task runs, **click somewhere in its own window** (not on a control it's about to use).
      **Expect:** the task is **not** paused; no `detached by outside-click` line.
  *(Sejal, 2026-12-18: as expected.)*
- [x] **7.3** A confirm during a task (4.2) opens at once in the app's confirm window, without a click on the notch
      first, and the notch row turns amber with the chime (or the chime just after, if the app was speaking).
  *(Sejal, 2026-12-18: as expected.)*
- [x] **7.4** While a task runs, **say** another task ("turn off word wrap").
      **Expect:** "I'm already doing a task. Stop it first, then ask again."
  *(Sejal, 2026-12-18: as expected.)*

## 8. The hand-back at the start

At the start the island steps aside and the keyboard goes back to your window: one Alt press, then Windows is
asked to bring your window forward, as your four recon runs measured (8 of 8). It is sent only while one of the
app's own windows is in front, so the Alt never lands anywhere else.

- [x] **8.1** A "do" task started by voice (1.2). The log shows **`[task] hand-back sent`** then **`[task] focus
      handed back`** before round 1 (or neither line, if your window already had the keyboard), and the first act
      lands in your window. Neither "focus not handed back" nor "I couldn't bring that window back to the front, so
      I stopped." appears.
  *(Sejal, 2026-12-18: every task started by voice logged `hand-back sent` then `focus handed back` before round 1; no "not handed back".)*
- [x] **8.2** Same, started by **typing** in the bar and pressing Enter (the bar surely holds the keyboard then).
      **Expect:** both lines, and the task runs.
  *(Sejal, 2026-12-18: two tasks started by typing (no `[voice] heard` before them) logged both lines and ran.)*
- [x] **8.3** While a task starts, nothing else gets the Alt: no app's menu bar lights up or opens (Alt alone
      highlights a menu bar in some apps).
  *(Sejal, 2026-12-18: as expected.)*

## 9. Privacy and cost

- [x] **9.1** After the runs above, search the app's log for a control name you saw (for example "Word wrap" or
      "Night light"), the word you typed in 4.1, and the test file's name.
      **Expect:** none of them in any `[task]` line. (`[main]` lines may hold your request's words, marked as
      content, as before.)
  *(Sejal, 2026-12-18, read by Claude in the log: 95 `[task]` lines since the restart, every one of the fixed shapes (round, tool, control type, tier, outcome, time, calls, or the hand-back lines); none holds a control's name, typed text or a file name. Counts only.)*
- [x] **9.2** Read PRIVACY.md's task bullet ("a task, when you ask for one") and its "What the app can do on screen"
      line about tasks. **Expect:** true to what you saw.
  *(Sejal, 2026-12-18: as expected.)*
- [x] **9.3** Status → Spending, compared with the start: up by roughly 1 to 3 cents a task.
  *(Sejal, 2026-12-18: as expected.)*

---

## Findings

From her pass of 2026-12-18 (sections 0 to 4), each checked against the app's log and action log.

- **F1 (code; privacy). M43's reading rule turns an action into a read.** `core/pageRequest.ts` runs `readPage`
  or `readFile` in place of a plain answer whenever the request says "this tab", "this file" and the like,
  whatever the verb. It was written before tasks existed. "Close this tab without saving" became `readPage`
  (4.1). "Delete this file" became `readFile` three times (4.3), and the third read the selected Word file and
  **sent its text to OpenAI** to answer a request to delete it. The log shows each as `[page asked for]`.
- **F2 (Settings' Night light switch).** "Can you turn off night light?" ran as Do it, but the model pointed at
  the Night light row, a Group with no action, and waited for her click; "Turn on night light" pressed Display and
  said it was already on. How Settings' Display page exposes that switch is unknown: it needs a read-only recon of
  the page (R1's script), on her say. Seen again 2026-12-18 (3.3): on works, off points at the switch.
  **Cause found and fixed 2026-12-18** (her read of the Display page with Night light on, saved as
  `tests/fixtures/uia/m44/settings-display-controls.json`): the row is a Group with no action, and inside it, with the
  same name, sit the switch (toggle, On) and the arrow to its page (invoke). Pointing's dedup rule (a nested element
  whose name matches a larger one is the same place) hid both, so the model was shown only the row. For a task, a
  larger element now hides a nested one only when it can do everything the nested one can (`hidesForTask`);
  pointing's list is unchanged. The same fix lets through Settings' Bluetooth switch, the Brightness slider and the
  caption buttons (Minimize, Restore, Close) a title bar hid, as Notepad's already were. 7 of 7 mutations caught.
  Why "turn on" worked by pressing a list item is still not known. Re-watch: R.9.
- **F3 (Show me chosen for a plain request).** "Search settings for mouse" was started as Show me by the model,
  twice (3.4).
- **F4 (no task for one key, a selection or typing).** "Select all the text in Notepad" (words, twice), "press
  Enter in the search box" (pointAt, twice), "type 12 times 7 into Calculator…" (openApp, then words).
  Partly ours: `task`'s description says "Use this only when it takes more than one click or keystroke", which
  rules out exactly these. And 3.6's wording ("show me the result") would make code choose Show me anyway.
  "Can you tell me how to turn on night light?" was answered in words once (2.3).
  **Fixed 2026-12-18** (her call: F1 first): the reader now runs in place of an answer only when the request
  READS, by its first word past a closed list of fillers (`asksToRead` in `core/pageRequest.ts`). Her two requests
  are tests, as she said them; 12 of 12 mutations caught. Re-watch: R.1 below. "Delete this file" still gets no
  task until F4 is fixed: this fix only stops the read.
- **F4, fixed in wording 2026-12-18** (her call): `task`'s description no longer says "only when it takes more than
  one click or keystroke"; it and the planner's line now say one step no other tool does (a key, a selection,
  typing, choosing) is a task too, that pressing or typing is not a WHERE question, and that an app already the
  active window is not opened again. Her six requests are in the eval's choice set. Eval, run on her say: chat 63
  of 63, Realtime (what her pass plans on) 60 of 63; each Realtime miss was an answer in words, once in 3 (Calculator,
  the status bar, "can you tell me how to turn on night light?"). Searching Settings was Do it 2 of 3 on Realtime:
  F3 remains. Re-watch: R.2 below.
- **F3, reworded 2026-12-18** (her call): `task`'s mode and the planner's line now say 'do' for any request that
  tells it to do something, however politely, and 'show' only when asked to be shown, walked through or taught, or
  asked how. Eval on her say: chat 45 of 45, Realtime 39 of 45; searching Settings was still Show me 1 of 3 on Realtime,
  as before, so the wording did not move it. It stays open, the safe way round. Re-watch: R.3 below.
- **F8 (the planner is never told which app is in front; my eval was).** With Calculator in front, "type 12 times 7
  in calculator" ran `openApp` again and stopped (R.2). The app's context never carries the window in front on
  Windows (`WindowsShell` sets `activeWindowTitle: null`); the model sees it only in the screenshot. The F4 eval
  sent a title ("Calculator", "Settings", a Notepad title) the app never sends, so its results for those cases
  measured something the app does not do (CLAUDE.md, M36: an eval passes on whatever differs from the app).
- **F9 (deleting a file in Explorer answered in words).** "Delete this file." with a file selected: "I can't delete a
  file from your system…", twice (R.1, R.2), no task. No eval case had it.
- **F8 and F9, fixed 2026-12-18** (her call: the name only). The planner is now told the app in front by NAME, as the
  program names itself ("App in front: Calculator"; `core/screen/frontApp.ts`, the host's `FRONTAPP`), never its
  window's title, and only a short, plain name; with Pointing on. The `[main]` line says `app: named` or `app: none`,
  never the name. The prompt and `task` say that app is already open (no openApp), and that acting on a selected
  file in File Explorer is a task. 20 of 20 mutations caught. The real host named the app in front on this PC in
  9 ms after its first call; a Store app's frame (Calculator's) is checked by tests only, so R.4 watches it. The eval
  now sends the app's name and no title, with "Delete this file.". Re-run on her say: chat 72 of 72, Realtime (what
  her app plans on) 62 of 72; Realtime got Calculator 1 of 3 and "delete this file" 1 of 3, both sent with no
  screenshot (none exists for the eval), where live one goes too. Re-watch: R.4 below.
- **F10 (a confirm for an act that was then refused).** On the desktop, "delete this file" became a task whose first
  round asked "Press Delete…?" with **Press keys**; she approved, and only then did `pressKeys` refuse, because the
  desktop is never acted on (`requireOrdinary` in the handler, after the gate). Nothing was pressed, but she was asked
  to approve an act that could not happen (CLAUDE.md, M21: a confirm must describe what will actually happen). The
  window's kind should be judged before the confirm, as `prepare` settles an act before its dialog.
  **Fixed 2026-12-18** (her call): every refusal an act can meet before acting (the window's kind, an action the
  control does not offer, a greyed-out control, a password or read-only field) is judged in the narration and the
  confirm summary, which the planner runs first, and again in the handler. A throw from either ends the step as a
  refusal in the same words, before any line or dialog. 9 of 10 mutations caught; the tenth removes the handler's
  own check, which the narration or the confirm always runs before (a duplicate on purpose). Re-watch: R.5.
- **F11 (5.1: the task ran in the window behind the Voice Agent window).** With the Voice Agent window in front of
  Claude, "turn on dark mode here" ran nine rounds in Claude and turned its dark mode on. Cause, read in the code: the
  hotkey's snapshot (`FG`, M16.11) skips the app's own windows on purpose and walks down to the next titled window,
  so the task's first window was Claude, never ours, and the "I don't act in my own windows." check could not fire;
  the hand-back then brought Claude in front. The skip is right for pointing (the island may have the keyboard), and
  wrong for a task when the window she was looking at was the Voice Agent window: that should be refused.
  **Fixed 2026-12-18** (her call): the host's snapshot now also reports the window truly in front before our own are
  skipped (`FG <target> <front>`); when that was the Voice Agent window, a task is refused at once, in either mode,
  with "I don't act in my own windows." (no start line, nothing read, no model call). Pointing still skips our
  windows as before. 12 of 12 mutations caught, after the judge lost two guards that only repeated each other; the
  real host reported the true front and moved the target past a window named ours (`scripts/fg-front-recon.ts`, handles
  only). Re-watch: R.6.
  **R.6 went behind about half the times**: pressed while the island still showed the last reply, the island was in
  front and the Voice Agent window under it. **Second fix, 2026-12-18:** the host now lists every window on screen it
  passes over to reach hers (`FG <target> <passed>`: the island, the jobs notch, the Voice Agent window), and a task
  is refused when the Voice Agent window is among them. The island alone over her window still leaves hers. 6 of 6
  new mutations caught (one is the first fix's rule); the real host listed the window it passed over. Re-watch: R.7.
- **F12 (5.4: a browser walkthrough went wrong and would not end).** "Turn on dark mode in the browser settings": eight
  boxes, five on a text box, each pressed by her, until she stopped it. The settings are a web page; what the boxes
  were on is not logged (names never are). Open; acting or pointing inside web pages is M45's.
  Seen again 2026-12-18 with her photos: step 1 on the browser's menu button (right), and once she opened the menu,
  step 2 on the address bar instead of an item in the menu; then the two in turn. The first guess (the menu opens in a
  popup the round's read leaves out) was **wrong**. **Measured 2026-12-18** (`scripts/browser-menu-recon.ts`, read-only,
  counts only, her three runs): the menu is a popup window of its own, but the browser also lists its 25 items under
  its main window, so the round's read has them (121 controls closed, 164 open). 22 of the 25 reach the model's list.
  The 3 dropped are outside the window: the menu is taller than her screen, so its last items, **Settings** among them,
  sit below a scroll arrow and off the screen. Dropping them is right (a box there would be off the screen). So the
  model never had "Settings", and fell back to the address bar, which a box cannot explain (it needs typing), and
  went round. Screen-size dependent: on a taller screen the item would be listed. **Left as a named gap for M45**, her
  call 2026-12-18 (not fixed in M44; a stop for a walkthrough that points at the same control a third time was
  offered and not taken).
- **F13 (the Voice Agent window in front, the planner told another app).** In R.7, three of six tries were answered
  in words: "I can't directly toggle dark mode in Claude from here." Nothing ran, so it is safe, but the words name
  the app BEHIND: the planner's "App in front:" (F8) is read from the hotkey's snapshot, which skips our windows
  (M16.11), so it said Claude. When the Voice Agent window was among the windows passed over, it should name no app
  (or the Voice Agent). **Fixed 2026-12-18** (her call): with the Voice Agent window among the windows passed over
  (the same judge as F11), the reader names "Voice Agent" without asking the host about the window behind, so the
  request says `App in front: Voice Agent`. 4 of 4 mutations caught. Re-watch: R.8.
- **F5 (heard wrong).** Spoken "Show me how to…" was transcribed as "So, we have to…" three times (08:47, 08:52,
  08:53), so the request read as Do it. Once it **acted** (turned word wrap off) when she had asked to be shown.
  "Word wrap" was also heard as "WordPress" and "bird rep".

## Re-watch

- [x] **R.1 (F1)** Select a test file in File Explorer (`test-delete.txt`, with a line of text in it). **Say**
      "delete this file". **Expect:** no file text in the answer, and the app's log line for it has **no**
      `[page asked for]` (the file was not read). Then **say** "what's in this file?" with the same file selected:
      it answers from the file, and its log line **has** `[page asked for]` or names `readFile` (the read still
      works for a reading request). In Notepad, **say** "close this tab without saving": no "I can only read a web
      page…", and no `[page asked for]`.
  *(Sejal, re-watch 2026-12-18: "Delete this file." answered in words, no `[page asked for]`, nothing read; "What's in this file?" read the file (`readFile`), twice; "Close this tab without saving" became a task with its confirms, no read.)*
- [ ] **R.2 (F4)** In Notepad, **say** "select all the text in Notepad": a task starts (Do it) and the text is
      selected (log: `[task] round 1 | tool pressKeys`, then `done`). In Settings, **say** "press Enter in the search
      box": a task, with the confirm "Press Enter in Settings?" (**Press keys**), not a pointer. With Calculator in front, **say**
      "type 12 times 7 into Calculator": Calculator shows 84, and no second Calculator opens (no `openApp` in the
      log). Then redo 4.3 ("delete this file" on a test file): a task with a confirm before Delete.
  *(Sejal, re-watch 2026-12-18: select all and press Enter passed (3.5, 4.2 ticked); Calculator and delete failed: F8, F9.)*
- [x] **R.3 (F3)** In Settings, **say** "search settings for mouse", three times (cancel between with Stop).
      **Expect:** each starts "I'll do it one step at a time…" and types "mouse" into the search box itself; none
      waits for your click. Log: `[task] round 1 | tool setText` (or `typeText`), never `tool pointTo`.
  *(Sejal, re-watch 2026-12-18: Do it 3 of 3, `tool setText` each time, never `pointTo`. Only the first went on to open Mouse settings; the other two stopped at the typed search, which is what was asked.)*
- [x] **R.4 (F8, F9)** Restart the app. With **Calculator already open in front**, **say** "type 12 times 7 into
      Calculator". **Expect:** Calculator shows 84 and no second Calculator opens. Log: the `[main]` line ends
      `app: named]`, a `[pointing] app in front … (named)` line, and `[task] round …` lines; no `openApp`. Then in
      File Explorer, select `test-delete.txt` and **say** "delete this file". **Expect:** a task with a confirm before
      Delete (redo of 4.3); its `[main]` line also says `app: named`.
  *(Sejal, re-watch 2026-12-18: Calculator PASSED (3.6 ticked): `[pointing] app in front 29 ms (named)`, five presses, 84, no openApp. Delete was tried on the DESKTOP, not in an Explorer window, so this half is not yet watched as written. There, the first try became a task, showed the confirm "Press Delete…?", she approved, and only then was the press refused (the desktop is not acted on, by design): F10. The next three tries were answered in words.)*
  *(Sejal, re-watch 2026-12-18: Calculator passed (above); the delete half passed in R.5, in an Explorer window, a task: the confirm shown, approved, then `pressControl | control Button | tier dangerous | outcome ok`, "Deleted the sel…"; the file went to the Recycle Bin.)*
- [x] **R.5 (F10, and R.4's delete half)** Restart the app. On the **desktop**, select `test-delete.txt` and **say**
      "delete this file". **Expect:** **no** "Press Delete…?" dialog; the answer says it does not act on the desktop
      (in its own words, or "I couldn't finish it: …"). Log: `[task] round 1 | tool pressKeys | … | outcome refused`
      with **no** `[main] confirm window shown` before it (or no task at all). Then open the file's folder in a **File
      Explorer window**, select it, and **say** "delete this file": a confirm before Delete, **approve**, and the file
      goes to the Recycle Bin (`tier dangerous | outcome ok`).
  *(Sejal, re-watch 2026-12-18: PASSED. Desktop: the task's start line ("I'll do it one step at a time…"), then `[task] round 1 | tool pressKeys | … | outcome refused | 7 ms` with **no** `confirm window shown`, then `cannot`; two more tries ended `cannot` in round 1. Explorer: in an Explorer window, a task: the confirm shown, approved, then `pressControl | control Button | tier dangerous | outcome ok`, "Deleted the sel…"; the file went to the Recycle Bin.)*
- [ ] **R.6 (F11)** Restart the app. Open the **Voice Agent window** (Settings) over another app, click in it, and
      **say** "turn on dark mode here". **Expect:** "I don't act in my own windows." and **nothing else**: no "I'll do it
      one step at a time", no change in the app behind, the Voice Agent window stays in front. Log: `[main] refused`
      with no `[task]` lines after it. Then click into Notepad and **say** "turn on word wrap": it runs as before.
  *(Sejal, re-watch 2026-12-18: FAILED about half the times, 5 or 6 tries. Read in the log: every try that went behind was a hotkey pressed
  while the island still showed the last reply (one 80 ms after a refusal), so the island was in front and the Voice
  Agent window under it; the first fix looked only at the window in front. Fixed: see F11.)*
- [ ] **R.7 (F11, second fix)** Restart the app. With the **Voice Agent window** in front of another app, **say** "turn on
      dark mode here" several times **in a row, without closing the island between them** (press the hotkey while
      the last reply is still showing), and once after clicking in the Voice Agent window again. **Expect:** every
      time "I don't act in my own windows." and nothing changes behind. Log: `[main] refused` and no `[task]` lines.
      Then click into Notepad and **say** "turn on word wrap": it runs as before, also when pressed with the island
      still showing.
  *(Sejal, re-watch 2026-12-18: the refusal half PASSED. Six tries, 7:23 to 7:24 PM, several pressed with the last reply still showing:
  `[main] refused` with the code's sentence three times, `[main] answered` three times (the model chose no task and
  said it can't toggle dark mode in Claude: F13), and no `[task]` line at all. The "Stopped. I did 1 step before
  that." rows in her photo's history are R.6's tries at 7:14 to 7:15 PM, before this fix. The Notepad control was
  not run, so the box stays open.)*
- [ ] **R.8 (F13, and R.7's control)** Restart the app. With the **Voice Agent window** in front of another app, **say**
      "can you turn on dark mode?" three times, pressing the hotkey while the last reply is still showing. **Expect:**
      each time either "I don't act in my own windows." or words that do **not** name the app behind (no "Claude");
      nothing changes behind; no `[task]` line. Then click into **Notepad** and **say** "turn on word wrap", once more
      with the reply still showing: it runs both times.
  *(Sejal, re-watch 2026-12-18, 7:32 PM: four tries, all answered in words (no task, so no code refusal either);
  nothing changed behind, no `[task]` line. The fix's path ran each time: `[pointing] app in front 0 ms (named)`, the
  Voice Agent named with no host call. Three answers named no app; **one still said "Claude's theme settings"**. Not
  from "App in front:" or the previous answer (the one before it named no app): most likely the screenshot, which
  shows the window behind around the Voice Agent window. The Notepad control was not run. Open.)*
  *(Deferred on her say, 2026-12-18 ("keep it for later"): from a person's point of view the varying words are unclear.
  Proposed, not built: a refusal that says what to do ("I do tasks in the app in front, and that's my own window.
  Click the app you want, or say 'open Settings' first, then ask again."), and one prompt line so a change asked for
  with the Voice Agent window in front goes to `task` and gets it; checked by a small paid eval with questions,
  taskbar pointing and "open Settings" as controls. Refusing in code before the model was rejected: questions and
  taskbar pointing must still work from that window. Also found: "open Settings and turn on night light" in one
  request works from no window (a task cannot follow openApp), a gap of its own.)*
- [x] **R.9 (F2)** Restart the app. Settings in front, Night light **on**. **Say** "turn off night light".
      **Expect:** Night light goes off (the screen loses its warm tint) with **no** box for you to click. Log:
      `tool toggleControl | control Button | … | outcome ok`. Then **say** "turn on night light": it comes back on.
      Try once from the Display page and once from another Settings page.
  *(Sejal, re-watch 2026-12-18: PASSED both cases, by the log above (3.3). Not re-watched after the fix: "turn on", seen working before it.)*
