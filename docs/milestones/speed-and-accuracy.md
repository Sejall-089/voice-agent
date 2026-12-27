# Fixes and speed after the 50-task test: the record

Approved by Sejal 2026-12-27 (`docs/speed-and-accuracy-plan.md`; spec.md §2, "fixes and speed"). Built the same day. **Published in 1.0.0-beta.7** the same day, on her say. **Open:** box 3.4 of `docs/speed-and-accuracy-live-checklist.md`.
How it works: ARCHITECTURE.md §4s and §4i.

## The result

The same 50 spoken tasks, three times each, on the real models with a pretend PC. Before: beta.6 (`42599be`). After: `a6be04c`. $0.36, on her say.

| | Before | After |
|---|---|---|
| Right | 126 of 150 (84%) | **145 of 150 (97%)** |
| First sound after she stops talking, median | 3.0 s | **2.4 s** |
| First sound within 3 s | 78 of 150 | 109 of 150 |
| The time, volume, music (5 tasks) | 2.9 s | **0.9 s** |
| Web search and a summary (3 tasks): first sound | 5.7 s | **2.2 s** (says what it is doing) |
| The same three: the answer itself | 5.7 s | 5.3 s |
| Every other task (42) | 2.9 s | 2.5 s |
| Connection ready after the press, median | 1.7 s | **0.3 s** (the kept one was used 145 times in 150) |

Twelve tasks got better and three got worse (below). The kit has no web page, file or inbox in it, so those three readers were not measured.

**The five misses:**
- "Summarize what I copied and post it to the social channel", 2 of 3: planned as the summary alone. Fixed after the run in code (the request is asked for once more) and replayed over all 246 saved
  answers of both runs: it fires on 3, all of them misses, and on nothing that was right. Not tried again on the real model: box 1.3.
- "Show me how to change the font in Notepad", 2 of 3 (1 of 3 before): went round in circles, or gave up after three right boxes. Known, left alone.
- "Remember that my manager is Priya", 1 of 3: the model wrote it over her team's channel. The question said so ("Change what I remember for "team" from #design-team to Priya?"). Seen once in 6 tries; left alone,
  since a rule that the fact's name must be in her words would refuse "I like formal messages".

## What was built

- **A. The right words in a message.** A dictated message is taken from her words. A plan that reads something and sends "it" must carry what was read. "Send the reply", alone, only sends.
- **B. Slack names, and asking once more.** "the social channel on Slack" is #social; "team" is her team when she said "my team". A send or a translation answered in words is asked for once more, and so is a send left out.
- **C.** GitHub's `description` is taken as `body`. "Change my team channel to general" is `remember`, picked by code.
- **D. Sooner.** Six slow tools say a few fixed words. Four of them start their answer while it is being written.
- **E. No waiting.** A closed list of plain requests needs no planning call. One connection is kept ready for up to 5 minutes after use.

## Checks

- **Tests:** 8,557 passed, 248 skipped, 312 files. Typecheck and build clean.
- **An unused connection** (`scripts/spare-connection-recon.ts`, free): two stayed open for 5 minutes, one pinged each minute and one left alone, and both still answered, in 286 to 311 ms. No event with tokens in it.
- **A press on the kept one** (`scripts/spare-press-recon.ts`, free): usable in 244 to 306 ms, against 1,392 to 2,470 ms for its own; one that had died was replaced.
- **What is said early is the start of what would have been said:** 1,500 made-up answers in the suite (6,000 once), each cut at every few letters.
- **The release:** GitHub built it on a clean PC, ran the suite, installed it and passed the install test (the same two warnings as beta.6: no voice files there). The public file's SHA-256 is the one in the notes.
- **The built app** (`scripts/routine-check.mjs`): all four parts passed. **The kit's free checks:** 0 of 100 wrong; Escape while it plans a send, 50 of 50 stopped and nothing sent; the voice is
  silent within 5.2 ms of a stop, 40 of 40.
- **Mutations:** 63 rules broken. 55 caught at once. Seven had no test: they got one and were caught (at most two asks; only a summary becomes a translation; only a declared tool is spoken early; an email's links; a kept
  connection is one press's alone; none opened after a press that never connected; a send is asked for only when she says to send it on). One could never apply (a request for later never begins with the listed words) and was taken out.

**Existing tests that changed, and why.** Nine used "what's the time?" or "summarize this page" to reach the model, which no longer sees them; they now say a little more. One expected silence during a web search.
Five expected no line while a routine is set up.

## Not proven yet

- A question after a real sleep: box 3.4. (A long answer starting early, and the kept connection in the app itself, were seen on 2026-12-27: 1.5 s early, and used on all four presses after the first.)
- The first word when she talks at once: box 3.3. The microphone takes about 0.4 s to start, 1.2 s at worst, as it did before this work. Sejal's decision, 2026-12-27: leave it as it is.
- Rewriting and translating still say nothing for about 4 s. They were not on the approved list of six.
- The faster lane at twice the price, and less thinking: not measured, off (her answers, 2026-12-27).
