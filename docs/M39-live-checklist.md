# M39 — live verification checklist (by hand)

> **LIVE PASS 1 (Sejal, 2026-12-08): 13 of 74 ticked.** Sections 0 and 1 were run. 1.6 and 1.8
> did not go as written, and 1.13 could not be run (Findings F8, F10, F11). Sections 2 to 8 have not
> been run yet. Eleven findings.
>
> **M39i (built 2026-12-09): the fixes for F1–F7, F9 and F11, on Sejal's design calls.** They are
> built and tested, not yet watched: section 9 holds one re-watch box per fix (14 new boxes, 88 in
> all). F8 stays queued with M34; F10 is settled by rewriting 1.8's expectation. Re-run section 1,
> then section 9, then go on from section 2.
>
> **LIVE PASS 2 (Sejal, 2026-12-10): 25 of 91 ticked.** Section 1 was re-run and section 9 watched.
> 1.8 and eleven of section 9's fourteen boxes are ticked. 9.9, 9.12 and 9.13 stay open because her
> own notes on them found faults (P1, P4, P5). Five findings, P1–P5. Built 2026-12-10, with
> re-watch boxes in the new section 10 (3 boxes, 91 in all):
> - P1 and P5, fixed;
> - P2, built on her design call.
>
> P4 is left as it is on her call.
>
> **SECTION 10 RE-WATCH (Sejal, 2026-12-10): 30 of 91 ticked.** 10.1, 10.2 and 10.3 all worked,
> and they close 9.13 and 9.9 as written. P1, P2 and P5 are re-watched. Of section 9 only 9.12
> stays open (P4).
>
> **1.13 AND 1.15 (Sejal, 2026-12-10): 32 of 91 ticked.** Both worked. Section 1's open boxes are
> now 1.6 (F8, queued with M34) and 1.14 ("will do later"). Next: 1.14 when she is ready, and on
> from section 2.
>
> **9.12, 2.1–2.4 (Sejal, 2026-12-10): 35 of 92 ticked.** 9.12, 2.1 and 2.2 worked, so section 9 is
> complete. 2.3 could not be run as written: `POINTING_ENABLED=1` in her `.env` held Pointing on
> while the switch moved (finding P6). That is fixed, with re-watch box 10.4 (92 boxes now). 2.4
> needs the installed build; how to run it is under the box.
>
> **10.4 AND 2.3 (Sejal, 2026-12-10): 37 of 92 ticked.** Both worked: the held switch was greyed
> out with its line named, and with the line blanked, Pointing off gave the "Turn on" reply. P6 is
> closed. Section 2 has only 2.4 left (installed build). Next: 1.14 when she is ready, and on from
> section 3.
>
> **P7 AND P8 (Sejal, 2026-12-10): 37 of 94.** Her pointing photos were two findings. P7: the
> marker was drawn over the Voice Agent window, which she had opened while it thought. That is
> fixed, re-watch 10.5. P8: the same question in front of Claude was answered once from the
> taskbar. That read a near-empty window instead of Claude's. The cause is not yet pinned down,
> and the log now names the window's class: watch 10.6.
>
> **10.5 AND 10.6 (Sejal, 2026-12-10): 39 of 95.** Both worked. 10.6 pointed at Claude's
> microphone each time, so P8 did not come back; it stays noted, and the log will name the window
> if it does. On her say, the window is now also checked at the moment the marker draws (P7's gap):
> re-watch 10.7.
>
> **10.7 (Sejal, 2026-12-10): 40 of 95.** Worked. P7 is closed, its gap included. Section 10 is
> complete. Next: 1.14 when she is ready, and on from section 3.
>
> **1.14, 3.1–3.6 (Sejal, 2026-12-10): 46 of 95.** 1.14 and 3.1–3.5 worked. 3.6 found P9: over an
> elevated Notepad, Enter did not finish dictation, which ran on to the 90 s cap. The cause is
> being narrowed down: her run of `scripts/hotkey-mechanism-recon.cjs --listen 20` is next.
>
> **P9 FIXED (2026-12-10).** Her listen run: Enter reached the script from the ordinary Notepad and
> not from the elevated one. Windows gives this app no keys while a window run as administrator is
> in front. Dictation now reads the window's integrity level at Ctrl+M and refuses such a window
> before recording. 3.6 is rewritten for that; re-watch it.
>
> **3.6 AND SECTION 4 (Sejal, 2026-12-10): 55 of 97.** 3.6 worked: P9 is closed. Section 4 worked,
> except the bell. P10: with the chime on she heard none, so 4.8 stays open, and the log now says
> what the chime decided. P11: the list's scroll bar stuck out past its rounded corners. That is
> fixed, re-watch 10.8.
>
> **10.8 AND 10.9 (Sejal, 2026-12-10): 58 of 97.** Both worked. Her log: `chime for job-…: played`,
> and she heard it. With 4.8's mute half already watched, 4.8 is ticked too. Sections 1–4, 9 and 10
> are done except 1.6 (F8) and 2.4 (installed build). Next: section 5.
>
> **SECTION 5 (Sejal, 2026-12-10): 67 of 97.** "Section 5 worked right." 5.7 (a real send to Slack,
> optional) is left open until she says she sent one. Next: section 6.
>
> **SECTION 6 (Sejal, 2026-12-10): 73 of 97.** 6.1, 6.2 and 6.5–6.8 worked. 6.3 and 6.4 were unclear
> as written and are rewritten as steps. Her terminal showed all six pointing runs released by
> the voice naming the target, so neither the no-voice path nor the safety net had run yet.
>
> **6.3 AND SECTION 7 (Sejal, 2026-12-10): 88 of 97.** 6.3 worked. Section 7 worked but 7.12 (she
> did not know which field to change; rewritten with one) and 7.15 (Clear history, optional and
> destructive, not tried).
>
> **7.12 AND 8.1 (Sejal, 2026-12-10): 90 of 97.** Both worked. 8.2 is rewritten with a question to
> ask. Three photos from outside the checklist: one is F2 again (notepad-font checklist, queued),
> two are a new finding, P12 (below).
>
> **8.2 (Sejal, 2026-12-10): 91 of 97.** Worked: the GitHub link in History opened in her browser.
>
> **CLOSED (Sejal, 2026-12-10: "close M39 with these as open gaps"): 91 of 97 ticked.** The six
> open boxes are M39's named gaps, as they stand: 1.6 (waits on F8, queued with M34), 2.4 (the
> installed build), 5.7 (a real Slack send, optional), 6.4 (the fallback, seen only by chance;
> tests cover it), 7.15 (Clear history for real, optional) and 8.3 (the click recons, on her say).
> Carried out of M39: P12 (a link request refused), deferred to her capabilities plan; P3 with F8
> to M34; P8 not reproduced, its log line kept.
>
> A ticked box means **a person at the keyboard watched it happen in the
> running app**: no test, eval or recon script earns a tick here. An open box means *not seen
> by a person*, not *failing*.
>
> M39 is **the notch**. The command bar is redrawn as a MacBook-style notch at the top centre, one
> state at a time (M39b). Dictation shows in it as states (M39c). The bottom-right status pill is
> replaced by a compact notch with a hover list (M39d). The confirm dialog is the app's own window
> (M39e). The pointer flies out of the notch and traces a box, timed to the sentence that names the
> target (M39f). Settings is the **Voice Agent** window, with History in it (M39g). `spec.md` §2
> "Added after v0 (M39)" has the scope, §9 M39a to M39g the build record and each slice's limits,
> and `docs/M39-plan.md` the agreed design (Part A).
>
> Written before the live pass: each item names what could actually be wrong. Every milestone
> since M10 has produced at least one live bug no fixture caught.
>
> **How results are marked:**
>
> - `[x]` **Human-verified**: a person saw it in the running app.
> - `[ ]` **Not yet watched**, including what only a test or recon script has shown.
>
> **Nothing here creates, posts or sends for real except what you approve by hand.** Section 5's
> sends go to your Slack only if you press Send yourself; each box says when to Cancel instead.
> 7.15 (Clear history) really deletes your past instructions: run it last, and only if you are
> happy to lose them. **Never confirm 7.16 (Delete all my data)**: it is checked with Cancel only.

Run `npm run dev`. (The sandbox sets `ELECTRON_RUN_AS_NODE=1`; clear it first.) Restart it after
pulling: the main process is built once at startup. Keep the terminal in view: most boxes name the
console line that proves their path ran. A box whose line never appears has not been tested, even
if the screen looked right (CLAUDE.md, R.3).

**Before you start**

- `.env` (or the Voice Agent window): `OPENAI_API_KEY`, Slack set up (a bot token or a webhook with
  `SLACK_WEBHOOK_CHANNEL`, quoted if it starts with `#`), the voice files downloaded (Voice and
  privacy → Voice), and Pointing **on** for section 6.
- Notepad open, a browser open, and something on the clipboard you do not mind being replaced.
- A few instructions already in History (any: "what time is it", "summarize my clipboard"), one
  of them with a long answer and one with a link (a GitHub or Linear create from an earlier day is
  ideal; do not make a new one for this).
- To see the motion at its normal speed, Windows animations ON (Settings → Accessibility → Visual
  effects → Animation effects). 1.15 and 6.8 turn them off on purpose.

---

## 0. Before anything: the regression checks

- [x] **0.1** From Notepad, press the hotkey and ask **"where do I change the font?"**.
      **Expect:** the pointer lands on Notepad's Settings (gear), not on the notch, and its words say
      so (notepad-font finding 1, re-watched 3 of 4 before M39). *M39f rebuilt the marker and M39b
      the island it must keep clear of.*
- [x] **0.2** Ask **"send 'checklist test' to #social"** (or your webhook's channel) and press
      **Cancel** in the confirm. **Expect:** nothing reaches Slack. The notch says "Cancelled.
      Nothing was sent." *M39e replaced the dialog; the gate itself must not have moved.*
- [x] **0.3** In Notepad, press **Ctrl+M**, say a short sentence, press Enter. **Expect:** the words
      are typed into Notepad, exactly once. *M39c moved dictation's feedback into the notch.*

## 1. The notch (M39b)

- [x] **1.1** Press the hotkey. **Expect:** a solid black notch at the top centre, its shoulders
      curving into the screen's top edge with **no grey seam** where they meet the body. Inside it,
      only the input, the mic and the gear: no chips, no "Earlier", no eye. *M39a measured no seam at
      150 % only; see 8.1 for the other scales.*
- [x] **1.2** Speak. **Expect:** five bars at the right edge move with your voice in **teal**, and
      the mic icon is teal. *The bars follow `recorder.level()`; no test or recon has a real voice.*
- [x] **1.3** Stop speaking and wait for the answer. **Expect:** your words in a grey line with an
      ear; the bars ease into a calm **violet** ripple, and a violet light sweeps along the grey line
      about every 1.7 s. No spinner and no "Thinking" word.
- [x] **1.4** Ask something with a short answer (**"what time is it?"**). **Expect:** the answer
      sits inside the black notch, and its words light from grey to white **as they are spoken**,
      staying lit. The bars fade while it speaks. *`caption-recon` showed this with fixture clips
      (10 of 10); not watched with a real voice.*
- [x] **1.5** Ask for something long (**"summarize what's on my clipboard"** with a long text
      copied). **Expect:** a slim notch on top and a light sheet under it (dark grey in dark mode)
      that scrolls; the words light as spoken. A link in it opens in your browser.
- [ ] **1.6** Ask something that needs a question back (**"send this to Slack"** with no channel
      remembered). **Expect:** an **amber** line asking; your answer typed into the notch is used.
      Cancel any confirm that follows.
- [x] **1.7** Ask for a two-step chain (**"summarize my clipboard and post it to #social"**).
      **Expect:** the steps listed in the notch, the running one marked, then the confirm (section
      5). **Cancel** it. *`planner.notchLooks` covers the list; not watched.*
- [x] **1.8** Something that fails (with Wi-Fi off, any question). **Expect:** a **red** line.
      Something the app cannot do (**"order me a pizza"**): **an answer in words** saying it can't,
      drawn as an answer (white). *Rewritten at M39i (F10, Sejal's call): since M36 a reply the model
      writes in words is an answer; grey is only the refusal with no words. The red half was watched
      in pass 1.* **Watched in pass 2 (2026-12-10):** the red line with Wi-Fi off, and "I can't place a
      pizza order from here…" as a white answer.
- [x] **1.9** Press the hotkey and talk for **90 seconds**. **Expect:** one amber line, "Stopped at
      90 seconds · enter to run · esc to discard". Esc discards; nothing runs.
- [x] **1.10** Watch the shape change between states (typing → listening → thinking → answer).
      **Expect:** an easy morph of about 380 ms, with no bounce, no black or white flash, and the
      notch never jumping sideways. *`notch-page-recon` 386 of 386 on a stand-in; `notch-width-recon`
      0 of 12 moves.*
- [x] **1.11** With the notch open and short, click the desktop just beside it. **Expect:** the click
      reaches what is under it (the window is the shape's width, M39a). Then press the hotkey again.
- [x] **1.12** Ask "where do I change the font?" from a Notepad window you have moved to the **top**
      of the screen, so the island must move down to keep clear (notepad-font F3). **Expect:** the
      island floats lower as a rounded shape with **no shoulders**, and the marker is not covered.
- [x] **1.13** Switch Windows to dark mode, then light, and repeat 1.5. **Expect:** the notch stays
      black both times. *Since M39i there is no light sheet (F7): a long answer rolls inside the
      notch (9.9).* **Watched 2026-12-10:** worked.
- [x] **1.14** Restart with no OpenAI key (rename it in `.env` for one run, then put it back).
      **Expect:** the notch says "Add your OpenAI key to start" with an "Open settings" button,
      which opens the Voice Agent window on Accounts with the OpenAI card open and lit.
- [x] **1.15** Turn Windows animations **off** and press the hotkey, then ask something. **Expect:**
      the changes are quick (no long morph), and nothing is left half-drawn. Turn them back on.
      **Watched 2026-12-10:** worked.

## 2. "Not set up" replies (M39b, deep links M39g)

- [x] **2.1** With Linear not set up, ask **"file a Linear bug about the login button"**.
      **Expect:** Linear's logo in its own colours, the fixed sentence, and a white **Set up**
      button. No "Open Settings (the gear in this bar)" in the sentence.
- [x] **2.2** Press **Set up**. **Expect:** the Voice Agent window opens on **Accounts**, the Linear
      card **open, scrolled into view and lit** for about a second and a half. With the window
      already open on another page, the same: it moves to Accounts. *`look-recon` drove the deep
      link by message (Slack, open and lit); not from a real notch button.*
- [x] **2.3** Turn Pointing **off** and ask "where's the save button?". **Expect:** the pointer's
      blue arrow in place of a logo, the sentence, and a white **Turn on** button that opens Voice
      and privacy with the Pointing card lit.
      *Pass 2 (2026-12-10): not run as written (P6). From source, `POINTING_ENABLED=1` in `.env`
      holds Pointing on, whatever the switch says. To run it: change that line to
      `POINTING_ENABLED=` (blank), restart, switch Pointing off in Voice and privacy, restart if
      asked, then ask.*
- [ ] **2.4** (Packaged build only, `npm run build:win`; skip in dev.) Ask to add a calendar event.
      **Expect:** grey, Calendar's logo, no button.
      *How (2026-12-10):*
      1. `npm run build:win` makes `dist/Voice-Agent-Setup-1.0.0-beta.1.exe`. Install it.
      2. The installed app reads no `.env`, so add your OpenAI key in the Voice Agent window,
         under Accounts.
      3. Ask "add lunch tomorrow at 1 to my calendar".

      The installed version does not offer Google Calendar, so this checks the grey "not in this
      version" reply. It can wait for the release pass (M35); nothing in dev reaches it.

## 3. Dictation (M39c)

- [x] **3.1** In Notepad press **Ctrl+M**. **Expect:** a slim notch with a **green** keyboard icon,
      "Dictating into Notepad", the bars moving with your voice, and an "Enter" hint. Console:
      `[dictate] hotkey accepted`.
- [x] **3.2** Keep talking to 80 seconds. **Expect:** amber "10 seconds left".
- [x] **3.3** Press Enter. **Expect:** "Writing down what you said…", then "Typing into Notepad…",
      then "Typed N words into Notepad" (the words NOT repeated in the notch), folding away after
      about 4 s. Console: `[dictate] typed N words`, and never the words themselves.
- [x] **3.4** Ctrl+M, say nothing, Enter. **Expect:** grey "Didn't catch that. Nothing was typed."
      Console: `[dictate] nothing heard`.
- [x] **3.5** Ctrl+M in Notepad, speak, then click into another window before pressing Enter.
      **Expect:** red "Focus moved to another window, so nothing was typed." and a **Copy what you
      said** chip; it stays about 12 s. Press the chip: it reads "Copied", and pasting gives your
      words. Console: `[dictate] refused, focus moved before typing`, then `[dictate] copied what
      was said to the clipboard (N characters)`.
- [x] **3.6** Ctrl+M into an app running **as administrator** (an elevated Notepad). **Expect
      (rewritten 2026-12-10, P9):** nothing is recorded. The notch shows grey "Notepad runs as
      administrator, so I can't type into it. Nothing was recorded.", with no Copy chip, and folds
      after about 12 s. Console: `[dictate] refused, the window runs as administrator`. Then Ctrl+M
      in an ordinary Notepad still dictates as in 3.1.
      *Pass 2 (2026-12-10): not as first written (P9). Enter did not finish the dictation; it
      recorded on to the 90 s cap.*

## 4. Background jobs in the compact notch (M39d)

Start a job that runs in the background: ask for a summary, then press the hotkey again for
something else while it works (or press Esc while it thinks).

- [x] **4.1** **Expect:** a compact notch at the top centre (no pill at the bottom right): the job's
      app icon, a spinner and a verb. After about 4 s it folds to the icon and a dot. When the
      island opens, the compact notch is hidden under it, and is back when the island goes. *Since
      M39i the compact notch is only its dot while the island is up (a narrow island no longer
      covers its full label); 9.14.*
- [x] **4.2** When the job finishes. **Expect:** blue "Answer ready", folding to the dot after 4 s;
      the notch stays until you have seen it (M26: done stays until seen).
- [x] **4.3** Rest the mouse on it. **Expect:** the list opens on hover (no click needed), with
      "Clear all" at the header's top-left and a bell at its right. Move away: it closes about a
      second later. Console: `pill hover enter`, then `pill list OPENED: …`.
- [x] **4.4** On a finished row press **Open**. **Expect:** its answer shows in the island as an
      answer, and the row leaves the list. Console: `pill action "open" on <id> -> opened`.
- [x] **4.5** Point at a row's button. **Expect:** it slides left and a × appears; × on a finished row
      removes it.
- [x] **4.6** Make a send wait in the background (**"send 'checklist test' to #social"**, then Esc
      before the confirm, so it waits in the notch). **Expect:** amber "Needs your OK". Open the list
      and press that row's **×**. **Expect:** nothing reaches Slack; the notch says "Cancelled.
      Nothing was sent." for a few seconds. Console: `pill action "cancel" on <id> -> cancelled`.
- [x] **4.7** With one waiting send AND some finished rows, press **Clear all**. **Expect:** only
      the finished and failed rows go; the waiting send stays. Then × it (nothing is sent).
- [x] **4.8** Press the bell. **Expect:** the needs-you chime is muted (no sound on the next
      waiting job); press again to unmute.
      *Pass 2 (2026-12-10): with the bell on she heard no chime (P10). The mute half worked. 10.9
      then played and was heard, so both halves are watched.*
- [x] **4.9** Change the display scale to **125 %**, then **200 %** (or the highest offered), with
      a job in the notch. **Expect:** the compact notch stays centred at the top, whole, at each.
      Put the scale back.

## 5. The confirm window (M39e)

Each box starts with **"send 'checklist test' to #social"** (or your channel).

- [x] **5.1** **Expect:** a window centred on the screen, no title bar, no subtitle: Slack's logo,
      the question (with "via your Slack webhook" and its note, if you use one), the exact text, and
      two equal filled buttons, **Cancel** then **Send**. The notch stays on screen behind it saying
      amber "Waiting for your OK". The window is in front of the notch.
- [x] **5.2** Press **Esc**. **Expect:** it closes; nothing sent; "Cancelled. Nothing was sent."
- [x] **5.3** Press **Enter** without touching anything. **Expect:** Cancel, exactly as 5.2.
- [x] **5.4** Press **Tab** twice. **Expect:** Cancel, then Send, each **lifting and glowing** in its
      own colour, with **no ring**. Then Esc.
- [x] **5.5** Press **Alt+F4**. **Expect:** it closes as a Cancel; nothing sent.
- [x] **5.6** Ask while typing in Notepad (the hotkey, then the send). **Expect:** the confirm takes
      the keyboard from Notepad: Esc closes it, and no Esc reaches Notepad. Afterwards, note where
      the keyboard is (known limit: it can go to the notch, not back to Notepad).
- [ ] **5.7** **Only if you want a real message in Slack:** press **Send** (mouse, or Tab to it and
      Enter). **Expect:** the notch says "Sending…", then the result ("Sent to #social"). The text
      in Slack is exactly what the window showed.
- [x] **5.8** From a waiting row in the jobs list (as 4.6), press **Review…**. **Expect:** the same
      window, in front of the compact notch and the list. Cancel it.
- [x] **5.9** Ask a "where is" question and, while the marker is on screen, a send. **Expect:** the
      marker goes when the confirm opens, and the confirm is in front. Cancel.
- [x] **5.10** Every other button in the app with Tab (the jobs list, the Voice Agent window).
      **Expect:** the same lift and glow, no ring (focus style F).

## 6. The pointer (M39f)

- [x] **6.1** From Notepad ask **"where do I change the font?"** with the voice on. **Expect:** a blue
      cursor (white edge, upright) flies out of the notch on a curve, as the voice **starts the
      sentence naming the control**; it traces a snug rounded box round the control like a pen,
      a small ripple where it lands, then a light fill, a glow, and the name tag on the cursor's
      tail at the box's bottom-right corner. Console: `[main] pointer released: the voice started
      the sentence naming it`.
- [x] **6.2** The answer in the notch has a **blue dot** while the marker is up, gone with it.
- [x] **6.3** The pointer with the app's voice **off**. Steps: in `.env`, put `#` at the start of
      the `PIPER_EXE_PATH` and `PIPER_MODEL_PATH` lines; restart `npm run dev`; check the terminal
      says `[main] voice output disabled`. From Notepad ask "where do I change the font?".
      **Expect:** no voice; the cursor flies as soon as the answer appears in the notch. Terminal:
      `[main] pointer released: the answer showed, with no voice`. Then remove the two `#` and
      restart, so the voice is back.
- [ ] **6.4** The safety net: the voice speaks but never says the button's name. It cannot be made to
      happen on purpose (it depends on the model's wording), so this box is watched by chance. In
      any later pointing run, if the terminal's `[main] pointer released:` line ends with `the
      fallback, nothing released it in time` or `the voice ended before naming it`, check that the
      marker still drew, within about 3 seconds of the voice starting. Covered by
      `pointingCue.test.ts` and `markerLifecycle.test.ts` until then.
- [x] **6.5** Ask **"where is the volume?"** (a tray icon). **Expect:** the box is centred on the
      icon with an equal gap on every side, the cursor upright with its tip on the box's **right
      edge**, the tag **above**. **Take a photo and zoom it**: the box must sit on the volume icon,
      not one icon off (taskbar lesson R.1).
- [x] **6.6** Ask about a taskbar button (**"where's Notepad on my taskbar?"**). **Expect:** as 6.5.
- [x] **6.7** Ask about something the app cannot find (**"where is the warp drive?"**). **Expect:**
      words only in the notch, grey question line with a pointer icon, nothing drawn.
- [x] **6.8** With Windows animations **off**, 6.1 again. **Expect:** the box, fill and tag drawn at
      once, no flight.

## 7. The Voice Agent window (M39g)

- [x] **7.1** Point at the notch and press the gear that appears (M39i, F11). **Expect:** a window titled "Voice Agent", with the faint **Mica** tint
      of your wallpaper behind it while it is active, in light mode and again in dark mode. The
      sidebar shows History, Accounts, Voice and privacy, Your data, Status; it opens on History.
      *`look-recon` 137 of 137 drew every page, but its pictures cannot show Mica. `npx electron
      scripts/look-recon.cjs <build> <pngs> --mica` saves a desktop picture of it (the window takes
      focus about two seconds per theme).*
- [x] **7.2** The minimise, maximise and close buttons at the top right, in Windows' own style, with
      symbols readable in light and dark; drag the window by its top strip.
- [x] **7.3** **History:** your real entries, newest first, a heading per day, "said" or "typed",
      and red "didn't work" on a failed one. A long answer shows three lines with the third fading,
      and a click opens it; a **short answer is not faded**. The link in an answer opens in the
      browser. *`history-recon` 19 of 19 on fixtures.*
- [x] **7.4** Press the copy icon on an answer. **Expect:** a green check for a moment; pasting gives
      that answer. Console: `[settings] copied a history answer`.
- [x] **7.5** Press **Ask again** on an entry. **Expect:** the notch opens with that instruction in
      the box, caret at its end, in the typing look, and **nothing runs** until you press Enter.
      No microphone. Console: `[settings] ask again: the island opened with an earlier instruction`.
- [x] **7.6** Delete an entry. **Expect:** it is gone at once, and "Deleted. Undo" shows. Press
      **Undo** within 5 s: it is back. Console: `[settings] history entry delete undone`.
- [x] **7.7** Delete an entry and wait more than 5 s. Close and reopen the window. **Expect:** still
      gone. Console, about 5 s after the delete: `[settings] deleted a history entry (N log rows)`.
- [x] **7.8** Delete an entry and **close the window within 5 s**. **Expect:** the console line
      `[settings] deleted a history entry …` appears **when the window closes**, and the entry is
      gone when you reopen it. *`tests/settingsWindow.test.ts` covers the close committing them
      (it was untestable until M39h); the line in `main.ts` that hands it `HistoryDeletes`, and
      quitting with a delete waiting, are watched only here.*
- [x] **7.9** With a job still in the compact notch (as 4.2, not yet seen), delete its entry in
      History. **Expect:** "That one is still running or still in the notch, so it can't be deleted
      yet." and the entry stays.
- [x] **7.10** **Search:** type a word from one answer. **Expect:** the list narrows after a short
      pause. Type **"didn't work"**: only failed entries. Esc clears it; **Ctrl+F** from anywhere on
      the page puts the cursor in the search. Search for nonsense: "Nothing matches “…”."
- [x] **7.11** Scroll to the bottom of History. **Expect:** "Show older" when there are more than 20,
      adding the older ones below.
- [x] **7.12** **Accounts:** open the **Linear** card. Note what its **Team** field holds (probably
      empty), type `test` into it, and press that card's **Save**. **Expect:** only that card saves,
      and one banner at the top, on one line even with the window at its narrowest. From
      `npm run dev` it reads "Saved. Restart the app to apply." with no button (the dev server
      cannot relaunch itself); "Restart now" shows only in the installed build (with 2.4). Then
      put the field back as it was, Save again, and do not restart in between.
- [x] **7.13** Slack's **Bot token / Webhook** switch shows that way's fields. Switch, change
      nothing, switch back: nothing is lost. Press **Test** on a card: its sentence shows.
- [x] **7.14** **Status:** each row with a coloured dot; "Set up →" on the ones not set takes you to
      their card. The hotkeys listed are the ones that work on your PC (press them to check).
- [ ] **7.15** **(Destructive; last, and only if you want to.)** Your data → **Clear history…**.
      **Expect:** the app's own confirm window, normal colours, its text saying that anything
      "still running or still listed in the notch" is kept. Confirm: History empties except those. Console: `[settings] cleared history: …`.
- [x] **7.16** Your data → **Delete all my data…** **Expect:** the app's own confirm window with a
      **red** approve button and Cancel first; Enter or Esc cancels. **Press Cancel only.**

## 8. Carried over — still not watched

- [x] **8.1** The notch's shoulders at **100 %** and **125 %** display scale: no seam, no gap at the
      top edge (M39a measured 150 % only).
- [x] **8.2** A link in an earlier answer opens in the browser (M38 checklist 3.2's skipped link
      half; History now carries it, 7.3). Only https links to github.com and linear.app are drawn
      as links (`core/resultLinks.ts`), and none of your History answers has one yet. Ask **"What
      is the GitHub address of the Electron project? Just tell me, don't open it."** **Expect:** an
      answer with a `https://github.com/…` link. Then in the Voice Agent window's History, click
      that link: it opens in your browser. (If it opens the browser straight away instead, that
      is P12's routing; say so, and the box stays open.)
- [ ] **8.3** Recons that send real clicks or move the mouse, re-pointed but **not run**, for your
      say: `scripts/pill-render-recon.cjs` (a real click on a waiting row's ×),
      `scripts/ask-recon/` `pill-collapse`, `pill-outside-click`, `confirm-waiting-line`,
      `focus-after-dialog`. `confirm-zorder-recon.cjs` and `pill-click-recon.cjs` still drive the
      native message box the app no longer uses. **Three ask-recon scripts were stale at M39h and
      are now updated** (spec.md §9 M39h):
      - `confirm-waiting-line` and `focus-after-dialog` now use the app's own confirm window, and
        send keys only while it is in front. Their island sits at the bottom centre, clear of the
        jobs notch (placed there by hand since M39i removed the app's bottom anchor). Run 2026-12-08 on your say: `confirm-waiting-line` 7 of 7, `focus-after-dialog`
        all passed (cases A, B and C). A script, not a person: this box stays open.
      - `settings-window` (a hidden window, no keys or mouse) ran **32 of 32** with
        `SKIP_CHROME=1`. Its Chrome phase (B3) and voice phase (B7) were not run.

---

## 9. M39i re-watch: the fixes from live pass 1

Built 2026-12-09 (spec.md §9 M39i). Each box is a fix's re-watch: it stays open until a run shows
it, and where a console line is named, until that line appears (CLAUDE.md R.3). *Scripts
(not a person): `notch-page-recon` 432 of 434 on the M39i build, with pictures; the host's INNER
read run against a throwaway WPF window, not yet against Notepad.*

- [x] **9.1** (F1) Press the hotkey and speak. **Expect:** the listening notch hugs the mic,
      "Listening…" and the bars (about 180 px), and every later state is only as wide as what it
      holds: "It's 10:50 PM." in a short notch, a long answer at most about 560 px.
- [x] **9.2** (F2) **Expect:** no text caret while listening, thinking or answering; the caret
      shows while typing and while answering a question back. Click into an answered question
      line: the caret comes back there (that is editing).
- [x] **9.3** (F3) Speak an instruction. **Expect:** nothing written between "Listening…" and the
      grey question line: no "Writing down what you said…", only the violet bars. (Dictation's own
      line, 3.3, is unchanged.)
- [x] **9.4** (F4) From Notepad ask **"where do I change the font?"**. **Expect:** while it reads the
      window, the ear in the question line becomes the **blue pointer icon**; no "Checking the
      controls on screen…" written or spoken. Console: `[pointing] enumerate … ms`.
- [x] **9.5** (F5) Move Notepad to the top of the screen and ask 9.4 again. **Expect:** the island
      **stays at the top**. If its answer would cover the marker, it folds to **one row** (the blue
      dot and the line being spoken) until the marker goes, then opens again. Console:
      `[pointing] island at the top, over the marker: it folds (marker area …)`, then
      `[pointing] island folded to one row: its answer would cover the marker`, and after the marker
      goes `[pointing] island unfolded`.
- [x] **9.6** (F5, the silent move) Ask **"where is the settings button in Notepad?"** (the case that
      moved the island down unlogged). **Expect:** the island never leaves the top; if the answer
      grows into the marker after it is drawn, the fold line above appears then.
- [x] **9.7** (F6) 9.4's marker. **Expect:** the box hugs the word **"View"**, not the whole menu
      item. Console: `[pointing] inner read … ms (45x28 inside 75x48)` (her Notepad at 150 %; other
      sizes at other scales).
- [x] **9.8** (F6) Ask **"where is Notepad's settings?"**. **Expect:** the box is a small square on the
      **gear glyph**, not the whole button. Console: `[pointing] inner read … ms (nothing inside the
      45x48 control)`.
- [x] **9.9** (F7) With the voice on, ask for something long (1.5's clipboard summary). **Expect:**
      at most **three lines** in the notch; they roll up a line at a time as they are spoken; while
      there is more below, the last line **fades**. No light sheet, no "Read all".
- [x] **9.10** (F7) Click the faded answer. **Expect:** it opens **in place**, growing down; past
      about 70 % of the screen it scrolls. Nothing opens in History.
- [x] **9.11** (Q/A) Any answer under a question. **Expect:** the question small and grey with the
      ear, a faint hairline, then the answer larger and white: the two read as separate.
- [x] **9.12** (F9) 1.7's instruction (**"summarize my clipboard and post it to #social"**, or any
      long one). **Expect:** the grey question **wraps** to a second line; nothing is cut off.
      Cancel the confirm.
- [x] **9.13** (F11) With voice on, press the hotkey (it opens listening). **Expect:** pointing at
      the notch shows the **gear** in the bars' place; pressing it opens the Voice Agent window.
      The gear is there on hover while thinking and answering too, never while dictating (Ctrl+M) or
      when the app asks you something.
- [x] **9.14** With a background job in the compact notch, press the hotkey. **Expect:** the compact
      notch is only its **dot** under the island (no label sticking out at the sides), and its label
      can show again once the island goes.

*Pass 2 (2026-12-10): 9.1–9.8, 9.10, 9.11 and 9.14 ticked on her "section 9 all parts working
fine". 9.9, 9.12 and 9.13 are left open: her notes on the same run found the roll not following
the voice (P1), a question that looked cut off (P4) and a gear only partly clickable (P5).*

## 10. Pass 2 re-watch: the fixes from live pass 2

Built 2026-12-10 (spec.md §9 M39i, "pass 2"). *Script (not a person):
`scripts/notch-pass2-recon.cjs`, all passed on the fixed build (GEAR, ROLL, WAIT, SENT). GEAR and
ROLL each failed on the broken build.*

- [x] **10.1** (P5) With voice on, press the hotkey (listening), point at the notch and move slowly
      over the **whole gear**, its left, right, top and bottom. **Expect:** the hand cursor and the
      light circle everywhere on it, and a click anywhere on it opens the Voice Agent window. Same
      while thinking. This also closes 9.13.
- [x] **10.2** (P1) Copy a long text and ask **"summarize my content"** with the voice on. **Expect:**
      the words turn white as they are spoken. When the voice passes the third line, the text
      rolls up a line. When the voice says "There's more. Want me to read the rest?", the text
      does not jump. The voice reads only the first part of a long answer (about 250 characters)
      and offers the rest, so it may roll only a line or two. This also closes 9.9.
- [x] **10.3** (P2) Run 1.7's chain (**"summarize my clipboard and post it on Slack channel
      social"**) and press Send. **Expect:** a status line **"Sent to #social."** with a blue check,
      then the summary that was sent **quoted under it**: indented, a thin bar on its left, a
      little dimmer. A long summary shows three lines with the last faded; a click opens it. Only
      "Sent to #social." is read aloud. The same applies to a Gmail reply ("Sent.", then the reply).
- [x] **10.4** (P6) With `POINTING_ENABLED=1` still in `.env`, open Voice and privacy. **Expect:**
      the Pointing switch is on and **greyed out**, it cannot be flipped, and under it: "Set by
      POINTING_ENABLED in .env, which overrides this. Remove that line from .env and restart to use
      this." Then blank the line, restart, and run 2.3.
- [x] **10.5** (P7) With Claude in front, ask "point me to the microphone button", and while it is
      thinking, open the Voice Agent window. **Expect:** no marker is drawn over the Voice Agent
      window. The notch says "You've switched away from Claude — ask me again and I'll look at
      whatever's in front now." Open it within the first few seconds; see the gap under P7.
- [x] **10.6** (P8) Restart the app, click on Claude, then ask "point me to the microphone button"
      three times. **Expect:** each answer points at Claude's "Press and hold to record". If one
      points at the taskbar instead, copy the `[pointing] probe` lines above it from the terminal:
      they now name the window's class, which says what was read.
- [x] **10.7** (P7's gap) With Claude in front and the voice on, ask "point me to the microphone
      button". When the answer **appears**, before the voice reaches "Pointing at", open the Voice
      Agent window. **Expect:** no marker anywhere. The terminal shows `[main] pointer withdrawn at
      release (the voice started the sentence naming it): the window it read is no longer in
      front`. Then ask again without opening anything: the marker draws as before.
- [x] **10.8** (P11) Have enough jobs in the notch that its list scrolls (five or more). Hover
      to open it. **Expect:** the scroll bar starts below the top-right rounded corner and ends
      above the bottom-right one; nothing sticks out of the panel, at the top or scrolled to the
      bottom.
- [x] **10.9** (P10) With the bell **on**, ask "send 'checklist test' to #social", press **Esc**
      before the confirm, and then do nothing (no hotkey, no talking) for a few seconds.
      **Expect:** one short chime. Copy the terminal's `chime for job-…` line, and any `held
      chime` line after it. They say whether it played, was held for the microphone or voice, or
      was skipped and why. Then × the waiting send.

## Known gaps, so nobody mistakes them for failures while testing

- **7.8's last link is untested:** the window's close committing the deletes is tested since
  M39h (`tests/settingsWindow.test.ts`), but the line in `main.ts` passing `HistoryDeletes` to it,
  and the commit on quit, are not.
- **Ask again** records the Voice Agent window as the pointing target, so a "where is…" asked again
  from History looks at that window (spec.md §9 M39g).
- **A delete that fails to commit** (another program holding the file) just reappears in History;
  only the console says why.
- **After a confirm closes**, Windows gives the keyboard to its owner, the notch, if it is on
  screen, not always back to the app you were in (spec.md §9 M39e).
- **A target right under the notch** is still covered by the one folded row (notepad-font F4, left
  as a known limit on Sejal's say, 2026-12-07). Since M39i the console says so: `[pointing] island
  folded to one row: its answer would cover the marker (one row still overlaps it)`.
- **The box hugs a word only where UI Automation has it.** Notepad's View was read (scripts/
  hug-recon.ps1); other apps may expose no inner text, and then a small square-ish button gets a
  centred square and anything else its whole rectangle. The taskbar is not hugged.
- **Mica shows only while the window is active** (Windows' rule); inactive it is a flat colour.
- **"A finished job peeks for 4 s, then folds away"** was built as: the label folds to the dot after
  4 s, and the notch stays until the job is seen (M26). A Claude call, for Sejal to overrule
  (spec.md §9 M39d).

---

**Findings**

<!-- Filled in only from what the person who ran it reports. One entry per finding: what was
seen, the cause if known, whether it is fixed, and whether the fix was re-watched live. -->

**Live pass 1, Sejal, 2026-12-08.**

Ticked, with what came with them:
- 0.1, 0.2, 0.3, 1.1, 1.2, 1.3, 1.9, 1.10 and 1.11 worked as written.
- 1.4 and 1.5 worked, with two design changes asked for: F1 and F7.
- 1.7 listed the right steps, but the question line was cut off (F9). It was later run to the
  end and sent to #social by her own press of Send.
- 1.12 behaved as designed, and she wants the island to stay at the top instead (F5).

Open:
- **1.6** did not go as written (F8).
- **1.8**: the red half was watched (Wi-Fi off: "I couldn't finish that…", with the red
  triangle); the grey half was not (F10).
- **1.13** could not be run: she could not find the notch's gear (F11).

Photos in the conversation of 2026-12-08; the console lines quoted below are from the same run.

- **F1. The notch is wider than what it holds, in every state.** Listening is a mic, "Listening…"
  and the bars, across about 540 px. "It's 10:50 PM." sits in a 520 px notch. She wants the width
  to follow the content.
  - Cause: `NOTCH_WIDTH` in `core/notch/shape.ts` is a fixed width per state, taken from the
    mockups.
  - Built in M39i (2026-12-09): the width follows the content between each state's floor and
    ceiling (`NOTCH_WIDTH_RANGE`); listening measured 180 by `notch-page-recon`. Re-watch 9.1 owed.
- **F2. A text caret blinks in the notch while listening, thinking and answering.** She wants only
  the bars there.
  - Cause: the input box keeps the keyboard in those states, so its caret shows.
  - Built in M39i: the box keeps the keyboard but draws no caret outside typing and an ask
    (`no-caret`). Re-watch 9.2 owed.
- **F3. "Writing down what you said…" flashes for a moment after listening.** She does not want it.
  - Cause: it is the input's placeholder while the recording is being transcribed
    (`CommandBar.tsx`).
  - Dictation's own "Writing down what you said…" (3.3) is a separate line, not yet watched.
  - Built in M39i: no placeholder on a question line, transcribing included. Re-watch 9.3 owed.
- **F4. "Checking the controls on screen…" before a pointing answer.** She does not want it: the
  violet bars already say an answer is coming.
  - Cause: it is `pointAt`'s narration. Every caution-tier call narrates before it acts, which is
    a non-negotiable (CLAUDE.md), so removing it changes that rule. Her decision.
  - Built in M39i on her call ("Icon, no words"): `pointAt` declares `narrateAs: "pointing"`;
    the planner shows the pointer icon and does not speak. CLAUDE.md's non-negotiable now names this
    one exception. Re-watch 9.4 owed.
- **F5. The island moved to the bottom centre** (1.12, and a "where do I change the font?" answer
  about Settings). She wants every answer in the top notch.
  - Cause: notepad-font F3 moves the island to the bottom while it would cover the marker.
  - The Settings case logged `[pointing] island at the top (marker area 790,99 374x112)` and was
    still seen at the bottom. That line records the decision when the marker is placed. The
    answer then grew into the marker's area, and the resize that followed moved the island down
    without logging it.
  - Built in M39i on her call ("Shrink to one row"): the bottom anchor is gone; the page folds
    to one row while its answer would cover the marker, and reports `folded` with its size, so every
    fold is logged whichever resize caused it. Re-watch 9.5 and 9.6 owed.
- **F6. The pointer's box is bigger than the thing it points at** (Notepad's View menu, the Settings
  gear). She wants it closer to the text or icon.
  - Cause: the box is UI Automation's rectangle plus 3 px (`TRACE_GAP`, `core/screen/flight.ts`),
    and that rectangle is the whole menu item or button, padding included.
  - Built in M39i after a recon (`scripts/hug-recon.ps1`): the chosen control's inner text and
    images are read (host command INNER) and the box drawn round them; a small button with nothing
    inside gets a centred square about its glyph (`core/screen/hug.ts`). Re-watch 9.7 and 9.8 owed.
- **F7. Long answers: replace the light sheet with the rolling lines.** That is option A from the
  design review: the notch never grows past three lines, the answer rolls up as it is spoken, and
  "Read all" opens it in History.
  - Built in M39i, changed by her later calls: no "Read all", no History. The last line fades
    while there is more, and a click opens it in place (`core/notch/roll.ts`, `RollingAnswer`).
    Re-watch 9.9 and 9.10 owed.
- **F8 (1.6). "Send this to Slack" never asked which channel.**
  - What happened: the plan put `channel: "Slack"` and was refused with "I couldn't find a Slack
    channel called #Slack." A later "send hello" was answered in words ("Which channel or recipient
    should I send 'Hello' to…?"), which is not a question the app is holding: nothing waits for
    the reply (CLAUDE.md, M21).
  - Cause: this is M34's queued "unknown-channel gap", not an M39 regression.
  - Not fixed: queued with M34 (her call).
- **F9 (1.7). A long question is cut off in the grey line**: "Summarize my content and post it on
  social channel o…" lost "on Slack". She wants it to wrap to the next line or the notch to widen.
  - Cause: the question line is drawn as one line that does not wrap, inside the fixed width.
  - Built in M39i: the question line wraps (up to four lines) and the notch widens with it.
    Re-watch 9.12 owed.
- **F10 (1.8). "Order me a pizza" came back as an ordinary answer, not a grey line.**
  - What happened: the console shows `answered [reply: model answer]`. Since M36 a reply the model
    writes in words is an answer; grey is only for a refusal with no words.
  - The box's expectation did not allow for that. Whether a can't-do in words should look grey is a
    design question, not a regression.
  - Settled in M39i on her call ("Keep as an answer"): 1.8's expectation is rewritten. 1.8
    stays open for its grey half. *Ticked in pass 2, both halves watched.*
- **F11 (1.13). The notch's gear could not be found.** Asking the app "where is the settings gear
  icon for this Dynamic Island" was refused: the island is not a window pointing reads.
  - Cause: with voice set up, the hotkey opens the notch straight into listening, and the gear is
    drawn only in the typing state. So the way into the Voice Agent window is hidden whenever
    voice is on.
  - Built in M39i on her call: the same gear, in the bars' slot, shown while the pointer is
    over the notch, in every state but dictation and an ask. Re-watch 9.13 owed.

**Live pass 2, Sejal, 2026-12-10.** Section 1 re-run; section 9 watched.

Ticked, with what came with them:
- 1.1–1.4 and 1.9–1.12 worked again.
- **1.8**: both halves (the red line with Wi-Fi off; "order me a pizza" as a white answer).
- **Section 9**: she reported all parts working. 9.1–9.8, 9.10, 9.11 and 9.14 are ticked. 9.9, 9.12
  and 9.13 are not, because her own notes on the same run describe faults in them (P1, P4, P5).

Open:
- **1.5**: ticked in pass 1 against the old light sheet. The roll that replaced it did not follow
  the voice (P1).
- **1.6**: she could not find a phrase that makes the app ask back. That is F8, queued with M34.
- **1.7**: worked; the way its result reads is P2.
- **1.13** and **1.15**: she asked how to switch Windows to dark mode and how to turn animations
  off. Both answered; later the same day she ran both, and both worked (ticked).
- **1.14**: "will do later".

- **P1 (1.5, 9.9). A long answer does not roll as the voice reads it.**
  - What happened: no word lit at all while the voice spoke, so nothing rolled.
  - Reproduced with her live answer from the job store and the captions the app makes for it: 0
    words lit through the whole sentence (`notch-pass2-recon` ROLL, before the fix).
  - Cause: the words a caption names are found in the drawn answer by comparing whole words
    (`locateSentence`, `core/notch/wordTiming.ts`). The voice says a sentence with its punctuation
    rewritten: "time—two" is drawn as one word and said "time, two", and "(143 skipped)" is said
    ", 143 skipped". At the first such word the comparison lost its place, and it allowed only two
    misses, so the sentence was not found.
  - Fixed 2026-12-10:
    - each side is compared as its runs of letters and digits;
    - the rest of a drawn word the voice says only part of is passed over (a URL said as its host);
    - a long sentence may miss more (two, plus one per eight tokens);
    - more than half of a sentence must be found. Without that, the app's own "There's more." was
      found at the "s" of "word's" and rolled the answer to its end; the probe caught it.
  - The voice reads only the first part of a long answer (about 250 characters) and offers the rest
    (M14), so a long answer rolls a line or two, not to its end.
  - Re-watched 2026-12-10 (10.2, which also closes 9.9): worked.
- **P2 (1.7). "Sent to #social." and the summary run together.** The chain's result is the send's
  "Sent to #social." and, after a blank line, the summary that was sent, drawn alike. She asked for
  the two to be clearly told apart.
  - Built 2026-12-10 on her call ("Status line, then quoted text"):
    - `sendMessage` and `sendReply` declare `resultShape: "sent"` in their code, and the planner
      gives their result the sent look;
    - the notch draws the first paragraph as a status line with a blue check, and the rest, the
      exact text sent, as a quote under it (`splitSent`, `core/notch/look.ts`);
    - the same text from any other tool stays a plain answer.
  - Re-watched 2026-12-10 (10.3): worked.
- **P3 (1.8 run). "Can you make an entry in calendar for today?" was answered in words asking for a
  start time.** Nothing holds that question: a reply goes nowhere (CLAUDE.md M21). It is the same
  shape as F8, and is queued with it and M34.
- **P4. A long question looked cut off above "Waiting for your OK"** ("Can you send my message to
  social channel on").
  - What happened: the job store holds exactly that instruction, and the console says the
    transcriber heard 44 characters, its length. The notch drew all the words it had.
  - Checked: no long question hides text in the waiting state, in the box or past the window
    (`notch-pass2-recon` WAIT, 0 of 4).
  - Cause not known. Either Enter was pressed before the last words, or they were lost at the end
    of the recording. One way they could be lost: the recorder collects sound in 4096-sample
    blocks (about 85 ms) and drops the unfinished block when Enter stops it
    (`src/renderer/audio/recorder.ts`). That is unproven for this run.
  - Left as it is on her call (2026-12-10, "Leave it"): no recorder change. If it happens again,
    she notes the words she said, so an early Enter can be told from a clipped end. 9.12 stays
    open.
- **P5 (9.13). The gear over the listening bars is only partly clickable.**
  - What happened: in her video, on part of the gear the cursor stayed an arrow and the gear did not
    light, and the dead part moved.
  - Reproduced in the built page: 31% of the gear took the pointer, listening and thinking alike.
  - Cause: on hover the bars fade to opacity 0 but keep taking the pointer. A box with opacity
    under 1 is stacked above plain content, so the invisible bars sat over the gear. Their shape
    follows the voice, which is why the dead part moved.
  - Fixed 2026-12-10: the bars never take the pointer, and the gear is stacked above them on
    purpose. 100% after the fix.
  - Re-watched 2026-12-10 (10.1, which also closes 9.13): worked.

**Later the same day (2026-12-10).** 9.12, 2.1 and 2.2 worked. 9.12 also settles P4: the question
wraps.

- **P6 (2.3). The Pointing switch moved, but Pointing stayed on.**
  - What happened: she switched Pointing off in Voice and privacy and asked; Pointing was still
    on.
  - Cause: her `.env` has `POINTING_ENABLED=1`. From source, a non-blank `.env` value wins key by
    key (`core/config.ts`, M35's rule: the developer override). The window printed "Set by .env
    (overrides this)" under the switch, but still let it flip and save a value that could not
    apply.
  - The rule itself stands: it is how a developer's `.env` works, and the installed app reads no
    `.env`.
  - Fixed 2026-12-10: any box `.env` holds is drawn disabled (switch, select, text, key). It says
    which line holds it and how to free it (`Field.tsx`).
  - Re-watched 2026-12-10: 10.4 and 2.3 both worked.
- **2.4** needs the installed build; the box now says how. It can wait for the release pass.

**Her pointing photos (2026-12-10), two findings.**

- **P7. The marker was drawn over the Voice Agent window** (photo 1).
  - What happened: she asked to be pointed at Claude's microphone and opened the Voice Agent window
    while it thought. The marker and its "Press and hold to record" tag were drawn on top of the
    Voice Agent window, where Claude's button had been before the window covered it.
  - Cause: just before drawing, the app checks the window it read is still in front (M16.9). Focus on
    any of the app's own windows passed that check, because the bar holds focus during a call. The
    Voice Agent window is the app's own too. The log showed the check passing (`check 73 ms`).
  - Fixed 2026-12-10: focus on the Voice Agent window now counts as moving away, as an alt-tab does
    (`uia/stillCurrent.ts`). Re-watch 10.5.
  - Gap: the check runs when the answer is chosen, and the marker appears when the voice reaches the
    sentence naming it, about 2–3 s later. Opening the window inside those seconds still showed the
    marker over it.
  - Re-watched 2026-12-10 (10.5): worked.
  - The gap closed 2026-12-10, on her say: the release asks again, just before drawing
    (`markerLifecycle.ts`). False, or a check that fails, draws nothing, and the log says
    `pointer withdrawn`. Re-watched 2026-12-10 (10.7): worked.
- **P8. The same question, answered from the taskbar once** (photos 2 and 3).
  - What happened: "point me to the microphone button", Claude in front both times. One answer
    pointed at Claude's "Press and hold to record". The other, the first question after a restart,
    pointed at the taskbar's volume icon.
  - What the log shows: the taskbar answer read a window of **2 elements** (`probe 30 ms (2
    elements)`), not Claude's ~240, so the chooser had only the taskbar to pick from. The model was
    not the cause.
  - Not yet known: which window that was. A read-only recon (`scripts/cold-tree-recon.ts`) ruled out
    two guesses: Claude's tree going cold (it read 217 after 39 minutes idle), and the hidden
    "Windows Input Experience" and Settings windows (0 elements each, which would be refused).
  - Done 2026-12-10: the probe log line now names the window's class, never its title. Watch 10.6.
  - 10.6 (2026-12-10): after a restart, it pointed at Claude's microphone each time. Not reproduced;
    left open as a note, not a box.

**1.14 and section 3 (2026-12-10).** 1.14 and 3.1–3.5 worked.

- **P9 (3.6). Over an elevated Notepad, Enter did not finish dictation.**
  - What happened: Ctrl+M in a Notepad run as administrator started dictation. Enter did nothing,
    and it recorded on to the 90 s cap.
  - The log: `[dictate] hotkey accepted`, then her further Ctrl+M presses (each accepted, each a
    no-op mid-recording). Then, later, `refused, focus moved before typing`: Enter finished it
    once another window was in front.
  - Measured: Electron 33 registers Enter and a Ctrl combination the same way, with
    RegisterHotKey (`scripts/hotkey-mechanism-recon.cjs`: a second claim on either is refused
    with error 1409). So the way the keys are registered does not explain Ctrl+M arriving and
    Enter not.
  - Next: her run of the script's listen mode over an elevated Notepad, which shows which keys
    reach a non-elevated app while an elevated window is in front.
  - Whatever that shows, the app cannot type into an elevated window: Windows blocks that from a
    non-elevated one. So the likely fix is to refuse at Ctrl+M, before recording, with a sentence
    saying the window runs as administrator.
  - Her listen run: Enter reached the script once, from the ordinary Notepad, and not from the
    elevated one. Ctrl+Alt+F11 reached it from neither: on her laptop F11 likely needs Fn, so that
    half says nothing. So Windows gives this app no keys while an elevated window is in front.
    Ctrl+M starting the dictation is not yet explained; the fix does not depend on it.
  - Fixed 2026-12-10: the input host reads the window's integrity level beside its own
    (`IntegrityOfWindow`), and dictation refuses a higher one before the microphone opens:
    grey, "… runs as administrator, so I can't type into it. Nothing was recorded."
  - A level the host cannot read (system processes, measured -1) is not a refusal; dictation
    goes on as before there.
  - Through the real host on her PC, Claude's window read as not above. Only she can make an
    elevated window (a UAC prompt), so the refusal itself is the re-watch: 3.6, rewritten.

**3.6 and section 4 (2026-12-10).** 3.6 worked: P9 closed. Section 4 worked except the bell.

- **P10 (4.8). With the bell on, no chime was heard.**
  - The chime plays once when a background job starts waiting for her. It is held while the
    microphone or the app's voice is busy and played when they are quiet. It is skipped when
    muted, or when another played under 2 s before.
  - Nothing recorded which of those happened, and her session shows waits that began while she
    was already speaking the next question. So the cause is not known.
  - The playing itself was measured in M23 (`scripts/chime-recon.cjs`: a hidden window plays it).
  - Done 2026-12-10: each decision is now logged (`chime for <job>: played / held … / skipped:
    muted / skipped: one played under 2 s ago`, and `held chime …: played / dropped, …`), never
    with words from the job. Tests: `chime.test.ts`, one per branch. Mutation (the skip reasons
    swapped): caught.
  - Watch 10.9.
  - 10.9 (2026-12-10), a quiet run: `chime for job-…: played`, and she heard it. The earlier
    silent ones started waiting while she was speaking her next question, when a chime is held
    and the microphone opening cuts off one playing. Most likely that, but those runs logged
    nothing to show it. Closed; the log now names the branch if it happens again.
- **P11. The list's scroll bar stuck out past its rounded corners** (her photo: the top-right
  corner).
  - Reproduced on the built page: the bar ran the panel's full height, so its ends crossed the
    18 px corners.
  - Fixed 2026-12-10: the track keeps clear of the corners (`pill.html`,
    `::-webkit-scrollbar-track { margin-block: var(--radius-lg) }`).
  - `scripts/pill-dismiss-all-recon.cjs` now reads the picture (CORNERS): the old CSS ran 16 px of
    thumb into each corner (FAIL), the fix 1 px, the border's crossing (PASS). Its first version
    compared against the CSS colour and passed the old CSS: blind, rewritten to take the thumb's
    colour from the picture.
  - Re-watch 10.8. Re-watched 2026-12-10: worked.

**Outside the checklist (2026-12-10, three photos).**

- **F2 again (notepad-font checklist, queued).** In Notepad, "How can I change the font?" was
  answered in words, generically ("In most text editors…"), and not pointed (action log: no tool,
  `answered`). "Where can I change the font?" just before and after pointed at Settings. Same
  shape as F2's "how do I switch to dark mode?"; it stays with F2, not a new finding.
- **P12. "Give me the link for X" is refused with "teach me".**
  - "Can you give me the link for opening the YouTube?": the model called `openTarget` with
    `target: "youtube"` and **no `url`**, so the handler refused with "I don't know what
    "youtube" refers to yet — teach me with: remember youtube is <the URL>." (action log, the
    `refused` row). The tool's description names exactly this case ('youtube' ->
    'https://youtube.com'), and the model left the field empty anyway.
  - Two Slack-channel asks went the same way ("Open Source", "social channel on Slack"). Those
    refusals are right in substance: the app has no way to know her workspace's channel URL. The
    wording ("teach me with: remember …") is the one way it can learn one.
  - Two separate faults, then: a request for a link is routed to **opening** one, not answered;
    and for a public site the model leaves `url` blank. Both are plan choice (the model), so a
    fix is a prompt or description change, measured by an eval against the real model, which
    runs only on her say. Not fixed; queued.
  - **Deferred on her call (2026-12-10)** to her coming plan for what the agent handles and how,
    to be folded in there. The plan as proposed: the plan proposed 2026-12-10: reproduce in an eval on the app's Realtime path; two prompt lines (a request FOR a link is answered in words, `openTarget` only for "open/go to"; a well-known public site always gets its `url`); re-measure with controls ("open YouTube", "open my dashboard", "where do I change the font?", a fact question, "is anything waiting for me?"); keep only if the numbers hold. About 80 real-model calls, on her say.

