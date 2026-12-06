# Taskbar pointing — live verification checklist (by hand)

> **CLOSED 2026-12-07 by Sejal ("Yes, close it"), with the gaps named in spec.md §9 (taskbar
> pointing, "Closed").**
> **RUN, 2026-12-06/07, by Sejal: 14 of 14 ticked (0.1, 1.1, R.1 and R.2 each after a fix). The
> taskbar reading empty (3.2 runs) was traced to Windows, fixed and re-watched (R.2), then fixed
> properly 2026-12-07: an empty taskbar is read again through its content window (R.3 ticked on
> its third try, the first that exercised the fixed fallback). The "changed" refusal (Show Hidden
> Icons / Show Desktop) and the Start menu read as taskbar buttons were fixed 2026-12-07 (R.4
> ticked for the first; the second is covered by a test only).**
> *(Earlier banner: 4 of 11 ticked (0.1, 1.1 and R.1, each after a fix; 1.2).*
> 1.1 was first ticked from a photo that, zoomed, showed the box on the battery; it was reopened,
> fixed (finding R.1) and re-watched.** A ticked box means **a person at the keyboard watched it happen in the
> running app**: no test, eval or recon script earns a tick here. An open box means *not seen
> by a person*, not *failing*.
>
> Taskbar pointing (after M37, before M38) lets "where is X" land on the Windows taskbar, from
> any window or the desktop. `spec.md` §2 "Added after v0 (taskbar pointing)" and §6d have the
> design and the limits; §9 has the build record.
>
> Written before the live pass: each item names what could actually be wrong. Every milestone
> since M10 has produced at least one live bug no fixture caught.
>
> **How results are marked:**
>
> - `[x]` **Human-verified**: a person saw it in the running app.
> - `[ ]` **Not yet watched**, including what only a test or recon script has shown.
>
> Nothing here creates, posts or sends anything. Pointing never clicks.

Run `npm run dev`. (The sandbox sets `ELECTRON_RUN_AS_NODE=1`; clear it first.) Restart it
after pulling: the main process is built once at startup.

**Before you start**

- Pointing is on (Settings, or `POINTING_ENABLED=1` from source).
- Watch the terminal: each pointing ask prints `[pointing] taskbar: N controls`.
- Have Notepad open, and VS Code or a browser.

---

## 0. Before anything: the regression check

- [x] **0.1** *(Sejal, 2026-12-06: failed first, see Findings; after the fix, "marker on
      File".)* In Notepad, ask **"where's the File menu?"**
      **Expect:** the marker on Notepad's File menu, and "Pointing at "File" — top left of …".
      What could be wrong: a window control now losing to a taskbar button, or the list's new
      second block confusing the chooser.

## 1. The taskbar, from a window

- [x] **1.1** *(Sejal, 2026-12-06, after the R.1 fix: "1.1 worked, marke[r…]"; her photo,
      zoomed, shows the box around the speaker icon and no bell by the clock, and the answer
      "Pointing at "Volume Speakers" — right end of the taskbar." First ticked from a photo that
      showed the box on the battery, then reopened: finding R.1.)* With Notepad in front, ask **"where's the volume?"**
      **Expect:** the marker on the speaker icon at the right end of the taskbar, drawn **above**
      the taskbar, and "Pointing at "Volume …" — right end of the taskbar." What could be wrong:
      the marker hidden under the taskbar (both are always-on-top windows). *(Script-verified
      only: `scripts/taskbar-zorder-recon.cjs` put the marker above the taskbar for 12 s, but the
      taskbar was not topmost during that run.)*
- [x] **1.2** *(Sejal, 2026-12-06: "1.2 worked, marker on clock - it took so long to point
      it". 41 s; see Findings.)* With VS Code (or a browser) in front, ask **"point at the clock"**.
      **Expect:** the marker on the clock, right end. What could be wrong: a minute ticking
      between the two reads refusing it (the re-check matches the clock by its first word).
- [x] **1.3** *(Sejal, 2026-12-06: worked. WhatsApp, File Explorer and Brave, each "middle of
      the taskbar".)* Ask **"where is Brave on my taskbar?"** (or any app pinned or running there).
      **Expect:** the marker on that app's button, "middle of the taskbar" on Windows 11.
- [x] **1.4** *(Sejal, 2026-12-06: worked, Start.)* Ask **"where's the start button?"**
      **Expect:** the marker on Start.
- [x] **R.1** *(Re-watch of 1.1's two findings, fixed 2026-12-06. Sejal, 2026-12-06: "R.1
      worked, no fla[sh]"; the photos show the new narration and "Pointing at "Volume
      Speakers" — right end of the taskbar." The box was on the battery in that run (finding
      R.1); after its fix, the 1.1 re-watch shows it on the speaker.)* In Notepad, ask **"where's
      the file menu?"**, wait for the marker, then ask **"where's the volume?"**
      **Expect:**
      - nothing on File at any moment of the second ask: the marker appears only on the volume
        icon;
      - the narration says only "Checking the controls on screen…", with no description of what
        it is looking for;
      - the answer ends "Pointing at "Volume Speakers" — right end of the taskbar.", without
        "(Realtek(R) Audio): 88%", and the marker's label says "Volume Speakers".

      What could be wrong: a flash the recon's sampling (one read every ~33 ms) was too coarse to
      see; the marker appearing later than before (a new window per answer measured about 35 ms
      slower to load). *(Script-verified only: `scripts/overlay-flash-recon.cjs --mode=fresh`, 0
      of 8 rounds showed the previous square.)*

## 2. The desktop (the M37 finding)

- [x] **2.1** *(Sejal, 2026-12-06: worked, "Volume Speakers" from the desktop.)* Press Win+D to show the desktop, then press the hotkey and ask **"where's the
      volume?"**
      **Expect:** the marker on the speaker icon, not "I can't point inside this window yet".
- [x] **2.2** *(Sejal, 2026-12-06: "pointed at wifi button"; photo zoomed: the box on the
      Wi-Fi/Network icon, saying Bluetooth is in the Quick Settings panel it opens.)* From the desktop, ask **"point out the Bluetooth icon"**.
      **Expect:** the marker on the Network/Volume/Battery button (or Show Hidden Icons), with a
      sentence saying Bluetooth is usually inside, and what to click after. What could be wrong:
      the chooser saying NONE, or a sentence claiming something your PC does not have. *(Eval
      only: gpt-5-mini picked Network 5 of 6 and Volume 1, each saying Quick Settings. Also
      check how the spoken sentence sounds: it reads the button's full name, "Network
      304,305,306,307 Internet access".)*

## 3. When things change mid-ask

- [x] **3.1** *(Sejal, 2026-12-06: worked; drawn on the volume icon.)* Ask **"where's the volume?"** and, before the marker appears, switch to another
      window (Alt+Tab).
      **Expect:** the marker still drawn on the taskbar. (A window control in the same case is
      refused with "You've switched away…", which is unchanged.)
- [x] **3.2** *(Sejal, 2026-12-06, photos: "The taskbar changed while I was looking…", and once
      "You've switched away from Claude…". No wrong marker. Finding: the taskbar sometimes read
      empty.)* Ask about an app's taskbar button and open a new app while it is thinking.
      **Expect:** either the marker on the right button, or "The taskbar changed while I was
      looking — ask me again…". Never a marker on the wrong button.
- [x] **R.2** *(Re-watch of finding 3.2, fixed 2026-12-07. Sejal, 2026-12-07: four asks after
      opening Start each got "I couldn't find "the Brave icon on the taskbar" among the 7x
      controls I can see in Claude. I couldn't read the taskbar just now — …" (terminal: taskbar
      0 controls; the chooser said NONE all four times, no marker). "last time i waited for 15 sec
      before trying": the fourth was still empty. The fifth, later: "it pointed to brave
      correctly" (33 controls).)* With Claude in
      front, open the Start menu (or Search), close it, and within about 3 s ask **"where is Brave
      on the taskbar?"**.
      **Expect:** a refusal ending "I couldn't read the taskbar just now — Windows hides its
      buttons for a few seconds after Start or Search opens. Ask me again in a moment." The
      terminal shows `[pointing] taskbar: 0 controls`. **Never a marker on a control inside
      Claude.** Then wait 15 s and ask again: the marker on Brave.
      *What could be wrong:* the chooser still picking a Claude control (the "answer NONE" rule is
      in the prompt, not enforced in code), or the empty stretch ending before you ask (repeat
      faster).
- [x] **R.3** *(**Ticked by Sejal, 2026-12-07, third try**, after restarting `npm run dev` on
      836765d: photo and terminal. "That's the Brave taskbar button — click it to open or switch
      to Brave. Pointing at "Brave" — middle of the taskbar." The terminal shows
      `taskbar: 29 controls (through its content window)` twice, for the chooser's read and the
      re-read, and no refusal. `scripts/taskbar-watch.ps1`, at the same moments: the taskbar's
      own tree empty for 29.4 s from Start opening (02:44:55), its nested window reading 29-30
      throughout. Zoomed photo: the arrow ends at Brave's left edge on the taskbar's top edge, and
      a bright line runs along that edge across Brave's button width only; the box's other sides
      are not visible in the photo.)*
      *(Earlier: re-watch of the empty-taskbar fallback, fixed 2026-12-07. Tried by Sejal,
      2026-12-07, and NOT exercised: the marker landed on Brave, but the taskbar read normally
      (`taskbar: 33 controls`, no "(through its content window)"), so the fallback never ran.
      Open until a run shows the fallback line. **Tried again, 2026-12-07, and FAILED:**
      "I tried 3 times R3, it didn't pointed on brave this time". The taskbar read empty (0
      controls) four times and the fallback ran (8-17 ms reads instead of 4) but found nothing,
      so each ask got the "couldn't read the taskbar" refusal. `scripts/taskbar-watch.ps1`, at
      the same moments, read 29 controls through the taskbar's nested windows at every sample
      (empty for 65.4 s). The fallback asked FindWindowEx for one direct child by class; the
      watcher walks every nested window. **Fixed the same day:** the host now walks every nested
      window as the watcher does and takes the one with the most controls, and the log says which
      way the fallback went (`its nested windows: none / empty / failed`). Restart `npm run dev`
      first.)* With Claude in front, open the Start menu, close it, and
      ask **"where is Brave on the taskbar?"** straight away.
      **Expect:** the marker on Brave, box on the Brave icon. The terminal shows
      `[pointing] taskbar: 29 controls (through its content window)`. No "couldn't read the
      taskbar" sentence.
      *What could be wrong:* the content window's rects being stale while the taskbar hides
      (the box beside Brave, not on it): zoom the photo.
- [x] **R.4** *(Re-watch of the "changed" fix, 2026-12-07. Sejal, 2026-12-07, photos and
      terminal: "Pointing at "Show Desktop" — right end of the taskbar." with the arrow on the
      far-right strip, and "Pointing at "Show Hidden Icons" — right end of the taskbar." with
      the box around the "^". Both re-reads 33; no "changed".)* From any window,
      ask **"point at Show Desktop"**, then **"where's the show hidden icons button?"**.
      **Expect:** a marker on each: the thin strip at the far right of the taskbar, then the
      "^" arrow. Never "The taskbar changed while I was looking" with nothing touched.

## 4. Refusals

- [x] **4.1** *(Sejal, 2026-12-06: "worked as you mentioned".)* In Notepad, ask **"where's the recycle bin?"**
      **Expect:** "I couldn't find … among the N controls I can see in … and on the taskbar."
      No marker.

## Findings

- **0.1 failed live (2026-12-06), and was a bug in the window reader, now fixed and re-watched
  (Sejal: "0.1 worked now, marker on File").** "where's the file menu?" in Notepad answered "Click File at the top left…
  I can't point inside this window yet, so look for it there." The terminal said
  `[pointing] taskbar not read`; the step took about 9 s, and Piper took 9.3 s for one line in
  the same run (the PC was heavily loaded).
  - **Cause:** the UIA host answers in order with no id. A request that timed out was removed
    from the queue, and its late reply went to the next request. So the window read got another
    command's answer and refused, and the taskbar read got the probe's answer. Before taskbar
    pointing nothing was sent right after a timeout, so the late reply found an empty queue and
    was dropped, which hid the bug since M16.
  - **Not the cause:** the host itself. `scripts/taskbar-host-repro.ts`, through the same code,
    read Notepad (26) and the taskbar (34) on every round.
  - **Fix:** `src/main/uia/replyQueue.ts`. A timed-out request keeps its place and swallows its
    own late reply; the reader logs `[pointing] reader: <VERB> took over N ms` when one does.
    `tests/replyQueue.test.ts` (5); putting the old removal back fails 3 of them.
  - **Re-watch:** 0.1 again. If the PC is that loaded again, the terminal now says which request
    was slow, and the answer should still be the marker or an honest "took too long".
  - **Seen, not fixed:** a slow read is an `unreadable` refusal, so with the planner's `say` the
    answer ends "I can't point inside this window yet", a claim about the window when the truth
    was "it took too long". Queued.

- **Seen in 1.1 (2026-12-06), both fixed the same day; re-watch is R.1:**
  1. **The previous marker flashed first.** "Before pointing to volume, the pointer appeared in
     File menu for a milli sec."
     - **Reproduced** by `scripts/overlay-flash-recon.cjs`, which reads pixels from the composed
       desktop: 8 rounds of 8 showed the previous answer on screen for 30-90 ms after the show;
       the new one arrived at about 200 ms.
     - **Cause:** the marker was one window for the life of the app. `clear()` hid it; `point()`
       loaded the next page into it while hidden, where Chromium paints nothing, then showed it.
       A hidden window keeps its last picture, so the show put 0.1's File marker on screen until
       the new page's first frame arrived. M16.11's stale-marker class, a third time.
     - **Tried and measured:**
       - shown at opacity 0 and made opaque two animation frames later: still 7 of 8. The frames
         ran at about 30 ms, the new picture reached the screen at about 200 ms;
       - the page blanked and painted before hiding: 0 of 8, but it rests on a frame being
         painted in time.
     - **Fix:** a new window for every answer (`src/main/screen/markerLifecycle.ts`): `point()`
       opens one that has never painted anything, and `clear()` destroys it. 0 of 8 in the recon,
       about 35 ms slower to load (195 ms against 160). `tests/markerLifecycle.test.ts` (10), with
       a fake window that keeps its picture the way the recon measured.
  2. **The answer is too long.** "Checking the controls line whole sentence and then actual long
     ans". Three parts stack up:
     - the narration repeats the planner's `target` ("…the system volume control icon or slider
       in the system tray or control area, often near the clock"): M37's queued finding 2;
     - the chooser's SAY;
     - the pointing sentence with the full UIA name ("Volume Speakers (Realtek(R) Audio): 88%").

     **Fix:** the narration is "Checking the controls on screen…" with no target (M37 finding 2
     with it), and a taskbar button is said and labelled without its live value
     (`taskbarShortName`: "Volume Speakers", "Clock", "Brave"). The chooser still sees the full
     names, so the 27-of-27 eval's input is unchanged. The chooser's SAY is kept: it is the part
     written after the controls were read, and it is capped at 300 characters.

- **R.1 (2026-12-06): the flash is gone and the words are right, but the box was on the BATTERY,
  and so was 1.1's.** Sejal: "R.1 worked, no fla[sh]". Her photos confirm the narration ("Checking
  the controls on screen…") and the answer ("Pointing at "Volume Speakers" — right end of the
  taskbar."). Zoomed in, though, the pink box surrounds the battery icon, with the speaker icon to
  its left. The 1.1 photo (6:44 PM) shows the same: box on the battery, label "Volume Speakers
  (Realtek(R) Audio): 88%". In both photos a Do Not Disturb bell sits after the clock.
  - **Cause, measured** (`scripts/overlay-tray-recon.cjs`): a window exactly the size of the
    display, which is what the marker window is, makes Windows treat it as a full-screen app and
    turn on Do Not Disturb. The taskbar gains a "Notifications" button at 1860 and every tray icon
    moves left 42 px: Volume 1705 -> 1663, Power 1747 -> 1705. The marker is drawn at the rect
    read BEFORE the window was shown, which is now the battery's. With the window one DIP shorter
    than the display, the tray does not change. After the window goes, the tray goes back: a
    capture with UIA's rects drawn on it matched the pixels exactly.
  - **Why the checks missed it:** both taskbar reads happen before the marker exists (the re-read
    passed, Volume was at 1705 both times). The change is caused by drawing the answer. And it was
    never a window-pointing bug, because a window's controls do not move when the bell appears.
  - **Side effect, also real:** every marker, window or taskbar, has been switching her Do Not
    Disturb on while it is up.
  - **1.1 reopened:** its tick recorded "marker on volume", and its own photo shows the battery.
  - **Fix:** the marker window is one DIP shorter than the display, starting one DIP lower
    (`overlayPlacement` in `src/main/screen/PointerOverlay.ts`), so the taskbar is still covered.
    The same recon with that exact shape: the tray did not move. The page's coordinates come from
    the same function, relative to the window. `tests/overlayParams.test.ts` (5 new); three
    mutations (display-sized, display-relative coordinates, the DIP off the bottom) fail 4, 2 and
    5 of them.
  - **Re-watched by Sejal (1.1, 2026-12-06):** the box around the speaker icon, no bell by the
    clock (checked zoomed).

- **1.2 (2026-12-06): right answer, 41 seconds.** Sejal: "1.2 worked, marker on clock - it took
  so long to point it". The terminal for that run:
  `[timing: heard 4879 ms; plan 1930 ms (1 call); run 41286 ms]`, `[pointing] taskbar: 33
  controls` on both reads, and a chooser prompt of 3583 tokens (Notepad's was 2256, so a large
  window was read).
  - **Heard 4.9 s:** the first press logged "[realtime] not connected (timeout)" and fell back to
    whisper; the second press was heard.
  - **About 39 s inside `pointAt`**, after planning. It reads the window (a settle loop: probe,
    wait, enumerate until the list stops moving), reads the taskbar, asks the chooser, then reads
    the taskbar again. Nothing in the log says which took the time: no
    `[pointing] reader: … took over` line, so no single request hit its limit.
  - **Cause unknown; not fixed.** Every reader and chooser call the planner makes now logs its
    own line (`src/main/uia/timedPointing.ts`, 2026-12-06), for example
    `[pointing] enumerate 18400 ms (380 elements)` or `[pointing] chooser 2100 ms (45 candidates)`.
    Durations and counts only; a failure is logged by its code, never its message. Each enumerate
    is allowed 20 s (`ENUM_TIMEOUT_MS`), so two slow ones would explain the time without any
    "took over" line: a hypothesis for the timings to settle.
  - **Repeated by Sejal with the timings in (2026-12-06): 8.6 s, not reproduced.** heard 1.3 s,
    plan 1.8 s; window read about 1.7 s (probe 173 ms, a 350 ms settle, probe 149 ms, enumerate
    989 ms for 197 elements); taskbar read 152 ms; **chooser 4461 ms (123 candidates)**, the
    largest stage; taskbar re-read 166 ms. The 20 s enumerate hypothesis was wrong for this
    window.
  - **Most likely cause of the 41 s, unconfirmed:** the network at that moment. In the same
    minute Realtime could not connect ("not connected (timeout)"), and the chooser is a model
    call over the same connection. If it happens again, the `[pointing]` lines name the stage.
  - **Left open:** the chooser is about half of a normal pointing answer (4.5 s with 123
    candidates). Not a bug; a possible speed-up later.

- **The rest of the pass (Sejal, 2026-12-06): 1.3, 1.4, 2.1, 2.2, 3.1, 3.2 and 4.1.** Read from
  her report, her photos (zoomed) and the terminal:
  - 1.3: WhatsApp, File Explorer and Brave, each "middle of the taskbar";
  - 1.4: Start;
  - 2.1: from the desktop (2 window elements), "Volume Speakers";
  - 2.2: Network, twice, each saying Bluetooth is in the Quick Settings panel it opens; the photo
    shows the box on the Wi-Fi icon. That is the opener the chooser rule asks for;
  - 3.1: Volume, drawn with the taskbar read at 34 controls, then 33;
  - 3.2: "The taskbar changed while I was looking" (photo), and once "You've switched away from
    Claude" (photo; see below). No marker on a wrong button;
  - 4.1: "I couldn't find "Recycle Bin icon" among the 35 controls I can see in … Notepad and on
    the taskbar."

- **Seen in the 3.2 runs, not fixed: the taskbar sometimes reads EMPTY.** Four times the read gave
  `[pointing] taskbar: 0 controls` in 4-6 ms (a normal read is about 150 ms and 33 controls), each
  while she was opening or switching apps with Claude in front. The same reads gave 33 at other
  moments.
  - **What it caused:** twice "I couldn't find "Brave icon on the Windows taskbar" among the 89
    controls I can see in Claude.", which does not say the taskbar could not be read. Once the
    chooser, given only Claude's controls for a taskbar question, picked one of them (362 output
    tokens); it was refused only because she had switched away. Had she not, a marker could have
    gone on a control in Claude that mentions Brave. Once the re-read was empty, refused as
    "changed" (correct).
  - **Cause found (2026-12-06): opening Start or Search empties the taskbar's whole UI Automation
    tree for about 5-13 s.** Not the app: `scripts/taskbar-watch.ps1`, a separate read-only
    process reading Shell_TrayWnd every 100 ms while Sejal clicked around, saw five empty runs,
    and **every one began the moment SearchHost (the Start or Search flyout) came to the front**
    with the cursor on the taskbar's Start or Search button. They lasted 10.4, 7.7, 7.3, 4.8 and
    12.5 s, whatever app was in front meanwhile (Telegram, Claude, Terminal, Explorer), then
    came back at once. While empty, the tree has nothing at all: 0 controls with off-screen ones
    counted, 0 raw elements, 0 children, the tray window visible at its usual rect, and an
    immediate second read is still 0. In the same minutes the app's own reads went empty too.
  - **Ruled out first** (`scripts/taskbar-empty-recon.cjs`): a maximized, a full-screen and a
    display-sized window over the taskbar all read 33-35. Flipping focus between test windows for
    40 s, and reading Claude's window then the taskbar in one process for 60 s: 499 reads, none
    empty.
  - **Also seen once:** with the Start flyout open, one read of Shell_TrayWnd returned **495**
    controls in 390 ms, so the Start menu's contents can appear under the taskbar for a moment.
    A pick from those would be refused by the re-read only if the flyout closed in between.
    **Fixed 2026-12-07** (`core/screen/taskbar.ts`): a taskbar candidate must lie wholly inside
    the taskbar's own rect. The window filter alone keeps anything within 24 px of it, which
    takes in the menu's bottom row. Test: a menu power button 4 px above the taskbar is not a
    candidate (red before the fix). Not live-watched: it needs Start open at the moment of the
    read.
  - **Fixed 2026-12-07, re-watched by Sejal (R.2, ticked 2026-12-07).** Seen in R.2 and not
    fixed: the fourth ask, made after she waited 15 s, still read 0 controls, so an empty stretch
    can last longer than the 5-13 s the watcher saw (the fourth ask came after three earlier ones
    and a 15 s wait). Whether the app's reader recovers later than Windows does is not known: a
    separate process read 33 shortly before her fifth ask, which then read 33 too.
    "Ask me again in a moment" may undersell it. A taskbar that is there but reads empty is
    **Measured 2026-12-07 (Sejal, `scripts/taskbar-watch.ps1`):** after Start opened at
    01:39:03 the taskbar read empty for **241.7 s**, through two more openings and 40 s
    stretches with nothing touched, and came back when something happened in Claude. So it is
    not a timed wait. **While empty, its content window (DesktopWindowContentBridge) read 29
    controls every time**: every button, at the same rects as the full read, which adds only
    four unnamed panes that are never candidates.
    **Fixed 2026-12-07, re-watched by Sejal (R.3, ticked 2026-12-07 on its third try: 29
    controls through the content window, the marker on Brave, while the taskbar's own tree was
    empty for 29.4 s):** the host has a TRAYKID command reading that window
    (first by class with FindWindowEx, which read 0 in R.3's second try; now by walking every
    window nested in the taskbar, as the watcher does, taking the one with the most controls),
    reporting the taskbar's own rect; `readTaskbarThrough` (WindowsElements.ts) asks for it only
    when TRAY reads empty, and uses it only when it has elements. A missing, failed or empty
    second read leaves the empty read, and pointAt's "couldn't read the taskbar" path is
    unchanged behind it. Its sentence now says "Windows sometimes hides its buttons after Start
    or Search opens. Ask me again in a little while." Measured through the real host script:
    TRAY 33 elements, TRAYKID 29, Brave at 1093,1008 66x72 in both. The first version found
    no window: PowerShell passes `$null` as "" to a string argument, so `FindWindowEx` looked
    for an empty title; it now passes `[NullString]::Value`. Tests: 5 for `readTaskbarThrough`;
    mutations: never falling back (1 failed), always asking (1), trusting an empty or failed
    second read (2). `npm test`: 4448 passed, 139 skipped, across 190 files.
    now "can't be read just now", not "no taskbar" (`src/core/tools/pointAt.ts`):
    - the chooser's request says `Taskbar: could not be read just now.`, and its system prompt
      says to answer NONE for a taskbar question then, never a window control. This is a prompt
      rule, not a code check: nothing in code can tell a taskbar question from a window one;
    - a not-found answer gets `TASKBAR_UNREADABLE` after it ("I couldn't read the taskbar just
      now — Windows hides its buttons for a few seconds after Start or Search opens. Ask me
      again in a moment.");
    - an empty RE-read after a taskbar pick refuses with that sentence, not "The taskbar
      changed";
    - on the desktop (window unreadable too) the window's refusal is followed by it; with the
      planner's `say` the answer is unchanged;
    - an auto-hidden taskbar (buttons read, none on screen) is unchanged: not "unreadable".
    No retry: the empty stretch lasts 5-13 s.
  - **Tests:** 9 in `tests/taskbarPointing.test.ts`, 2 in `tests/modelChooser.test.ts`, and
    `tests/timedPointing.test.ts` now checks the sixth argument is forwarded. **Mutations, each
    broken with Edit and reverted:**
    - an empty taskbar taken as no taskbar: 2 tests failed;
    - the chooser never told: 1;
    - an empty re-read let through to "changed": 1;
    - the sentence added to every not-found: 2;
    - the desktop refusal without it: 1;
    - the request ignoring the flag: 1;
    - the timing wrapper dropping it: 1;
    - the real chooser dropping it: **survived**, so 2 tests were added in
      `tests/modelChooser.test.ts`, which then caught it.
    `npm test`: 4440 passed, 139 skipped, across 190 files.

- **Seen: one "changed" refusal on the desktop with both reads at 33. Cause found and fixed
  2026-12-07.** Before the 2.2 photo's runs; `sameButtonStill` failed on the picked button with
  the count unchanged. A refusal, never a wrong marker.
  - **Cause:** a tray button whose AutomationId is shared (every tray icon is "SystemTrayIcon")
    was identified by the FIRST WORD of its name, and "Show Hidden Icons" and "Show Desktop" are
    both "show". Two matches on every re-read, so a pick of either was always refused as
    "changed". `scripts/taskbar-diff-recon.ps1`, reading the taskbar every 1.5 s for 60 s with
    nothing touched: "name:show matches 2 buttons" on 39 reads of 39, and no other button
    changed. The run was a Bluetooth question on the desktop, and the chooser is told small tray
    icons sit behind Show Hidden Icons, so that pick is the likely one; the log does not record
    which button was picked.
  - **Fix:** the identity is the name's label, cut as `taskbarShortName` cuts it ("Show Hidden
    Icons", "Show Desktop", "Clock", "Volume Speakers"). Tests: both Show buttons pass an
    identical re-read and fail a shifted one, with the shared id and first word asserted as the
    precondition (red before the fix). Not live-watched.
