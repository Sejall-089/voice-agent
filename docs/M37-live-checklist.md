# M37 — live verification checklist

> **STATUS (closed 2026-12-06): 11 of 11 ticked by Sejal.** None is covered by script or test
> only, and none was left unrun. H1 failed on its first pass, was fixed the same day, and was
> re-watched. The **Findings** at the end are queued, not fixed.
>
> A ticked box means **a person at the keyboard saw or heard it**. No test, eval or script earns
> a tick here. An open box means *not seen by a person*, not *failing*.
>
> M37b makes a spoken instruction faster. `spec.md` §2 ("Added after v0 (M37)") and §9 (M37)
> have the design.
> - **OpenAI Realtime hears you** (the default, Settings → Privacy → *How it hears you*): at the
>   hotkey a connection opens; at Enter your recording is sent, transcribed, and the same
>   connection decides what to do, in text. Every gate and confirm dialog is unchanged.
> - **Piper still speaks**, now one sentence at a time, the next made while one plays.
> - **A caption** in the bar shows the sentence being said, and goes when the voice stops.
> - **On this computer** is the old path: whisper and the chat model. Dictation is always local.
>
> **How results are marked** (same convention as the earlier checklists in `docs/`):
>
> - `[x]` **Human-verified**: a person saw, heard or did it.
> - `[ ]` **Not yet watched**, including everything that only a test or a script has shown.
>
> **Nothing here sends a message or files anything.** H3 opens a Slack confirm dialog, which you
> **Cancel**. Every other check only asks questions.

Run `npm run dev` (clear `ELECTRON_RUN_AS_NODE` first). Restart it after pulling. Voice output
(Piper) should be set up: most checks are about hearing.

At startup the terminal says which voice is in use:
`[main] voice: OpenAI Realtime (gpt-realtime-2.1-mini); whisper if it is unreachable`.

For each spoken check, note three lines in the terminal:
- `[main] … [timing: heard N ms; plan N ms (k calls); run N ms]`;
- `[speech] synth N ms; first audio N ms after Enter` — **the headline number** (today's
  pipeline measured 5.8 s; the built Realtime path measured about 2.4 s);
- `[llm] transcribe gpt-4o-mini-transcribe: …` and `[llm] planning gpt-realtime-2.1-mini: …`
  — one each when Realtime heard and planned the press. **Neither appears when nothing was sent.**

## Already shown by machines (not ticks)

- `npm test` at M37 close: 4351 passed, 131 skipped, across 185 files (one more skipped). Typecheck clean.
- **The screen-talk eval through `RealtimePlanningClient`** (`tests/eval/screenTalk.eval.test.ts`,
  `M37_REALTIME_EVAL=1`, 13 cases × 3, a fresh real session per trial, 2026-12-05): **39 of 39**.
  Decision median 1.2 s once connected (0.6–2.4). **20 of the 39 responses came with words beside a
  tool call**, every one dropped by the parser — the preamble M37a found is common, and is never
  shown or spoken.
- **`scripts/realtime-app-recon.ts`** (the app's own press, transcriber, planning client and `ws`
  connection; Piper-spoken clips; M36's screens), 12 trials: **12 of 12 right**, every transcript
  exact (`#social` included). Medians: connected 1.1 s after the press; transcript 0.91 s after
  Enter; decision 2.29 s after Enter; **first audio ≈ 2.4 s after Enter** (1.6–3.2), with Piper's
  first sentence.
- **`scripts/caption-recon.cjs`** (the built bar page, its real preload, a real window, audio
  muted): 7 of 7. The caption is each sentence while its clip plays, drawn and visible, and gone
  when the voice stops; the result stays.

## Human-only

- [x] **H1. A spoken question, timed by ear.** Press the hotkey and say **"what's the capital of
      France?"**, then Enter.
      Expect: the answer starts in **about 2–3 seconds** (it was about 6). Write down the
      `first audio N ms after Enter` figure, and the `heard` and `plan` numbers. Both `[llm]`
      lines appear (transcribe, then planning on `gpt-realtime-2.1-mini`).

- [x] **H2. A question about the screen.** With an error dialog or a chart on screen (as in M36's
      H1/H2), say **"what's this error?"** or **"what does this chart say?"**.
      Expect: an answer drawn from the screen, as fast as H1 give or take a second. With text
      copied first, the clipboard is unchanged afterwards.

- [x] **H3. No announcement before the dialog.** Say **"send hello to #social on Slack"**.
      Expect: the confirm dialog, unchanged from before, with the exact text. **Nothing is heard
      or shown before it saying the app is sending** ("Got it, sending…" is what the model writes
      and the app must drop). **Cancel** it: nothing is sent.

- [x] **H4. The caption follows the voice.** Ask something with a longer answer, e.g. **"what
      does this chart say?"** or **"explain what a DNS server does"**.
      Expect: under the input, a line with a blue bar on its left shows **the sentence being
      said**, changing as the voice moves on, and **gone when the voice stops**. The full answer
      stays below it. A one-sentence answer has **no caption**, only the answer, once (changed
      after H1's photo showed it twice). The bar does not vanish while it is still speaking; it hides about 12 s
      after the voice stops (if you never clicked into it).

- [x] **H5. Escape before Enter sends nothing.** Press the hotkey, say a few words, then press
      **Escape**.
      Expect: the bar closes and **no `[llm] transcribe` line** appears: the connection carried
      only its settings. Do the same once by starting to type over the recording.

- [x] **H6. Barge-in.** Ask H4's question again, and while it is speaking press the hotkey.
      Expect: the voice stops at once, the caption goes, and the bar is listening.

- [x] **H7. Typed, in Realtime mode.** Press the hotkey and **type** "what's 15 percent of 240?".
      Expect: "36", spoken; an `[llm] planning gpt-realtime-2.1-mini` line and **no transcribe
      line**.

- [x] **H8. On this computer.** In Settings → Privacy → *How it hears you*, choose **On this
      computer (whisper)**. Ask H1 again by voice.
      Expect: it still works, slower; **no `[llm] … gpt-realtime` or transcribe line**, and the
      planning line is the chat model (`gpt-5-mini`). Switch back to **OpenAI Realtime**
      afterwards; no restart is needed either way.

- [x] **H9. Dictation stays local.** With Realtime chosen, dictate into Notepad (Ctrl+M).
      Expect: the words are typed as before, and **no `[llm] transcribe` line** appears.

- [x] **H10. The Settings choice reads right.** Open Settings → Privacy.
      Expect: *How it hears you* with two choices — "OpenAI Realtime — faster; your recording
      goes to OpenAI" and "On this computer (whisper) — slower; your recording stays on this PC"
      — and the note that replies are spoken on this PC either way.

- [x] **H11 (optional). Realtime unreachable.** Only if whisper is set up. Turn Wi-Fi off, press
      the hotkey, say something, Enter.
      Expect: the status line **"OpenAI Realtime wasn't available, so I listened on this
      computer instead. Nothing was sent to it."**, then whisper's transcript as `heard:`. (The
      planning call that follows also needs the network, so it fails: that part is expected.)
      Turn Wi-Fi back on.

## Results

- **H1, 2026-12-06: not passed** (Sejal's three photos and the terminal; action log rows 727–731).
  - Five times "What is the capital of India?". Every transcript was exact.
  - Runs 1 and 5 answered. Runs 2 and 3 answered her clipboard note. Run 4 showed the fixed
    refusal (an empty reply).
  - First audio: 5754, 3713, 3291, 2911, 2562 ms. Run 1 waited 3.46 s for the voice to load, now
    done at startup.
  - **Fixed the same day** (spec.md §9 M37b): the Realtime request now ends with the question,
    and the eval with her question added passes 42 of 42. **Ask H1 again** after pulling and
    restarting. Also look for the following:
    - `[speech] voice warmed in N ms` at startup;
    - on the second ask with the same clipboard, `clipboard: N chars, unchanged since the last
      request` on the `[main]` line.
- **H1, asked again on 2026-12-06 after a6164fb: ticked.** Sejal: "h1 worked right", with a photo of
  the bar.
  - Startup: `[speech] voice warmed in 4302 ms`.
  - "What is the capital of India?" was answered "The capital of India is New Delhi." "What is the
    capital of Maharashtra?" was answered "…Mumbai."; the caption and the result were both shown.
  - First audio for those two: **2404 ms** and **2500 ms** after Enter (heard 981 / 1110 ms; plan
    1167 / 1159 ms). It was 5754 ms on the first ask before the fix.
  - Three more asks: 3706, 2927 and 2876 ms. The 3706 ms one was a three-sentence answer about
    Gwalior, with plan 2328 ms.
  - Both `[llm]` lines appeared on every press.
  - **Not exercised live:** the clipboard was empty (0 chars) for every ask, so the "unchanged since
    the last request" line was not seen. That fix is shown by tests and the eval only.
- **H2–H11, 2026-12-06: all ticked by Sejal** ("worked right" for each, with five photos):
  - H7: typed "what's 15 percentage of 240?" was answered "15% of 240 is 36. Simple math
    check: (15/100) × 240 = 36.", with the second sentence as the caption.
  - H9: dictation into Notepad typed her words; the bar showed "Dictating into —" and then
    `Typed:`.
  - H10, her words: "OpenAI Realtime is noticeably faster".
  - H11: "worked as you said".
## Findings

- **Seen in the photos, not part of any check here (queued, not fixed):**
  1. **Pointing in Windows 11 Notepad still points at "View".** "Where can I change the font?"
     pointed at View and said "The View menu contains display options including font settings".
     Notepad's font is under Settings (the gear). It is the same live miss as M36; the chooser
     eval's case did not hold live.
  2. **The spoken narration is a guess.** Before the window was read, the voice and the caption
     said "Checking the controls on screen for the Font or Format menu in the Notepad ribbon or
     toolbar…". The target was written by the model from the screenshot, and Windows 11 Notepad
     has no Format menu. This is M36's lesson about words written before the window is read,
     arriving through `narrate`. *Fixed 2026-12-06 with taskbar finding 1.1: the narration is
     "Checking the controls on screen…" (`docs/taskbar-live-checklist.md` R.1 re-watches it).*
  3. **The caption shows the text as prepared for the voice, not as written.** H7's caption read
     "Simple math check:, 15/100 × 240 = 36." The result read "Simple math check: (15/100) × 240
     = 36.": the brackets were replaced for speech, leaving ":,".
  4. On the desktop, "point out the Bluetooth icon" answered "I can't point inside this window
     yet": the taskbar and tray cannot be pointed at. That is M16's scope line ("enumeration is
     scoped to the foreground window"), not a Windows limit.
     - A read-only recon (2026-12-06) read her taskbar through UI Automation: 31 on-screen
       controls in 106 ms, each with a name and a rectangle (Start, Search, apps, Show Hidden
       Icons, Network, Volume, Battery, Clock).
     - There is no Bluetooth button on it: in Windows 11 that lives in the hidden-icons overflow
       or in Quick Settings, popups that exist only once opened.
     - Taskbar pointing is the next piece of work, planned before M38.
- **Fixed during the live pass, and re-watched:**
  - H1's clipboard and screenshot answers (the Realtime request now ends with the instruction);
  - the first reply's 3.5 s wait for the voice (warmed at startup);
  - a one-sentence answer drawn twice (the caption is left out when it repeats the result).
- **Fixed, not seen live:** the M36 "unchanged since the last request" label, which the app had
  never sent. Her clipboard was empty in every H1 ask, so the console line was not seen.
