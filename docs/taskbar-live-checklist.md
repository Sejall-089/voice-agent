# Taskbar pointing — live verification checklist (by hand)

> **PARTLY RUN, 2026-12-06, by Sejal: 2 of 10 ticked (0.1 after a fix, 1.1).** A ticked box means **a person at the keyboard watched it happen in the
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

- [x] **1.1** *(Sejal, 2026-12-06: "marker on volume above taskbar"; terminal
      `[pointing] taskbar: 33 controls`. Two findings below.)* With Notepad in front, ask **"where's the volume?"**
      **Expect:** the marker on the speaker icon at the right end of the taskbar, drawn **above**
      the taskbar, and "Pointing at "Volume …" — right end of the taskbar." What could be wrong:
      the marker hidden under the taskbar (both are always-on-top windows). *(Script-verified
      only: `scripts/taskbar-zorder-recon.cjs` put the marker above the taskbar for 12 s, but the
      taskbar was not topmost during that run.)*
- [ ] **1.2** With VS Code (or a browser) in front, ask **"point at the clock"**.
      **Expect:** the marker on the clock, right end. What could be wrong: a minute ticking
      between the two reads refusing it (the re-check matches the clock by its first word).
- [ ] **1.3** Ask **"where is Brave on my taskbar?"** (or any app pinned or running there).
      **Expect:** the marker on that app's button, "middle of the taskbar" on Windows 11.
- [ ] **1.4** Ask **"where's the start button?"**
      **Expect:** the marker on Start.

## 2. The desktop (the M37 finding)

- [ ] **2.1** Press Win+D to show the desktop, then press the hotkey and ask **"where's the
      volume?"**
      **Expect:** the marker on the speaker icon, not "I can't point inside this window yet".
- [ ] **2.2** From the desktop, ask **"point out the Bluetooth icon"**.
      **Expect:** the marker on the Network/Volume/Battery button (or Show Hidden Icons), with a
      sentence saying Bluetooth is usually inside, and what to click after. What could be wrong:
      the chooser saying NONE, or a sentence claiming something your PC does not have. *(Eval
      only: gpt-5-mini picked Network 5 of 6 and Volume 1, each saying Quick Settings. Also
      check how the spoken sentence sounds: it reads the button's full name, "Network
      304,305,306,307 Internet access".)*

## 3. When things change mid-ask

- [ ] **3.1** Ask **"where's the volume?"** and, before the marker appears, switch to another
      window (Alt+Tab).
      **Expect:** the marker still drawn on the taskbar. (A window control in the same case is
      refused with "You've switched away…", which is unchanged.)
- [ ] **3.2** Ask about an app's taskbar button and open a new app while it is thinking.
      **Expect:** either the marker on the right button, or "The taskbar changed while I was
      looking — ask me again…". Never a marker on the wrong button.

## 4. Refusals

- [ ] **4.1** In Notepad, ask **"where's the recycle bin?"**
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

- **Seen in 1.1 (2026-12-06), queued, not fixed:**
  1. **The previous marker flashed first.** "Before pointing to volume, the pointer appeared in
     File menu for a milli sec." Likely cause (not yet reproduced): the overlay window keeps its
     last painted frame while hidden; `PointerOverlay.point()` loads the new page and then shows
     the window, which can display the old frame (0.1's File marker) before the new one paints.
     M16.11's stale-marker class, for a frame instead of a whole answer.
  2. **The answer is too long.** "Checking the controls line whole sentence and then actual long
     ans". Three parts stack up:
     - the narration repeats the planner's `target` ("…the system volume control icon or slider
       in the system tray or control area, often near the clock"): M37's queued finding 2;
     - the chooser's SAY;
     - the pointing sentence with the full UIA name ("Volume Speakers (Realtek(R) Audio): 88%").
