# M38 — live verification checklist (by hand)

> **PARTLY RUN, 2026-12-07, by Sejal: 16 of 31 ticked.** One failure: 6.2 (finding F1, Clear
> history kept 24 old background jobs the pill no longer shows; fixed 2026-12-07 and re-watched:
> R.1 ticked). Two
> expectations here were wrong and are corrected in place (1.3, 2.2: finding F2). Open: 0.3 not
> run; 1.3, 1.4, 1.5, 1.7, 2.1, 2.2, 2.3, 3.2, 3.3, 3.4, 3.5, 4.1, 6.3 to run again or explain;
> 6.2 failed.
>
> A ticked box means **a person at the keyboard watched it happen in the
> running app**: no test, eval or recon script earns a tick here. An open box means *not seen
> by a person*, not *failing*.
>
> M38 turns the command bar into the **island**: top centre, as tall as what it shows, still
> appearing only when summoned. It adds a **thread** of earlier instructions and answers above the
> input, and **Clear history** in Settings → Your data. `spec.md` §2 "Added after v0 (M38)" has
> the scope, §9 M38 the build record, ARCHITECTURE §4j the flow, PRIVACY.md what is kept.
>
> Written before the live pass: each item names what could actually be wrong. Every milestone
> since M10 has produced at least one live bug no fixture caught.
>
> **How results are marked:**
>
> - `[x]` **Human-verified**: a person saw it in the running app.
> - `[ ]` **Not yet watched**, including what only a test or recon script has shown.
>
> **Nothing here creates, posts or sends for real** except section 4's confirm items, which use a
> Slack send you approve by hand (or decline: both are listed). Clear history (section 6) really
> deletes your past instructions: run it last, and only when you are happy to lose them.

Run `npm run dev`. (The sandbox sets `ELECTRON_RUN_AS_NODE=1`; clear it first.) Restart it after
pulling: the main process is built once at startup.

**Before you start**

- A few instructions from today in the app already (any: "what time is it", a summarize). The
  thread shows only the last 10 minutes when it opens, so do a couple right before section 3.
- Notepad open, and a browser.
- Remember one fact before section 6 ("remember the team channel is bugs"), so you can check it
  survives Clear history.

---

## 0. Before anything: the regression checks

- [x] **0.1** Press the hotkey from Notepad and ask **"where do I change the font?"** with pointing
      on. **Expect:** the marker lands on the right control in Notepad, not on the island. The
      island moved to the top centre, so it now sits over a different part of the screen. The
      pointing snapshot is still taken before the island takes focus, and the island is still
      excluded from what pointing reads. **Watched 2026-12-07, Sejal: worked.**
- [x] **0.2** Ask **"where is the volume?"** **Expect:** the box on the volume icon in the tray, as at
      taskbar pointing's close. The island is never near full-display size, so Do Not Disturb
      should not turn on (finding R.1). **Watched 2026-12-07, Sejal: worked.**
- [ ] **0.3** Start a screen share (Teams, Meet, or Win+Shift+S). Press the hotkey. **Expect:** the
      island is not in the shared picture or the snip. *(`screen-talk-recon` passed with the island
      at the top. Not watched.)*

## 1. The island

- [x] **1.1** Press the hotkey. **Expect:** the bar appears at the **top centre** of the screen,
      dropping in slightly from the top, not in the middle. It cannot be dragged.
- [x] **1.2** Ask something with a long answer: **"summarize this"** with a long email or a page of
      text copied. **Expect:** the island grows **downward** as the answer arrives, its top edge
      staying where it was. A very long answer scrolls inside the card; the card never runs off
      the bottom of the screen.
- [ ] **1.3** Press Escape, then press the hotkey again. **Expect (corrected 2026-12-07, F2):** the
      island opens with the **thread** of recent turns above the input, which is M38b's design,
      and with **no grey result box** below the input. The thing to watch is that the previous
      answer's grey box never appears, not even for a frame (lesson 1.1: a hidden window keeps its
      last picture). *(`island-recon`: 0 flashes in 24 rounds. Sejal, 2026-12-07: "it opens with
      previous ans on top", which is the thread; whether the grey box flashed was not asked.)*
- [ ] **1.4** With a short answer showing, click on the desktop or an app **just below the
      island's card**. **Expect:** the click lands on what is underneath (a window comes forward, a
      desktop icon is selected); the island hides, as an outside click always hid the bar.
      *(`island-recon` hit-tested below the card. Not watched: the instruction was unclear.)*
- [ ] **1.5** Ask something slow ("summarize this" on a long text) and click outside **while it says
      thinking…** (before the answer appears). **Expect:** the job goes to the status pill, as
      before M38 (M25). *(Sejal, 2026-12-07, clicked outside while the answer was being SPOKEN:
      the island hid, the voice went on to the end, no pill. That is a different case: the job had
      already finished, so there is nothing for the pill to hold. The click during "thinking…" was
      not tried.)*
- [x] **1.6** The settings gear in the island's top-right corner. **Expect:** it opens Settings.
- [ ] **1.7** Change Windows' display scale or resolution while the app runs (or plug in or
      unplug a monitor, if you can). Press the hotkey. **Expect:** the island is still top-centre on
      the primary display, at the right size. *(One monitor is enough: Windows Settings → System →
      Display → Scale, e.g. 125% to 150%, with the app running. Not run yet.)*

## 2. Questions and confirms, with the island at the top

- [ ] **2.1** Ask something that asks you a question (**"post my notes to slack"** with no
      channel remembered). **Expect:** the question shows above the input, the input takes your
      answer, and Enter sends it. *(Sejal, 2026-12-07, said "Post my notes to Slack.": the app took
      "Slack" as the channel's name and answered "I couldn't find a Slack channel called #Slack",
      so no question was asked and this box was not exercised. That is the planner's reading of
      the sentence, not the island (M34's queued unknown-channel gap). Try "post my notes to the
      bugs channel" with no "bugs" fact remembered.)*
- [ ] **2.2** A send that needs a confirm (**"post this to #bugs"**). **Expect:** the confirm
      dialog appears **in front, readable, with both buttons clickable**, not under the island.
      Decline it. **Expect (corrected 2026-12-07, F2):** no line at all: a lone declined send has
      shown nothing since M19 (the bar comes back briefly and hides). Only a declined step inside a
      chain says "You didn't approve that, so I stopped there." Nothing in Slack.
      *(Sejal, 2026-12-07: dialog in front, buttons clickable, declined, no line shown, which
      matches the corrected expectation. Left open only for: was nothing posted in #social?)*
- [ ] **2.3** The same send started, then sent to the background (click outside while it plans).
      **Expect:** its confirm opens from the pill, in front and clickable. *(`pill-click-recon` and
      the `ask-recon` cases were NOT run: they send keys and clicks to the desktop.)* How: type
      "post hello to #social", press Enter, and click on your desktop while it still says
      "thinking…". The island hides and the pill (bottom right) turns amber: "needs you". Click the
      pill; the confirm dialog should open in front of everything. Decline it.

## 3. The thread

Do three or four instructions in a row first, one of them spoken (hold the hotkey and talk).

- [x] **3.1** Press the hotkey. **Expect:** your recent instructions above the input, **oldest at
      the top, newest just above where you type**. Each shows *typed* or *said*, what you asked,
      and the answer, cut to three lines with "…" when it is longer.
- [ ] **3.2** Click a long answer. **Expect:** it opens in full; click again and it closes. A link
      in an answer (from creating an issue) opens in your browser, and clicking it does not open or
      close the answer. *(Sejal, 2026-12-07: open and close worked. The link half was not tried: it
      needs an answer with a GitHub or Linear issue link in it, which only creating an issue makes.
      Skip it unless you are happy to create a test issue by hand.)*
- [ ] **3.3** The "follow-ups can use this" mark. **Expect:** it is on your last few turns from the
      last 10 minutes, and **not** on a turn that ran in the background, or on one older than
      10 minutes. Then ask a follow-up ("and the second one?" after a summary). **Expect:** it uses
      a marked turn. *(The mark is computed by the planner's own function; tests pin that. Whether
      it matches what you expect is yours to say.)* How to follow up: right after "summarize
      this", say or type a question that only makes sense with that answer, such as **"make it
      shorter"** or **"when was it built?"**. The app should answer from the summary (the marked
      turn), not ask what you mean. *(Sejal, 2026-12-07: the mark was shown; the follow-up was not
      tried.)*
- [ ] **3.4** Type a new instruction while an answer is showing and press Enter. **Expect:** the
      answer that was showing **leaves the result line**, and appears in the thread once that turn
      has ended. It is never shown twice. How: ask "what time is it?" and wait for the grey box
      with the answer. Then type "what's the date?" and press Enter. The grey box with the time
      should vanish at once; when the date's answer arrives, the time's turn is in the thread
      above, once.
- [ ] **3.5** A failed or cancelled instruction (press Escape while one runs, or ask for something
      with no tool). **Expect:** it is in the thread with a quiet word, *cancelled* or *didn't work*.
      *(Sejal's 2026-12-07 photo shows "didn't work" under the #Slack failure. Not ticked: she said
      the step was unclear, so it is hers to confirm. The cancelled case is not shown.)*
- [x] **3.6** "Earlier". **Expect:** the button is above the thread when there are turns older than
      10 minutes. Pressing it shows them under "Older — not used for follow-ups"; pressing it again
      (if you have more than 20 turns) loads more, oldest at the top.
      *(`history-recon`: 13 of 13 with fixture turns. Not watched with real history.)*
- [x] **3.7** A background job's answer. Send something to the background, open the pill, read and
      dismiss it. Press the hotkey. **Expect:** that job's answer is in the thread, so it can still
      be read after the pill has cleared it.
- [x] **3.8** Many turns: the thread scrolls inside the card, and the input and the current answer
      stay visible below it.

## 4. Speaking, with the thread showing

- [ ] **4.1** Hold the hotkey and speak an instruction while the thread is showing. **Expect:** the
      waveform and "listening…" as before; the previous answer leaves the result line; the spoken
      answer is captioned and shown as before (M37). *(Sejal, 2026-12-07: "kind of right". What
      was off is not yet known.)*

## 5. Settings → Your data

- [x] **5.1** Open Settings → Your data. **Expect:** "Clear history…" beside "Delete all my data…",
      with the sentence saying what is kept.
- [x] **5.2** Press "Clear history…" and choose **Cancel**. **Expect:** a Windows dialog titled
      "Clear history?", saying it deletes your past instructions and answers and empties the log
      file, that follow-up questions can't refer to anything from before, and that facts, settings,
      keys and anything running or in the status pill are kept. After Cancel: "Nothing was
      cleared.", and the thread is unchanged.

## 6. Clear history (run last: it really deletes)

- [x] **6.1** Press "Clear history…" and confirm. **Expect:** "History cleared." (or a sentence
      naming what could not be finished, if another program had the data open).
- [ ] **6.2** Press the hotkey. **Expect:** **the thread is empty**: no turns and no "Earlier".
      **FAILED 2026-12-07 (Sejal): the thread was empty, but "Earlier" showed past turns.** Finding
      F1.
- [ ] **6.3** Ask a follow-up ("and the second one?"). **Expect:** the app does not answer from
      anything before the clear. How: before clearing, ask "summarize this" on some copied text.
      Clear history. Then ask **"make it shorter"**. It should not shorten the old summary: it
      should say it has nothing to shorten, or work on what is on the clipboard now.
- [x] **6.4** Ask **"what's the team channel?"** **Expect:** the fact you remembered before is still
      there.
- [x] **6.5** Open the data folder (Settings → Open data folder → `logs`). **Expect:** the log
      starts with one `[settings] cleared history: N turns, M log rows` line and nothing from
      before it, and there is no `voice-agent.1.log`.
- [x] **6.6** A job still in the status pill when you clear. **Expect:** it is still in the pill
      afterwards (kept on purpose) and in the thread. Dismiss it and clear again: then it is gone.

## R. Re-watch after a fix

- [x] **R.1** (F1) Restart `npm run dev` after pulling. Settings → Your data → Clear history →
      confirm. Press the hotkey. **Expect:** **no "Earlier" button** and no turns (unless
      something is in the pill right now). **The log line that proves the fixed path ran:** the
      new log's first line is `[settings] cleared history: N turns, …` with **N of 24 or more**
      (the 24 old jobs the first version kept). A small N with "Earlier" still there means the fix
      did not reach them. **Watched 2026-12-07, Sejal: "cleared 26 turns, no Earlier now".** 26 is
      the 24 old jobs plus two from her own runs since, so the fixed path reached them.

---

## Known gaps, so nobody mistakes them for failures while testing

- The island lives on the **primary display only**, as the bar did; a second monitor is out of
  M38's scope (spec §2).
- Older turns load from the **"Earlier" button, not by scrolling to the top**: a load started by
  scrolling would move what you are reading (spec §9 M38b).
- Instructions from **before M23** (2026-10) are not in the thread: they were never given a job
  row. Clear history still deletes them.
- The page reads the thread **twice when the island opens** (once as it mounts, once on show); the
  later answer wins. Harmless; recorded by `history-recon`.
- After Clear history, some text **may stay in the data file** if another program had it open; the
  app says so and the next Clear finishes it.
- `pill-click-recon` and the `ask-recon` cases were not re-run for the island: they drive the real
  desktop with keys and clicks. Section 2 is where a person covers them.

---

**Findings**

- **F1 (6.2): Clear history left old turns behind "Earlier".** Seen by Sejal 2026-12-07. Cause,
  found by counting the rows left in her `memory.db` (counts and states only, no text): 24 jobs
  from about 45 days ago, all background and never dismissed. 15 were cancelled before any step
  ran, which the pill never shows; 9 were done and seen, which faded from the pill long ago.
  `clearHistory` kept every background job not dismissed (`background AND NOT acknowledged`),
  which is wider than "still in the status pill", the rule the dialog states. **Fixed
  2026-12-07:** Clear history now keeps exactly the jobs the pill's own rule shows (`isShown`,
  core/jobs/pill.ts), so the two cannot disagree; a job the pill does not show cannot be written
  back, because the pill is the only way to mark one seen or dismissed. A test walks each branch
  of that rule (4 gone, 6 kept); the old rule put back fails it. **Re-watched 2026-12-07 (R.1):
  "cleared 26 turns", and no "Earlier" afterwards.**
- **F2 (1.3, 2.2): two expectations in this checklist were wrong, not the app.** 1.3 was written
  as if the island opened blank; since M38b it opens with the thread, by design. 2.2 promised a
  "nothing was sent" line; a lone declined send has shown nothing since M19. Both corrected in
  place. (Whether a declined send SHOULD say something is a separate question; it is not
  changed here.)
- **Observed, not M38's:** "Post my notes to Slack" took "Slack" as the channel's name (2.1; the
  unknown-channel gap queued from M34). An outside click while the answer is being spoken hides
  the island and the voice goes on (1.5); M38 changed nothing there.
