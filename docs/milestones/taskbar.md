# Pointing at the taskbar: the record

Moved word for word from `spec.md` §9 on 2026-12-24. A § number means a section of `spec.md`. A milestone that
"above" or "below" names has its own file here. This is a record: what is open now is in [STATUS.md](../STATUS.md).

---

- [x] **Taskbar pointing (after M37, before M38).** Planned and approved 2026-12-06. Built
      2026-12-06; **closed 2026-12-07 by Sejal after her live pass, 14 of 14 ticked**
      (`docs/taskbar-live-checklist.md`), with the gaps named under "Closed" below. From M37's
      finding 4: on the desktop, "point out the Bluetooth icon" answered "I can't point inside
      this window yet". The design and its limits are in §2 "Added after v0 (taskbar pointing)"
      and §6d.
  - **Recon, read-only** (`scripts/taskbar-recon.ps1`): her taskbar, 31 controls, 183 ms cold
    then about 50 ms, the same count on all five reads. No `Shell_SecondaryTrayWnd`. Names carry
    newlines and U+200E marks (the clock), so candidate names are now put on one line with the
    marks removed, for windows too (`cleanName`). The read is `tests/fixtures/uia/taskbar.json`.
    The desktop-in-front case (`-WaitForDesktop 5`, Sejal pressing Win+D) is not run yet: it
    would say why the desktop answered "unreadable".
  - **Z-order recon** (`scripts/taskbar-zorder-recon.cjs`, a click-through window over the
    taskbar): the marker above the taskbar at 0.5, 3, 8 and 12 s (z=15 against z=193). The
    taskbar was not topmost during that run, so the case where it is (no full-screen window in
    front) rests on the live check.
  - **Built:**
    - `Candidate.surface`, `ElementSurface.readTaskbar`;
    - `core/screen/taskbar.ts` (which buttons, their place words, the re-check);
    - the chooser's two blocks and two rules (when to pick the taskbar; popups);
    - the gate (`surface` tells twins apart; not-found names the taskbar);
    - `pointAt`'s flow, and the host's `TRAY` command with `parseTrayLine`.
  - **Tests:** 29 new in `tests/taskbarPointing.test.ts`; `npm test` 4380 passed, 131 skipped,
    across 186 files. Typecheck clean.
  - **Mutation pass: 14 mutations, all caught**, each made and undone with Edit:

    | Rule broken | Caught by |
    | --- | --- |
    | taskbar numbered from 1 again | "numbers on from the window's controls" and 5 pipeline tests |
    | the taskbar block dropped from the request | "the window's controls, then the taskbar's…", "an unreadable window says so…" |
    | no "wholly on the display" filter | "an auto-hidden taskbar…", "a button partly off the display…" |
    | `surface` left out of the twin rule | "a window's Search and the taskbar's Search are not twins" |
    | "still in front" applied to a taskbar pick | "still draws when the user has switched apps" |
    | names not put on one line | "puts every name on one line…", "draws when only the clock ticked" |
    | invisible marks kept | "puts every name on one line…" (and 2 more) |
    | the re-read skipped | "refuses, drawing nothing, when the buttons moved" |
    | buttons identified by full name | "yes, when the clock has ticked…", "draws when only the clock ticked" |
    | an unreadable window refuses before the taskbar | "points at the taskbar instead of refusing" |
    | a taskbar read failure escapes | "a taskbar that cannot be read leaves window pointing…" |
    | a window's nine-way position words on the taskbar | "names each place on the strip…" and 5 more |
    | the not-found sentence without the taskbar | "nothing found: the sentence says the taskbar was looked at too" |
    | `TRAY none` read as a failure | "parses a taskbar, 'none', and refuses anything else" |

    One more, re-justifying an old test rather than a new rule: skipping the window's "still in
    front" check for every pick fails `pointAt.test.ts`'s two stale tests and the new "a WINDOW
    pick still refuses when the user switched apps, with the taskbar in the list".
  - **Eval, run at Sejal's request (2026-12-06): 27 of 27**, gpt-5-mini as the app resolves it,
    3 trials, 27 calls, est $0.012 (`M36_SCREEN_EVAL_ONLY=chooser` in `screenTalk.eval.test.ts`).
    The chooser prompt gained two rules, and a rule is read by every case (M28, M37), so controls
    ran beside the taskbar cases:
    - **Controls:** the Notepad font case NONE 3 of 3, with and without the taskbar listed;
      "where do I save this file?" File 3 of 3, never a taskbar entry.
    - **Taskbar:** the volume, Brave and the clock, from Notepad, 3 of 3 each.
    - **Desktop (taskbar alone):** the volume 3 of 3.
    - **Bluetooth**, from Notepad and the desktop: Network 5 of 6, Volume 1, each with a SAY
      naming Quick Settings and "usually".
    - **Seen, not graded:** the label and the spoken sentence use the full UIA name ("Network
      304,305,306,307 Internet access"). The live pass will say whether that reads badly.
  - **Proven by tests and the eval:** everything above. **Live-only:** the marker visible above
    the taskbar, the real chooser on her real screen, and the desktop case end to end.
  - **Live finding 0.1 (2026-12-06): a reader bug from M16, exposed by the taskbar read.** In
    Notepad, "where's the file menu?" answered "I can't point inside this window yet", with
    `[pointing] taskbar not read`, on a PC so loaded Piper took 9.3 s for a line.
    - **Cause:** the UIA host answers in order with no id. A request that timed out was removed
      from the queue and its late reply went to the next request: the window read got another
      command's answer, the taskbar read got the probe's. Before the taskbar read, nothing was
      sent right after a timeout, so the late reply was dropped. M19's lesson again: a new path
      that does not pass through the accident.
    - **Fix:** `src/main/uia/replyQueue.ts`: a timed-out request keeps its place and swallows
      its late reply, and the reader logs which request was slow. `tests/replyQueue.test.ts` (5
      tests); restoring the old removal fails 3. `scripts/taskbar-host-repro.ts` (read-only)
      drives the real host the way pointAt does: Notepad 26, taskbar 34, every round.
    - **Re-watched by Sejal:** 0.1, "marker on File". **Queued:** a slow read refuses as `unreadable`, so the answer says
      "I can't point inside this window yet" when the truth was "it took too long".
    - `npm test`: 4387 passed, 139 skipped, across 188 files.
  - **1.1 ticked by Sejal (2026-12-06):** the marker on the volume icon, above the taskbar. That
    is the z-order case the recon could not cover. Two findings, both fixed the same day; the
    re-watch is checklist R.1:
    - **The previous marker flashed for a moment before the new one.**
      - **Reproduced:** `scripts/overlay-flash-recon.cjs` reads pixels from the composed desktop.
        8 of 8 rounds showed the previous answer for 30-90 ms after the show.
      - **Cause:** the marker was one window, hidden between answers. A hidden window keeps its
        last picture and Chromium paints nothing while it is hidden, so the show put the old
        answer up until the new page's first frame (about 200 ms).
      - **Measured and rejected:** opacity 0 until two animation frames had run, 7 of 8 (the
        frames ran at about 30 ms, the screen at about 200); blanking the page before hiding,
        0 of 8 but resting on a frame painting in time.
      - **Fix:** a new window per answer (`src/main/screen/markerLifecycle.ts`): 0 of 8, about
        35 ms slower to load.
    - **The answer was too long to hear.** The narration now names no target ("Checking the
      controls on screen…"), which also fixes M37's finding 2. A taskbar button is said and
      labelled without its live value (`taskbarShortName`: "Volume Speakers", not "Volume
      Speakers (Realtek(R) Audio): 88%"). The chooser's names are unchanged, so the eval's input
      is too.
    - **Mutation pass, 11 rules, one at a time with the Edit tool:**

      | Rule broken | Caught by |
      | --- | --- |
      | `clear()` keeps the window | 4 lifecycle tests |
      | `point()` reuses the open window | 3 lifecycle tests |
      | the load not raced against removal | 2 lifecycle tests (hang to timeout) |
      | no "removed or replaced" check before showing | 2 lifecycle tests |
      | a failed load leaves its window | 1 lifecycle test |
      | `clear()` leaves the dismiss timer | **survived**; a new test (a cleared marker's timer firing while the next one loads) now catches it |
      | the narration names the target | 2 `pointAt` tests |
      | the label is the full name | 3 pipeline tests |
      | no app-button branch | 6 short-name tests |
      | the value cut ignores digits | 4 tests (3 short-name, 1 pipeline) |
      | no whole-name fallback | 1 short-name test |

    - **Known gap:** the old lifecycle exactly (hide, reload, show) cannot be written against
      `MarkerWindow`, which has no hide. That is the point of the fix, but it means the test
      cannot show the flash itself; the recon and R.1 do.
    - `npm test`: 4417 passed, 139 skipped, across 189 files.
  - **R.1 (2026-12-06): no flash, the short wording heard, and the marker on the wrong button.**
    Sejal's photos show the box on the battery, labelled "Volume Speakers", and the 1.1 photo shows
    the same: **1.1 is reopened.**
    - **Cause, measured** (`scripts/overlay-tray-recon.cjs`): the marker window is exactly the
      size of the display. Windows takes it for a full-screen app and turns on Do Not Disturb,
      and the taskbar gains a "Notifications" button that moves every tray icon left 42 px
      (Volume 1705 -> 1663, Power 1747 -> 1705). The marker is drawn where Volume was read, before
      the window existed: on the battery. One DIP shorter than the display, the tray is
      unchanged.
    - **Why nothing caught it:** both taskbar reads come before the marker exists; drawing the
      answer is what moves the target. A window's controls do not move, so window pointing was
      right throughout. Every marker has also been switching Do Not Disturb on while it is up.
    - **Fix:** `overlayPlacement` makes the window one DIP shorter, starting one DIP lower, and
      computes the page's coordinates from that window. The recon with that exact shape: tray
      unchanged. Mutations: display-sized (4 tests fail), display-relative coordinates (2), the DIP
      off the bottom (5, including "the taskbar strip is inside the window").
    - **Re-watched by Sejal (2026-12-06):** 1.1 ticked again, the box around the speaker icon
      and no bell (checked zoomed); R.1 ticked with it. Checklist: 3 of 11.
  - **1.2 ticked by Sejal (2026-12-06):** the marker on the clock. Finding: the run took 41.3 s
    (planning 1.9 s, so about 39 s inside `pointAt`), with no request over its limit. Which
    stage is not logged; cause unknown, not fixed. Checklist: 4 of 11.
    - **Per-stage timings added** (`src/main/uia/timedPointing.ts`): main wraps the reader and
      chooser it gives the planner, and each call logs `[pointing] <stage> N ms (count)`, or
      `<stage> failed after N ms (<code>)`. Durations and counts only: no name, title or error
      message, and the error is rethrown as the same object. `tests/timedPointing.test.ts` (5);
      four mutations (the chooser dropping the user's words, logging a failure's message,
      rethrowing a new error, logging the window title) each fail 1-2 of them.
    - `npm test`: 4428 passed, 139 skipped, across 190 files.
    - **Repeated with the timings (Sejal, 2026-12-06): 8.6 s, not reproduced.** Window read about
      1.7 s (enumerate 989 ms, 197 elements), taskbar 152 ms, chooser 4461 ms (123 candidates),
      re-read 166 ms. Most likely cause of the 41 s, unconfirmed: the network, since Realtime
      failed to connect in the same minute and the chooser is a model call.
  - **The rest of the live pass (Sejal, 2026-12-06): 11 of 11 ticked.** 1.3 (WhatsApp, File
    Explorer, Brave), 1.4 (Start), 2.1 (volume from the desktop), 2.2 (Network, the box on the
    Wi-Fi icon, Bluetooth said to be in Quick Settings), 3.1, 3.2 (refusals, never a wrong
    marker), 4.1. **Two findings queued, not fixed:**
    - **The taskbar sometimes reads empty**: `taskbar: 0 controls` in 4-6 ms, four times, while she
      opened or switched apps with Claude in front. A taskbar question then got only Claude's
      controls: twice a not-found sentence that does not say the taskbar was unreadable, and once
      a pick of a Claude control, refused only because she had switched away. **Cause found
      (2026-12-06): opening Start or Search empties the taskbar's whole UI Automation tree for
      about 5-13 s** (0 elements of any kind, the tray window visible), whatever app is in front.
      `scripts/taskbar-watch.ps1`, a separate read-only process, saw five such runs, each
      starting as the Start/Search flyout came forward. A covering window was ruled out
      (`scripts/taskbar-empty-recon.cjs`: maximized, full screen, display-sized all read 33-35).
      Once, with Start open, the read returned 495 controls (the Start menu's): fixed
      2026-12-07, a taskbar candidate must lie wholly inside the taskbar's rect (the window
      filter's 24 px slack let the menu's bottom row through).
      **The empty read, fixed properly 2026-12-07 and re-watched (R.3, Sejal, 2026-12-07, third
      try: `taskbar: 29 controls (through its content window)` for both reads and the marker on
      Brave, while the taskbar's own tree was empty for 29.4 s):** measured again, the
      empty stretch lasted 241.7 s and is not a timed wait, but the taskbar's content window
      (DesktopWindowContentBridge) read every button at the same rects throughout. The host's
      new TRAYKID reads it, walking every window nested in the taskbar and taking the one with the
      most controls (a first version asked FindWindowEx for one child by class and read 0 in R.3's
      second try while the watcher's walk read 29); `readTaskbarThrough` (WindowsElements.ts) uses it only when TRAY reads
      empty and the content window does not. The "couldn't read the taskbar" path stays behind
      it, its sentence now "Windows sometimes hides its buttons after Start or Search opens. Ask
      me again in a little while." `npm test`: 4448 passed, 139 skipped, across 190 files.
      **Fixed 2026-12-07 and re-watched (R.2, Sejal, 2026-12-07: 4 refusals with the new
      sentence and no marker, then the marker on Brave; the fourth ask, after a 15 s wait, was
      still empty, so the stretch can run past 13 s: queued):** a taskbar that is there but reads empty is "can't
      be read just now", not "no taskbar". The chooser's request says so (`Taskbar: could not be
      read just now.`) and its prompt says to answer NONE for a taskbar question then. That is a
      prompt rule, not a code check. A not-found answer, the desktop refusal and an empty re-read
      each say `TASKBAR_UNREADABLE` ("…Windows hides its buttons for a few seconds after Start
      or Search opens. Ask me again in a moment."); an empty re-read is no longer "changed".
      `ElementChooser.choose` gained an optional sixth argument, `taskbarUnreadable`. No retry,
      since the stretch lasts 5-13 s. Mutations: 8 broken, 7 caught; the survivor (the real
      chooser dropping the flag) got 2 tests in `tests/modelChooser.test.ts`, which then caught
      it. `npm test`: 4440 passed, 139 skipped, across 190 files.
    - **One "changed" refusal on the desktop with both reads at 33**: cause found and fixed
      2026-12-07. Tray buttons share the AutomationId "SystemTrayIcon", so the re-check
      identified them by their name's first word, and "Show Hidden Icons" and "Show Desktop" are
      both "show": a pick of either was always refused (`scripts/taskbar-diff-recon.ps1`, 39 of 39
      reads). The identity is now the name's label (`taskbarShortName`). `npm test`: 4443 passed,
      139 skipped, across 190 files.
    - **Closed 2026-12-07 by Sejal ("Yes, close it")**, after R.3 passed: 14 of 14 live boxes
      ticked. `npm test` at close: 4448 passed, 139 skipped, across 190 files; typecheck clean.
      **Proven live:** pointing at taskbar buttons from a window and from the desktop, the
      Bluetooth answer (the button that opens it, and what to click next), the marker above the
      taskbar, a taskbar pick surviving an app switch, window pointing unchanged, the
      "couldn't read the taskbar" refusal (R.2), the empty taskbar read through its content
      window (R.3), and Show Desktop / Show Hidden Icons no longer refused as "changed" (R.4).
      **Closed with these gaps:**
      - Start menu entries kept out of the taskbar's candidates: by a test only, never watched
        (it needs Start open at the moment of the read).
      - "Answer NONE for a taskbar question while the taskbar can't be read" is a prompt rule,
        not a code check.
      - A slow window read is an `unreadable` refusal, so with the planner's `say` it ends "I
        can't point inside this window yet" when the truth was "it took too long". Queued.
      - The chooser is about half of a pointing answer (4.5 s with 123 candidates). A possible
        speed-up, not a bug.
      - The desktop-in-front recon (`taskbar-recon.ps1 -WaitForDesktop 5`) was never run.
      - R.3's photo shows the box's top edge over Brave and its other sides not at all;
        recorded, not investigated.
      - Still out of scope: open popups, desktop icons, a second monitor's taskbar, clicking.
      **Queued next:** M38 (a top-centre island, chat history); M37's findings 1 and 3 and
      M34's seven stay queued.
    - `npm test`: 4423 passed, 139 skipped, across 189 files.
