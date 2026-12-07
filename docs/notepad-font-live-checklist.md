# M37 finding 1 (Notepad's font) — live verification checklist (by hand)

> **Written 2026-12-07; not run yet.** Asked where to change the font in Windows 11 Notepad, the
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

- [ ] **1.** In Notepad, press the hotkey and say or type **"where can I change the font?"**
      **Expect:** the marker on the **Settings gear** (top right), and a line saying fonts are
      **usually** set there. **Wrong:** the marker on View, Edit or Writing tools, or a line
      saying the font is definitely somewhere. "It's not here" is not a pass for this box, but
      write it down: it is the safe answer the rule allows.
- [ ] **2.** In Notepad, **"how do I switch to dark mode?"** **Expect:** Settings again, with
      "usually". (The eval has no case for this one; it checks the rule is not only about fonts.)
- [ ] **3.** Controls, the rule must not take these over. In Notepad, **"where do I save this?"**
      points at **File**, and **"point at the View menu"** points at **View** (the name says it
      is the thing asked for).
- [ ] **4.** On the desktop or in any window, **"where's the volume?"** still points at the
      volume on the taskbar, not at a Settings entry.

## Findings

- **First try, 2026-12-07 (about 17:41 UTC): not a run of box 1.** Sejal's photo showed "I
  couldn't finish that: something went wrong before anything was done", then "OpenAI Realtime
  wasn't available, so I listened on this computer instead". The dev log shows every call to
  OpenAI failing at that moment: Realtime timed out, and the planning call (`chooseTool`) failed
  with `APIConnectionError` (socket closed) and then `APIConnectionTimeoutError` twice. Planning
  never finished, so the pointing (and the chooser this fix changed) was never reached. A minute
  later the API answered from this machine (three requests, 0.35–1.4 s). Box 1 stays open, to be
  run again. Also seen: on the whisper fallback, one try was heard as "Will can I change the
  phone?".
