# M37 finding 1 (Notepad's font) — live verification checklist (by hand)

> **Written 2026-12-07; run by Sejal the same day: 3 of 4 ticked** (box 2 open, see F2). F3's fix
> was re-watched the same day: R.1 ticked, with a new finding, F4 (a tall island has no clear
> place). Asked where to change the font in Windows 11 Notepad, the
> app pointed at "View" (live, M36 and M37) and said the font was there. The font is under
> Settings, the gear at the top right. The chooser now picks Settings, Options or Preferences for
> an option of the app itself when the window has one, says "usually", and answers "not here"
> rather than pick a menu whose name only sounds related (spec.md §9, "M37 finding 1").
>
> A ticked box means **a person at the keyboard watched it happen in the running app**: no test,
> eval or recon script earns a tick here. An open box means *not seen by a person*, not *failing*.
>
> Before starting: restart `npm run dev` after pulling. Open Windows 11 Notepad (the new one, with
> tabs and the gear at the top right) and click into it, so it is the window in front when you
> press the hotkey. "Let it see my screen" may be on or off; note which.

What the eval showed before you run this (gpt-5-mini, the control list read from your Notepad on
2026-12-07): before the change, 10 of 15 trials passed, and the wrong picks were "Writing tools"
(4) and an AMBIGUOUS between two menus (1). After it, Settings 28 of 28. An eval is not this
check: M36's case passed in the eval and still landed on View live.

- [x] **1.** *(Sejal, 2026-12-07: "worked right", twice; both answers said "usually".)* In Notepad, press the hotkey and say or type **"where can I change the font?"**
      **Expect:** the marker on the **Settings gear** (top right), and a line saying fonts are
      **usually** set there. **Wrong:** the marker on View, Edit or Writing tools, or a line
      saying the font is definitely somewhere. "It's not here" is not a pass for this box, but
      write it down: it is the safe answer the rule allows.
- [ ] **2.** *(Run 2026-12-07: not pointed, answered in words, see F2.)* In Notepad, **"how do I switch to dark mode?"** **Expect:** Settings again, with
      "usually". (The eval has no case for this one; it checks the rule is not only about fonts.)
- [x] **3.** *(Sejal, 2026-12-07: File right; View chosen right, but the island covered it, see F3.)* Controls, the rule must not take these over. In Notepad, **"where do I save this?"**
      points at **File**, and **"point at the View menu"** points at **View** (the name says it
      is the thing asked for).
- [x] **4.** *(Sejal, 2026-12-07: "worked right".)* On the desktop or in any window, **"where's the volume?"** still points at the
      volume on the taskbar, not at a Settings entry.

## Findings

- **First try, 2026-12-07 (about 17:41 UTC): not a run of box 1.** Sejal's photo showed "I
  couldn't finish that: something went wrong before anything was done", then "OpenAI Realtime
  wasn't available, so I listened on this computer instead". The dev log shows every call to
  OpenAI failing at that moment: Realtime timed out, and the planning call (`chooseTool`) failed
  with `APIConnectionError` (socket closed) and then `APIConnectionTimeoutError` twice. Planning
  never finished, so the pointing (and the chooser this fix changed) was never reached. A minute
  later the API answered from this machine (three requests, 0.35–1.4 s). Box 1 was run again
  after it (below). Also seen: on the whisper fallback, one try was heard as "Will can I change the
  phone?".

The findings below are from the run that followed, 2026-12-07, Sejal's photos and the dev log.

- **F1. Box 1's first answer was slow ("took more time than usual").** First audio 21.2 s after
  Enter: hearing 11.1 s and planning 9.2 s, just after the outage above; the chooser took 4.4 s.
  The second try: hearing 6.4 s, planning 1.5 s, chooser 4.2 s, first audio 8.3 s. The chooser
  took 4.2 to 5.2 s for the font, File and the volume alike (8.5 s once, for View), so the new
  rule is not what was slow. Not fixed; nothing to fix in this change.
- **F2. "How do I switch to dark mode?" was answered in words, not pointed.** The log shows
  `answered [reply: model answer]` and no pointing step: the planner chose a plain answer, so the
  chooser and this fix's rule never ran. The answer covered both readings (Windows: Settings >
  Personalization > Colors; Notepad: its Settings gear), with a slip, "a dark or dark theme". Same
  shape as M37b's lesson: a "how do I" question can go to words or to pointing, and the planner
  decides. Not fixed; queued for Sejal's say.
- **F3. The island covered the thing being pointed at.** "Point to View": the chooser picked View
  (log: `Pointing at "View" — top left of Untitled - Notepad`) and the marker was drawn there, but
  the island, at the top centre of the screen, sat over Notepad's View menu, so the box and label
  were drawn on top of the island and the menu itself could not be seen. File, left of the
  island, was clear. Cause: the island's place is fixed (M38) and pointing does not move it.
  *Fixed 2026-12-07, not re-watched (R.1):* before the marker is drawn, the island moves to the
  bottom centre of the screen if its place at the top would cover the marker's box, arrow or label
  (spec.md §9, "Re-watch finding F3"). A recon with stand-in windows read the screen: the island
  had left the top before the marker appeared in 6 of 6 rounds.

## Re-watch

Restart `npm run dev` first. Keep the dev terminal in view: each pointing answer now logs
`[pointing] island at the top` or `[pointing] island at the bottom`.

- [x] **R.1** (F3). *(Sejal, 2026-12-07: "1,2,3 worked right", photos; log `[pointing] island at
      the bottom (marker area 386,164 364x176)` for View, `at the top` for the volume. "Where do
      I save this?" logged `at the bottom` (marker area 285,164 360x176): the File label, at its
      largest, reaches under the island, so the rule moved it; the expectation below was wrong,
      not the rule. Two later runs found F4.)* In Notepad, **"point to the View menu"**. **Expect:**
      - the island jumps to the **bottom centre** of the screen just before the marker appears;
      - View, its pink box, the arrow and the "View" label are all visible, with nothing of the
        island over them;
      - the log shows `[pointing] island at the bottom`. Without that line the fix's path did not
        run, and this box stays open.
      Then:
      - press the hotkey again: the island opens at the **top**;
      - **"where's the volume?"** leaves it at the top (`island at the top`);
      - **"where do I save this?"** (File, left of the island) leaves it at the top.
- **F4. A tall island has no clear place, so the marker is still drawn on it.** Sejal, R.1's
  re-watch (2026-12-07), with the history thread making the island tall:
  - Notepad moved lower, "where is the View menu?": the log said `island at the top (marker area
    386,312 364x176)`. The island stayed at the top and the marker was drawn on it (first photo).
  - Notepad at the top again (`marker area 386,105 364x176`): it moved to the bottom, and the
    arrow and the "View" label were drawn on the island's top part (second photo).
  - Cause: the island's height. With the thread it grows to its ceiling, 70% of the work area
    (470 of 672 DIP), so its top place (8-478) and its bottom place (194-664) share the middle
    284 DIP of the screen. A marker, about 176 DIP tall with its arrow and label, is clear of
    both only near the very top or bottom. `islandAnchorFor` then takes the smaller overlap,
    which still covers part of the marker. The gap was named in spec.md §9, and live it is the
    common case once a few turns are in the thread.
  - **Left as it is** (Sejal, 2026-12-07: "let it be like this"), a known limit and not queued.
    The fix offered was to shrink the island to the clear room while the marker is up, with its
    thread scrolling inside.
