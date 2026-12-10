# M40 — live verification checklist (by hand)

> **Written 2026-12-10; not run yet.** M40 moved the Realtime voice's transcription from
> `gpt-4o-mini-transcribe` (OpenAI shuts it down on 2027-02-26) to `gpt-transcribe`, chosen by
> Sejal from M40b's measurements, and made it a setting (`LLM_TRANSCRIBE_MODEL`). spec.md §9 M40
> has the recon, the eval and the mutation pass.
>
> **What is already known without a person:** 380 of 380 Piper-spoken clips came back in English
> on the four models; on `gpt-transcribe` all 95 were word for word, about 0.8 s from Enter to the
> words; the app-path eval was 12 of 12 with first audio about 2.4 s after Enter, the same as
> before. **What only this pass can show:** your own voice and microphone (every clip so far was
> Piper's), which is also what F7's failure had. So F7's owed re-watch is folded in here
> (boxes 1.2 and 1.3); ticking them here ticks F7's 1.1 and 1.2.
>
> A ticked box means **a person at the keyboard watched it happen in the running app**: no test,
> eval or recon script earns a tick here. An open box means *not seen by a person*, not *failing*.
>
> **Before starting:** pull, clear `ELECTRON_RUN_AS_NODE`, restart `npm run dev`. *How it hears
> you* is **OpenAI Realtime** (Voice Agent → Voice and privacy). `.env` has **no**
> `LLM_TRANSCRIBE_MODEL` line (or a blank one). The console is where `npm run dev` runs; the lines
> to read start `[main] voice:`, `[voice]` and `[llm] transcribe`.

## 1. The new model hears you

- [ ] **1.1** At startup the console shows
      `[main] voice: OpenAI Realtime (gpt-realtime-2.1-mini, hears with gpt-transcribe); whisper if it is unreachable`.
- [ ] **1.2** Hold the hotkey, say **"what is this?"** and press Enter. **Expect:** it runs as
      usual, and the console shows `[voice] heard by gpt-transcribe: 13 chars, latin` (the count may
      differ by a character or two) and `[llm] transcribe gpt-transcribe: audio N s, est $0.000…`.
      Neither line has any of your words in it. *(F7's 1.1.)*
- [ ] **1.3** Say a few more short ones over the session, as you normally would. **Expect:** each
      has one `[voice] heard by gpt-transcribe: …, latin` line and the notch shows your words as
      said. **If any reads `other`**, that is F7 caught: the next line must be
      `[voice] not English: whisper hears it again`, the notch must say "OpenAI Realtime heard that
      in another language, so I listened again on this computer.", and the instruction must run in
      English. Note the time and what you said. *(F7's 1.2.)*
- [ ] **1.4** A long one, about 15 seconds: for example **"Summarize what's on my clipboard in three
      short bullet points, keep the names exactly as they are, and then tell me what time it is
      in one sentence."** **Expect:** the notch shows it word for word (numbers may come back as
      digits), and it runs as usual.
- [ ] **1.5** Say one quietly, or from further from the microphone than usual. **Expect:** your
      words, right.
- [ ] **1.6** Over the session: answers start about as soon as they did before M40 (the eval
      measured about 2.4 s from Enter to the first word spoken, both before and after). Say so if
      anything feels slower.

## 2. Nothing is sent before Enter

- [ ] **2.1** Hold the hotkey, say something, then press **Escape**. **Expect:** the notch closes,
      and **no** `[voice] heard by` or `[llm] transcribe` line appears.
- [ ] **2.2** Hold the hotkey, say something, then **start typing** instead. **Expect:** the typed
      text is the instruction, and no `[llm] transcribe` line appears for the recording.
- [ ] **2.3** **Ctrl+M** dictation into Notepad. **Expect:** typed as before, by whisper on this
      computer: **no** `[llm] transcribe` line.

## 3. The setting

- [ ] **3.1** Add `LLM_TRANSCRIBE_MODEL=gpt-4o-mini-transcribe` to `.env` and restart. **Expect:**
      the startup line says `hears with gpt-4o-mini-transcribe`; a spoken instruction runs; its
      lines are `[voice] heard by gpt-4o-mini-transcribe: …` and
      `[llm] transcribe gpt-4o-mini-transcribe: prompt … output …, est $…` (tokens, the old form).
      This is the rollback, usable until 2027-02-26.
- [ ] **3.2** Change it to `LLM_TRANSCRIBE_MODEL=whisper-1` and restart. **Expect:** the app does
      not start; a dialog "Voice Agent can't start" says `LLM_TRANSCRIBE_MODEL=whisper-1 is not a
      transcription model this app knows` and lists the four it takes.
- [ ] **3.3** Remove the line and restart. **Expect:** 1.1's startup line again, with
      `gpt-transcribe`.

## Covered by tests only

- The language field each model is sent, checked against what the real server answered
  (`tests/realtime.test.ts`, "the transcription settings each model is sent (M40)"), and a refused
  `session.update` falling back to whisper with "Nothing was sent to it".
- Duration usage and its price (`tests/llmUsage.test.ts`, "a transcription billed by duration").
- The guard against a model name found through the prototype ("toString").

## Findings

(none yet)
