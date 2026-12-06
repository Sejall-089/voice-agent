# M38 — live verification checklist (by hand)

> **NOT YET RUN.** A ticked box means **a person at the keyboard watched it happen in the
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

- [ ] **0.1** Press the hotkey from Notepad and ask **"where do I change the font?"** with pointing
      on. **Expect:** the marker lands on the right control in Notepad, not on the island. The
      island moved to the top centre, so it now sits over a different part of the screen. The
      pointing snapshot is still taken before the island takes focus, and the island is still
      excluded from what pointing reads. *(Covered by tests only; not watched since M38.)*
- [ ] **0.2** Ask **"where is the volume?"** **Expect:** the box on the volume icon in the tray, as at
      taskbar pointing's close. The island is never near full-display size, so Do Not Disturb
      should not turn on (finding R.1). *(`island-recon` read the tray unchanged with the island up.
      Not watched.)*
- [ ] **0.3** Start a screen share (Teams, Meet, or Win+Shift+S). Press the hotkey. **Expect:** the
      island is not in the shared picture or the snip. *(`screen-talk-recon` passed with the island
      at the top. Not watched.)*

## 1. The island

- [ ] **1.1** Press the hotkey. **Expect:** the bar appears at the **top centre** of the screen,
      dropping in slightly from the top, not in the middle. It cannot be dragged.
- [ ] **1.2** Ask something with a long answer: **"summarize this"** with a long email or a page of
      text copied. **Expect:** the island grows **downward** as the answer arrives, its top edge
      staying where it was. A very long answer scrolls inside the card; the card never runs off
      the bottom of the screen.
- [ ] **1.3** Press Escape, then press the hotkey again. **Expect:** the island opens empty and
      small. **No flash of the previous answer**, not even for a frame (lesson 1.1: a hidden window
      keeps its last picture). *(`island-recon`: 0 flashes in 24 rounds with the size left alone
      through the hide. Not watched.)*
- [ ] **1.4** With a short answer showing, click on the desktop or an app **just below the
      island's card**. **Expect:** the click lands on what is underneath (a window comes forward, a
      desktop icon is selected); the island hides, as an outside click always hid the bar.
      *(`island-recon` hit-tested below the card. Not watched.)*
- [ ] **1.5** Ask something slow ("summarize this" on a long text) and click outside while it says
      thinking. **Expect:** the job goes to the status pill, as before M38 (M25).
- [ ] **1.6** The settings gear in the island's top-right corner. **Expect:** it opens Settings.
- [ ] **1.7** Change Windows' display scale or resolution while the app runs (or plug in or
      unplug a monitor, if you can). Press the hotkey. **Expect:** the island is still top-centre on
      the primary display, at the right size.

## 2. Questions and confirms, with the island at the top

- [ ] **2.1** Ask something that asks you a question (**"post my notes to slack"** with no
      channel remembered). **Expect:** the question shows above the input, the input takes your
      answer, and Enter sends it.
- [ ] **2.2** A send that needs a confirm (**"post this to #bugs"**). **Expect:** the confirm
      dialog appears **in front, readable, with both buttons clickable**, not under the island.
      Decline it. **Expect:** "nothing was sent", and nothing in Slack.
      *(`confirm-zorder-recon` ran with the island at the top. Not watched.)*
- [ ] **2.3** The same send started, then sent to the background (click outside while it plans).
      **Expect:** its confirm opens from the pill, in front and clickable. *(`pill-click-recon` and
      the `ask-recon` cases were NOT run: they send keys and clicks to the desktop.)*

## 3. The thread

Do three or four instructions in a row first, one of them spoken (hold the hotkey and talk).

- [ ] **3.1** Press the hotkey. **Expect:** your recent instructions above the input, **oldest at
      the top, newest just above where you type**. Each shows *typed* or *said*, what you asked,
      and the answer, cut to three lines with "…" when it is longer.
- [ ] **3.2** Click a long answer. **Expect:** it opens in full; click again and it closes. A link
      in an answer (from creating an issue) opens in your browser, and clicking it does not open or
      close the answer.
- [ ] **3.3** The "follow-ups can use this" mark. **Expect:** it is on your last few turns from the
      last 10 minutes, and **not** on a turn that ran in the background, or on one older than
      10 minutes. Then ask a follow-up ("and the second one?" after a summary). **Expect:** it uses
      a marked turn. *(The mark is computed by the planner's own function; tests pin that. Whether
      it matches what you expect is yours to say.)*
- [ ] **3.4** Type a new instruction while an answer is showing and press Enter. **Expect:** the
      answer that was showing **leaves the result line**, and appears in the thread once that turn
      has ended. It is never shown twice.
- [ ] **3.5** A failed or cancelled instruction (press Escape while one runs, or ask for something
      with no tool). **Expect:** it is in the thread with a quiet word, *cancelled* or *didn't work*.
- [ ] **3.6** "Earlier". **Expect:** the button is above the thread when there are turns older than
      10 minutes. Pressing it shows them under "Older — not used for follow-ups"; pressing it again
      (if you have more than 20 turns) loads more, oldest at the top.
      *(`history-recon`: 13 of 13 with fixture turns. Not watched with real history.)*
- [ ] **3.7** A background job's answer. Send something to the background, open the pill, read and
      dismiss it. Press the hotkey. **Expect:** that job's answer is in the thread, so it can still
      be read after the pill has cleared it.
- [ ] **3.8** Many turns: the thread scrolls inside the card, and the input and the current answer
      stay visible below it.

## 4. Speaking, with the thread showing

- [ ] **4.1** Hold the hotkey and speak an instruction while the thread is showing. **Expect:** the
      waveform and "listening…" as before; the previous answer leaves the result line; the spoken
      answer is captioned and shown as before (M37).

## 5. Settings → Your data

- [ ] **5.1** Open Settings → Your data. **Expect:** "Clear history…" beside "Delete all my data…",
      with the sentence saying what is kept.
- [ ] **5.2** Press "Clear history…" and choose **Cancel**. **Expect:** a Windows dialog titled
      "Clear history?", saying it deletes your past instructions and answers and empties the log
      file, that follow-up questions can't refer to anything from before, and that facts, settings,
      keys and anything running or in the status pill are kept. After Cancel: "Nothing was
      cleared.", and the thread is unchanged.

## 6. Clear history (run last: it really deletes)

- [ ] **6.1** Press "Clear history…" and confirm. **Expect:** "History cleared." (or a sentence
      naming what could not be finished, if another program had the data open).
- [ ] **6.2** Press the hotkey. **Expect:** **the thread is empty**: no turns and no "Earlier".
- [ ] **6.3** Ask a follow-up ("and the second one?"). **Expect:** the app does not answer from
      anything before the clear.
- [ ] **6.4** Ask **"what's the team channel?"** **Expect:** the fact you remembered before is still
      there.
- [ ] **6.5** Open the data folder (Settings → Open data folder → `logs`). **Expect:** the log
      starts with one `[settings] cleared history: N turns, M log rows` line and nothing from
      before it, and there is no `voice-agent.1.log`.
- [ ] **6.6** A job still in the status pill when you clear. **Expect:** it is still in the pill
      afterwards (kept on purpose) and in the thread. Dismiss it and clear again: then it is gone.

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

<!-- Filled in only from what the person who ran it reports. One entry per finding: what was
seen, the cause if known, whether it is fixed, and whether the fix was re-watched live. -->
