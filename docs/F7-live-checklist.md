# F7 — live verification checklist (by hand)

> **1 of 2 ticked (2026-12-14, by M41's 4.1). Written 2026-12-07.** F7: in M38's live pass a spoken "what is this?" came back
> as "これは何ですか?" and was answered in Japanese (spec.md §9, F7). The recon
> (`scripts/transcribe-language-recon.ts`) did not reproduce it with Piper's voice (180 of 180 in
> English), so the fix is a guard that holds whatever the model does: a Realtime line with any
> non-Latin letter is heard again by whisper on this computer.
>
> A ticked box means **a person at the keyboard watched it happen in the running app**: no test,
> eval or recon script earns a tick here. An open box means *not seen by a person*, not *failing*.
>
> **No run of its own (updated 2026-12-13):** 4.1 of `docs/M41-live-checklist.md` is this
> checklist's 1.1, and 1.3 of `docs/M40-live-checklist.md` is its 1.2. A tick there ticks it here.
>
> Before starting: restart `npm run dev` after pulling. *How it hears you* is **OpenAI Realtime**
> (Settings → Privacy). The console is where `npm run dev` runs.

## 1. Every spoken line names its path

- [x] **1.1** Hold the hotkey, say **"what is this?"** and let go. **Expect:** it runs as
      usual, and the console shows `[voice] heard by gpt-transcribe (…): 13 chars, latin` (the model is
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

- **The guard has fired for real, three times** (read in the app's log on 2026-12-14): 2026-12-09 at 19:41 UTC, and
  2026-12-10 at 10:30 and 10:33, all on the old `gpt-4o-mini-transcribe`. Each time: `heard by
  gpt-4o-mini-transcribe: … other`, `[voice] not English: whisper hears it again`, `heard by whisper: …
  latin`, and planning went on. So F7 does happen with a real voice, and the guard catches it. Since
  `gpt-transcribe` became the default, no line in the log reads `other`. What the bar said was not
  noted, so 1.2 stays open.
