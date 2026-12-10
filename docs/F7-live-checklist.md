# F7 — live verification checklist (by hand)

> **Written 2026-12-07; not run yet.** F7: in M38's live pass a spoken "what is this?" came back
> as "これは何ですか?" and was answered in Japanese (spec.md §9, F7). The recon
> (`scripts/transcribe-language-recon.ts`) did not reproduce it with Piper's voice (180 of 180 in
> English), so the fix is a guard that holds whatever the model does: a Realtime line with any
> non-Latin letter is heard again by whisper on this computer.
>
> A ticked box means **a person at the keyboard watched it happen in the running app**: no test,
> eval or recon script earns a tick here. An open box means *not seen by a person*, not *failing*.
>
> **Folded into M40's live pass (2026-12-10):** boxes 1.2 and 1.3 of `docs/M40-live-checklist.md`
> are this checklist's 1.1 and 1.2 on the new transcription model; a tick there ticks them here.
>
> Before starting: restart `npm run dev` after pulling. *How it hears you* is **OpenAI Realtime**
> (Settings → Privacy). The console is where `npm run dev` runs.

## 1. Every spoken line names its path

- [ ] **1.1** Hold the hotkey, say **"what is this?"** and press Enter. **Expect:** it runs as
      usual, and the console shows `[voice] heard by gpt-transcribe: 13 chars, latin` (the model is
      `gpt-transcribe` since M40, or whatever `LLM_TRANSCRIBE_MODEL` names; the
      count may differ by a character or two). No words of what you said are in that line.
- [ ] **1.2** Say a few more short ones over the session, as you normally would. **Expect:** each
      has one `[voice] heard by …` line. **If any reads `other`**, that is F7 caught: the next
      line must be `[voice] not English: whisper hears it again`, the bar must say "OpenAI Realtime
      heard that in another language, so I listened again on this computer.", and the instruction
      must run in English. Note the time and what you said.

## 2. What cannot be made to happen on purpose

The model's wrong-language reply could not be produced on demand (the recon, 180 tries). Box 1.2
is the only live way to see the guard fire; until it does, the guard is proven by tests only
(`tests/realtime.test.ts`, "a line heard in another script is heard again by whisper (F7)").

## Findings

(none yet)
