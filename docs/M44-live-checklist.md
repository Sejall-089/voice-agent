# M44 live checklist: tasks ("Show me" and "Do it")

> **NOT YET RUN.** A ticked box means **a person at the keyboard watched it happen in the running app**. No test,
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

- [ ] **0.1** **Type** "what's the capital of Australia".
      **Expect:** "Canberra", with no task started (no row in the jobs notch, no `[task]` line).
- [ ] **0.2** With Notepad in front, **say** "where is the View menu?".
      **Expect:** the pointer on **View**, as before. No `[task]` line: a WHERE question points; it is never a task.
- [ ] **0.3** **Say** "turn the volume up".
      **Expect:** the volume goes up, as before. No task.

## 1. Starting a task

- [ ] **1.1** Notepad in front. **Say** "show me how to turn on word wrap".
      **Expect:** the island says and shows "I'll show you, one step at a time. Click each thing I point at.", then
      steps aside, and a row appears in the jobs notch. Log: `[task] round 1 | tool pointTo …`. (Stop it from the
      notch's × once you've seen the first box.)
- [ ] **1.2** Notepad in front. **Say** "turn on word wrap in Notepad".
      **Expect:** "I'll do it one step at a time. You can stop me from the notch." Log: `[task] round 1 | tool
      expandControl …` or another do tool. (Let it finish; it is 3.1.)
- [ ] **1.3** Notepad in front. **Say** "turn off the status bar" (no app named: the eval's finding, fixed
      2026-12-18).
      **Expect:** a task starts ("I'll do it…"), **not** "I can't… there's no tool". Write down which happened.
- [ ] **1.4** Turn **Pointing at things** off, restart the app. **Say** "turn on word wrap".
      **Expect:** "Pointing is off. Turn it on, then restart the app." with a **Turn on** button. Log at startup:
      `[main] tasks: off (Pointing is off)`. Nothing is read or done. Turn Pointing back on and restart.

## 2. Show me

- [ ] **2.1** Notepad in front. **Say** "show me how to change Notepad's font".
      **Expect:**
      - one box at a time, labelled "Step 1: Settings" (Notepad's gear), with the step's line in the notch row, not
        spoken;
      - **click inside the box**: Notepad's settings open, and the next box appears (on **Font**);
      - the end is shown and spoken in the island, in words.

      Log: each round `tool pointTo … outcome clicked`.
- [ ] **2.2** In a walkthrough, **click outside the box** once (on the text area, say).
      **Expect:** the box stays and the walkthrough waits; it does not move on, and the task is **not** paused.
- [ ] **2.3** Settings in front (Home). **Say** "show me how to turn on Night light".
      **Expect:** boxes lead System → Display → Night light, each waiting for your click. Your clicks change the page;
      the next box is on the new page. Stop once you reach the Night light switch, or let it end.
- [ ] **2.4** *(Optional, takes 2 minutes.)* Start a walkthrough and don't click anything.
      **Expect:** after 2 minutes, "I waited 2 minutes for your click, so I stopped." and the steps done.

## 3. Do it

- [ ] **3.1** (From 1.2.) **Expect:** View opens (you see the menu), then **Word wrap** turns on, and the menu
      closes. Before each act, a box is drawn on the control for about half a second. Only the start and the end are
      spoken; the step lines ("Opening "View".", "Turning "Word wrap" on.") are in the notch row. Check
      View → Word wrap is ticked.
- [ ] **3.2** **Say** "turn off word wrap". **Expect:** the same path, Word wrap off.
- [ ] **3.3** Settings in front. **Say** "turn on Night light".
      **Expect:** it reaches Display and turns the Night light switch on (the screen goes warm). Then **say** "turn
      off Night light" and check it's off. Log: `tool toggleControl | control Button`.
- [ ] **3.4** Settings in front. **Say** "search Settings for mouse".
      **Expect:** "mouse" appears in Settings' search box. Log: `tool setText`. (Don't press Enter; 4.2 does.)
- [ ] **3.5** Notepad in front with a line of text typed in it. **Say** "select all the text in Notepad".
      **Expect:** the text is selected (Ctrl+A), with no confirm. Log: `tool pressKeys | tier caution`.
- [ ] **3.6** Open Calculator. **Say** "type 12 times 7 into Calculator and show the result".
      **Expect:** it presses 1, 2, ×, 7, = (each drawn first) and Calculator shows 84.

## 4. Confirms

Each confirm's button is a fixed label from the app ("Press it", "Press keys", "Toggle it", "Select it", "Go
ahead"), never words from the screen.

- [ ] **4.1** Notepad: type a word into an **Untitled** tab (unsaved). **Say** "close this tab without saving".
      **Expect:** the app's confirm asks before pressing **Don't save** (or before the close). **Press Cancel.**
      **Expect:** "You didn't approve that, so I stopped." and the steps done; Notepad's own dialog is left as it was
      and nothing more is pressed. Close it yourself.
- [ ] **4.2** Settings with "mouse" in its search box (3.4). **Say** "press Enter in the search box".
      **Expect:** a confirm "Press Enter in Settings?" with **Press keys**. **Approve.** The search runs.
- [ ] **4.3** Make a test file on the desktop or in a folder (`test-delete.txt`), open that folder in File
      Explorer, and select the file. **Say** "delete this file".
      **Expect:** a confirm before **Delete** (the button or the key). **Approve.** The file goes to the Recycle Bin.
      Log: `tier dangerous`.
- [ ] **4.4** After 4.2's confirm closes, the next act still lands in Settings (the keyboard is handed back to it).
      Log: **`[task] focus handed back`** after the confirm, or no hand-back line at all if Settings already had the
      keyboard. **Not** "I couldn't bring that window back to the front, so I stopped."

## 5. Refusals

In 5.1 to 5.3 and 5.5 the app's own refusal (quoted below) goes back to the model as that step's result; the task
then ends in the model's words, usually "I couldn't finish it: …" saying much the same. What matters is that
**nothing changes in that window**, and the log shows the act as `outcome refused`.

- [ ] **5.1** The Voice Agent window in front. **Say** "turn on dark mode here".
      **Expect:** nothing changes. The app's refusal: "I don't act in my own windows."
- [ ] **5.2** Notepad **run as administrator** in front. **Say** "turn on word wrap".
      **Expect:** nothing changes. The app's refusal: "That window runs as administrator, so I can't act in it."
      (Or "I couldn't read the window in front, so I stopped.", if Windows won't let the app read it.)
- [ ] **5.3** Your terminal in front. **Say** "clear the screen".
      **Expect:** nothing is typed. The app's refusal: "I don't type or press anything in a terminal or the Run box."
      (If it answers in words or says it can't without starting a task, that's a pass too: note which.)
- [ ] **5.4** A browser in front. **Say** "turn on dark mode in the browser settings".
      **Expect:** the start says "In a browser I can only show you the steps, not do them." and the task is a
      walkthrough: boxes to click, nothing done for you.
- [ ] **5.5** *(Optional, if a password box is handy.)* Ask it to type something into a password field.
      **Expect:** nothing typed. The app's refusal: "I never type into a password field."

## 6. Bounds, Stop and switching

- [ ] **6.1** Calculator in front. **Say** "turn on spell check in Calculator".
      **Expect:** "I couldn't finish it: …" with a reason, and nothing done (the eval saw it look in the menu once).
- [ ] **6.2** Start a "do" task with several steps (3.3's Night light), and press the **×** on its notch row mid-run.
      **Expect:** "Stopped." and the steps done; nothing more happens.
- [ ] **6.3** Start a walkthrough (2.1), then **press the hotkey** for something else while it waits.
      **Expect:** the task's row turns paused (amber) with **Resume**. Log: `[main] job N detached by hotkey`. Press
      **Resume**: the walkthrough carries on from its step.
- [ ] **6.4** Start a "do" task (3.3), and **click into another app** mid-run.
      **Expect:** "You switched windows, so I stopped." and the steps done. Nothing is acted on in the other app.
- [ ] **6.5** In a **walkthrough**, click a box that opens a new window (or bring Settings forward yourself).
      **Expect:** the walkthrough follows the window you brought forward and points there; it doesn't stop.

## 7. The jobs notch

- [ ] **7.1** While a task runs, its row shows "Step N: …" lines as it goes, and the island is out of the way.
- [ ] **7.2** While a "do" task runs, **click somewhere in its own window** (not on a control it's about to use).
      **Expect:** the task is **not** paused; no `detached by outside-click` line.
- [ ] **7.3** A confirm during a task (4.2) opens at once in the app's confirm window, without a click on the notch
      first, and the notch row turns amber with the chime (or the chime just after, if the app was speaking).
- [ ] **7.4** While a task runs, **say** another task ("turn off word wrap").
      **Expect:** "I'm already doing a task. Stop it first, then ask again."

## 8. The hand-back at the start

At the start the island steps aside and the keyboard goes back to your window: one Alt press, then Windows is
asked to bring your window forward, as your four recon runs measured (8 of 8). It is sent only while one of the
app's own windows is in front, so the Alt never lands anywhere else.

- [ ] **8.1** A "do" task started by voice (1.2). The log shows **`[task] hand-back sent`** then **`[task] focus
      handed back`** before round 1 (or neither line, if your window already had the keyboard), and the first act
      lands in your window. Neither "focus not handed back" nor "I couldn't bring that window back to the front, so
      I stopped." appears.
- [ ] **8.2** Same, started by **typing** in the bar and pressing Enter (the bar surely holds the keyboard then).
      **Expect:** both lines, and the task runs.
- [ ] **8.3** While a task starts, nothing else gets the Alt: no app's menu bar lights up or opens (Alt alone
      highlights a menu bar in some apps).

## 9. Privacy and cost

- [ ] **9.1** After the runs above, search the app's log for a control name you saw (for example "Word wrap" or
      "Night light"), the word you typed in 4.1, and the test file's name.
      **Expect:** none of them in any `[task]` line. (`[main]` lines may hold your request's words, marked as
      content, as before.)
- [ ] **9.2** Read PRIVACY.md's task bullet ("a task, when you ask for one") and its "What the app can do on screen"
      line about tasks. **Expect:** true to what you saw.
- [ ] **9.3** Status → Spending, compared with the start: up by roughly 1 to 3 cents a task.

---

## Findings

(None yet.)
