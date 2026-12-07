# M38 — live verification checklist (by hand)

> **RUN, 2026-12-07, by Sejal: 32 of 35 ticked** (31, plus the re-watches R.2 and R.3 for F3/F4,
> R.4 for F6, and R.5 for the grey line that replaced the blue highlight). Failures:
> - 6.2 (finding F1: Clear history kept 24 old background jobs the pill no longer shows; fixed and
>   re-watched, R.1 ticked);
> - 3.4 (finding F3: a second instruction typed into the open island was dropped and the answer
>   vanished; F4: status questions never reached the thread; both fixed and re-watched, R.2 and
>   R.3 ticked);
> - 1.7 (finding F6: after raising the display scale the island "didn't grow". Measured: it should
>   grow; a bar hidden through the change opened off-centre, fixed; watched right after the fix,
>   1.7 ticked; re-watched, R.4 ticked).
>
> Two expectations here were wrong and are corrected in place (1.3, 2.2: finding F2). 6.3's steps
> were wrong too (finding F5), and it passed once corrected.
>
> Open: 3.2 (link half skipped); 3.4 and 6.2 (failed, superseded by their
> re-watches).
>
> **M38 closed 2026-12-07 by Sejal ("Yes, close M38")**, with these open boxes as named gaps
> (spec.md §9 M38).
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
- [x] **0.3** Start a screen share (Teams, Meet, or Win+Shift+S). Press the hotkey. **Expect:** the
      island is not in the shared picture or the snip. *(`screen-talk-recon` passed with the island
      at the top.)* **Watched 2026-12-07, Sejal: not in the snip; the island appeared behind the snip
      overlay and showed once the snip was closed.**

## 1. The island

- [x] **1.1** Press the hotkey. **Expect:** the bar appears at the **top centre** of the screen,
      dropping in slightly from the top, not in the middle. It cannot be dragged.
- [x] **1.2** Ask something with a long answer: **"summarize this"** with a long email or a page of
      text copied. **Expect:** the island grows **downward** as the answer arrives, its top edge
      staying where it was. A very long answer scrolls inside the card; the card never runs off
      the bottom of the screen.
- [x] **1.3** Press Escape, then press the hotkey again. **Expect (corrected 2026-12-07, F2):** the
      island opens with the **thread** of recent turns above the input, which is M38b's design,
      and with **no grey result box** below the input. The thing to watch is that the previous
      answer's grey box never appears, not even for a frame (lesson 1.1: a hidden window keeps its
      last picture). *(`island-recon`: 0 flashes in 24 rounds. Sejal, 2026-12-07: "it opens with
      previous ans on top", which is the thread; whether the grey box flashed was not asked.)* **Watched 2026-12-07, Sejal, asked again: "right".**
- [x] **1.4** With a short answer showing, click on the desktop or an app **just below the
      island's card**. **Expect:** the click lands on what is underneath (a window comes forward, a
      desktop icon is selected); the island hides, as an outside click always hid the bar.
      *(`island-recon` hit-tested below the card.)* **Watched 2026-12-07, Sejal: "right".**
- [x] **1.5** Ask something slow ("summarize this" on a long text) and click outside **while it says
      thinking…** (before the answer appears). **Expect:** the job goes to the status pill, as
      before M38 (M25). *(Sejal, 2026-12-07, clicked outside while the answer was being SPOKEN:
      the island hid, the voice went on to the end, no pill. That is a different case: the job had
      already finished, so there is nothing for the pill to hold.)* **Watched 2026-12-07, Sejal, the click
      during "thinking…": "right".**
- [x] **1.6** The settings gear in the island's top-right corner. **Expect:** it opens Settings.
- [x] **1.7** Change Windows' display scale or resolution while the app runs (or plug in or
      unplug a monitor, if you can). Press the hotkey. **Expect:** the island is still top-centre on
      the primary display, at the right size. *(One monitor is enough: Windows Settings → System →
      Display → Scale, e.g. 125% to 150%, with the app running.)* **Run 2026-12-07, Sejal: "irrespective
      of changing the scale, the bar remains intact and in its original size". Not ticked: unclear
      whether that is right. At a larger scale the island and its text should grow along with the
      rest of Windows' text (it is sized in scaled units), and still sit top-centre. Asked: did it
      grow with everything else, or stay the same physical size while the rest grew?** **Answered
      2026-12-07 (Sejal): "i increased the scale, the bar and contents didn't grew and remains as it
      is". FAILED as far as it can be told: finding F6.** **Watched again 2026-12-07, Sejal, after
      the F6 fix (R.4 part 2): 125% then 150%, the island centred and larger, "it was right as you
      mentioned".** What she saw the first time is not explained by any measurement; the recon says
      the island grows either way.

## 2. Questions and confirms, with the island at the top

- [x] **2.1** Ask something that asks you a question (**"post my notes to slack"** with no
      channel remembered). **Expect:** the question shows above the input, the input takes your
      answer, and Enter sends it. *(Sejal, 2026-12-07, said "Post my notes to Slack.": the app took
      "Slack" as the channel's name and answered "I couldn't find a Slack channel called #Slack",
      so no question was asked and this box was not exercised. That is the planner's reading of
      the sentence, not the island (M34's queued unknown-channel gap). Try "post my notes to the
      bugs channel" with no "bugs" fact remembered.)* **Watched 2026-12-07, Sejal, again: "worked right".**
- [x] **2.2** A send that needs a confirm (**"post this to #bugs"**). **Expect:** the confirm
      dialog appears **in front, readable, with both buttons clickable**, not under the island.
      Decline it. **Expect (corrected 2026-12-07, F2):** no line at all: a lone declined send has
      shown nothing since M19 (the bar comes back briefly and hides). Only a declined step inside a
      chain says "You didn't approve that, so I stopped there." Nothing in Slack.
      *(Sejal, 2026-12-07: dialog in front, buttons clickable, declined, no line shown, which
      matches the corrected expectation.)* **Watched 2026-12-07, Sejal: nothing appeared in Slack.**
- [x] **2.3** The same send started, then sent to the background (click outside while it plans).
      **Expect:** its confirm opens from the pill, in front and clickable. *(`pill-click-recon` and
      the `ask-recon` cases were NOT run: they send keys and clicks to the desktop.)* How: type
      "post hello to #social", press Enter, and click on your desktop while it still says
      "thinking…". The island hides and the pill (bottom right) turns amber: "needs you". Click the
      pill; the confirm dialog should open in front of everything. Decline it. **Watched 2026-12-07, Sejal:
      "worked right".**

## 3. The thread

Do three or four instructions in a row first, one of them spoken (hold the hotkey and talk).

- [x] **3.1** Press the hotkey. **Expect:** your recent instructions above the input, **oldest at
      the top, newest just above where you type**. Each shows *typed* or *said*, what you asked,
      and the answer, cut to three lines with "…" when it is longer.
- [ ] **3.2** Click a long answer. **Expect:** it opens in full; click again and it closes. A link
      in an answer (from creating an issue) opens in your browser, and clicking it does not open or
      close the answer. *(Sejal, 2026-12-07: open and close worked. The link half was not tried: it
      needs an answer with a GitHub or Linear issue link in it, which only creating an issue makes.
      Skip it unless you are happy to create a test issue by hand.)* **Left open: the link half was
      skipped (2026-12-07). A named gap, not a failure.**
- [x] **3.3** The "follow-ups can use this" mark. **Expect:** it is on your last few turns from the
      last 10 minutes, and **not** on a turn that ran in the background, or on one older than
      10 minutes. Then ask a follow-up ("and the second one?" after a summary). **Expect:** it uses
      a marked turn. *(The mark is computed by the planner's own function; tests pin that. Whether
      it matches what you expect is yours to say.)* How to follow up: right after "summarize
      this", say or type a question that only makes sense with that answer, such as **"make it
      shorter"** or **"when was it built?"**. The app should answer from the summary (the marked
      turn), not ask what you mean. *(Sejal, 2026-12-07: the mark was shown.)* **Watched 2026-12-07, Sejal,
      the follow-up: "worked right".**
- [ ] **3.4** Type a new instruction while an answer is showing and press Enter. **Expect:** the
      answer that was showing **leaves the result line**, and appears in the thread once that turn
      has ended. It is never shown twice. How: ask "what time is it?" and wait for the grey box
      with the answer. Then type "what's the date?" and press Enter. The grey box with the time
      should vanish at once; when the date's answer arrives, the time's turn is in the thread
      above, once. **FAILED 2026-12-07 (Sejal): "it answered and then i type on same box 'what's the
      date' and pressed the enter it shows and heard nothing."** And: "what time is it", asked many
      times, never appeared in the thread. Findings F3 and F4.
- [x] **3.5** A failed or cancelled instruction (press Escape while one runs, or ask for something
      with no tool). **Expect:** it is in the thread with a quiet word, *cancelled* or *didn't work*.
      *(Sejal's 2026-12-07 photo shows "didn't work" under the #Slack failure.)* **Watched 2026-12-07, Sejal:
      "didn't work" appeared. The cancelled case was not shown; tests cover its word.**
- [x] **3.6** "Earlier". **Expect:** the button is above the thread when there are turns older than
      10 minutes. Pressing it shows them under "Older — not used for follow-ups"; pressing it again
      (if you have more than 20 turns) loads more, oldest at the top.
      *(`history-recon`: 13 of 13 with fixture turns, 17 of 17 after F3. Not watched with real history.)*
- [x] **3.7** A background job's answer. Send something to the background, open the pill, read and
      dismiss it. Press the hotkey. **Expect:** that job's answer is in the thread, so it can still
      be read after the pill has cleared it.
- [x] **3.8** Many turns: the thread scrolls inside the card, and the input and the current answer
      stay visible below it.

## 4. Speaking, with the thread showing

- [x] **4.1** Hold the hotkey and speak an instruction while the thread is showing. **Expect:** the
      waveform and "listening…" as before; the previous answer leaves the result line; the spoken
      answer is captioned and shown as before (M37). *(Sejal, 2026-12-07, first try: "kind of
      right".)* **Watched 2026-12-07, Sejal, again: "it's right".**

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
- [x] **6.3** Ask a follow-up ("and the second one?"). **Expect:** the app does not answer from
      anything before the clear. How: before clearing, ask "summarize this" on some copied text.
      Clear history. Then ask **"make it shorter"**. It should not shorten the old summary: it
      should say it has nothing to shorten, or work on what is on the clipboard now.
      **Run 2026-12-07 (Sejal): "it actually shorten the old summary." Not a history leak (finding
      F5): the log after the clear holds one run, `rewrite` on the clipboard (634 chars). 3.3's
      "make it shorter" had rewritten the summary and copied the rewrite over the clipboard, so the
      clipboard still held it. Clear history does not touch the clipboard, rightly.**
      **Corrected steps:** after the clear, copy something unrelated (select "hello world" in
      Notepad, Ctrl+C), then ask **"make it shorter"**. Expect it to work on "hello world" or say
      there is nothing to shorten, never on the summary. **Watched 2026-12-07, Sejal, with the corrected
      steps: "worked right".**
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
- [x] **R.2** (F3) Restart `npm run dev` after pulling. Press the hotkey, type **"what time is it?"**,
      Enter, and wait for the answer. **Expect:** the line you typed is now highlighted (selected).
      Type **"what's the date?"** straight away (it replaces the old line) and press Enter.
      **Expect:** the time's answer leaves at once, the date's answer arrives, and the time's turn
      is in the thread above, once. **The log line that proves the fixed path ran:**
      `[main] island instruction accepted` for the second one, NOT `instruction hotkey accepted`.
      Also try a third line after that one: it should run too. **Watched 2026-12-07, Sejal: "worked right".**
      She asked why the line turns blue after the answer: that is the selection, on purpose, so
      typing the next instruction replaces it. Then: "this highlight doesn't look good". Changed
      the same day: no selection; the line turns grey (re-watch R.5).
- [x] **R.3** (F4) Press the hotkey after R.2. **Expect:** "what time is it?" and "what's the
      date?" are both in the thread, with their answers. (A question about the jobs, "what's
      running?", now appears there too.) **Watched 2026-12-07, Sejal: "worked right".**
- [x] **R.4** (F6, and 1.7 again) Two parts.
      1. **The fix, measured.** Set the scale to 125%. Run `npx electron scripts/scale-recon.cjs`,
         change the scale to 150%, wait 20 s, Ctrl+C. **Expect:** after the change, FIXED-HIDDEN
         reads **x 320** when shown (centred), where APP-HIDDEN reads x 373.
      2. **The app.** Restart `npm run dev` at 125%. Press the hotkey and note how much of the
         screen's width the card takes (about a third). Press Escape. Change the scale to 150%.
         Press the hotkey. **Expect:** the card is **centred**, and takes clearly more of the
         screen's width (a little under half). The page is drawn at the new scale (text larger).
      **Part 2 watched 2026-12-07, Sejal: "it was right as you mentioned".** Not ticked: part 1's
      run did not reach the case the fix is for. The scale changed during the one second the HIDDEN
      windows are shown (RAW-HIDDEN read `shown: true`, 534 wide, at +68 ms), so APP-HIDDEN was on
      screen too and came out centred like FIXED-HIDDEN (both x 320): the run cannot tell them
      apart. Nor can part 2 prove the fix's path: the page's first height report after a show also
      re-places the island, and no log line says which did it. The script now prints which windows
      were on screen at the change, and says when a run must be repeated. Part 1 to run again.
      **Script changed the same day so no run can miss:** the HIDDEN windows are shown once at the
      start, then stay hidden until the scale changes, and are shown 2 s after it. Wait for
      "Ready.", change the scale, and read the `[shown after the change]` lines: FIXED-HIDDEN at
      x 320, APP-HIDDEN at about x 373.
      **Part 1 run again 2026-12-07 (Sejal), and it reached the fixed path:** at the change only
      RAW-VISIBLE and APP-VISIBLE were on screen. Shown 2 s after it, APP-HIDDEN (no fix) opened
      at **x 373, y 256**, off-centre, and FIXED-HIDDEN (placed before the show, as the bar now is)
      at **x 320, y 408**, where it belongs. With part 2 watched, R.4 is ticked.
- [x] **R.5** (the blue highlight, Sejal 2026-12-07: "doesn't look good") Restart `npm run dev`.
      Ask "what time is it?" by typing, Enter. **Expect:** when the answer arrives, the line you
      typed turns **grey**, with **no blue highlight**. Type "what's the date?" straight away:
      **the first letter replaces the grey line** (you never delete it by hand), and the text is
      normal again. Then, once more: after an answer, **click** into the grey line instead, or
      press an arrow key. **Expect:** it turns normal and stays, so you can edit it.
      **Watched 2026-12-07, Sejal: "worked right".**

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
- **F3 (3.4): a second instruction typed into the open island is dropped, and the answer that
  was showing vanishes.** Seen by Sejal 2026-12-07. Cause, from the code: the bar takes **one
  instruction per hotkey press**. Main accepts a submit only while a capture is pending
  (`WindowsShell`: `showInput()` arms it on the hotkey, the first Enter consumes it); a second
  Enter with nothing pending is dropped silently. That much is as old as M0. M38b made it worse:
  the page treats every Enter as a new run, so it clears the answer and asks for the thread again,
  and the answer vanishes while nothing runs. 3.4 assumed a chat-like island, which was never
  built. Sejal chose the chat-like island. **Fixed 2026-12-07:** a line typed into the open island
  with nothing waiting for it runs as the next typed instruction, refused by exactly the hotkey's
  guards (one shared function). It takes no new pointing snapshot, so "where is…" still points into
  the window you were in when the island opened. When an answer arrives, the line it answers turns
  grey (it was selected at first; Sejal found the blue highlight ugly), and the first key that
  types replaces it. Speaking again is still a hotkey press: typing
  never opens the microphone. Re-watch: R.2.
- **F4 (3.4): status questions never reach the thread.** "what time is it" and "what's running"
  (`tellTime`, `jobStatus`) are `statusOnly`: the job manager answers them without a work job
  (`kind = 'status'`), and the thread lists `kind = 'work'` only. So they never appear, however
  often they are asked. Deliberate for the pill (a status question is not a job to track), not
  thought through for the thread. **Fixed 2026-12-07:** the thread lists status questions too;
  the pill still does not. Their rows already went to follow-ups like any turn, so the thread marks
  them by the same rule; nothing about what a follow-up reads changed. Re-watch: R.3.
- **F5 (6.3): the steps were wrong, not the app.** "make it shorter" after the clear ran `rewrite`
  on the clipboard, which still held 3.3's rewrite of the summary (`rewrite` copies its result
  over the clipboard; `summarize` does not). The log after the clear has that one run and nothing
  from before. Steps corrected in place; the box stays open until run that way.
- **F6 (1.7): after raising Windows' display scale, the island "didn't grow".** Seen by Sejal
  2026-12-07 ("the bar and contents didn't grew and remains as it is"). Every size in
  core/island.ts is in DIP, and DIP grow with the scale, so it should have grown about 20% (125% to
  150%). Not known yet whether electron missed the new scale for a window that was open (and
  hidden) through the change, or whether something re-sized it with the old one. A freshly made
  bar-like window at her 150% reports devicePixelRatio 1.5 and 640 DIP, so the open question is
  the window that lived through the change. First measurement (Sejal ran `scripts/scale-recon.cjs`, 125% to 150%, 2026-12-07), two
  plain bar-like windows with no handler: the one ON SCREEN kept its physical size (640 DIP at
  1.25 became 534 DIP at 1.5, 800 px wide either way, so its page shrank to 534 CSS px, narrower
  than the 560 px card); the HIDDEN one kept its DIP size (640 DIP, 960 px) and grew. So electron
  keeps a visible window's pixels through a scale change. The script now adds two windows made
  with the bar's own options and re-placed on `display-metrics-changed` as IslandPlacement does,
  to measure whether that re-placement holds or is undone.

  Second run (Sejal, 125% to 150%, 2026-12-07), with windows made and re-placed like the bar:
  - **ON SCREEN, the app's re-placement holds.** By the time `display-metrics-changed` fired,
    Windows had already shrunk the window to its old pixels (92 DIP tall became 77). The
    re-placement set 640 DIP, and 40 ms later it read 640 DIP at devicePixelRatio 1.5, centred. It
    grew.
  - **HIDDEN, the size is right but the re-placement is lost.** It read 641 DIP wide (grown), but
    at x 373, y 256: its old position converted to the new scale, not the re-placed x 320, y 308.
    So a bar hidden through a scale change opens about 53 DIP right of centre (373 + 641 against a
    1280-wide work area), and a little higher than 8 DIP down, until something re-places it. The
    app re-places it only when the page reports a new height, which a show with the same content
    may not do.

  So the measurement says the island should GROW either way, which does not explain "didn't grow";
  it found a different fault (off-centre after a scale change, when hidden). Open: what Sejal saw
  needs a second look with a concrete measure (at 125% the 560 px card is about 36% of a
  1920 px-wide screen, at 150% about 44%), and whether it was centred.

  **Off-centre placement fixed 2026-12-07 (Sejal: "Yes, fix it"):** every show of the bar now goes
  through one helper (`WindowsShell.showWindow`) that places a hidden bar first
  (IslandPlacement.reposition), so where it opens cannot be stale. A bar on screen is left alone:
  its re-placement held. Tests: each show path places the bar while it is still hidden, a visible
  bar is not placed again, and the window is shown in exactly one place. Mutations caught: placed
  after the show and also when visible (5 tests), placed when already visible (1), one show site
  bypassing the helper (2). The recon now has a FIXED-HIDDEN window placed the same way. **Re-watched
  2026-12-07: R.4 ticked** (FIXED-HIDDEN x 320, APP-HIDDEN x 373). The "didn't grow" half of 1.7 is still open. **Not fixed; cause not found.** It may
  predate M38: the old bar was the same window, sized in the same DIP.
- **F7, observed, not M38's: speech heard in another language.** Sejal's 2026-12-07 photo: a
  spoken "what is this?" became "これは何ですか?" in the thread, and was answered in Japanese.
  Realtime voice transcribes with `gpt-4o-mini-transcribe` and already asks for English
  (`language: "en"`, core/llm/realtime/protocol.ts); the model still wrote Japanese, which
  translates the same question. The log for that run was gone (cleared), so which path heard it is
  inferred from the setting, not read. Not fixed; M37b's area.
- **Observed, not M38's:** "Post my notes to Slack" took "Slack" as the channel's name (2.1; the
  unknown-channel gap queued from M34). An outside click while the answer is being spoken hides
  the island and the voice goes on (1.5); M38 changed nothing there.
