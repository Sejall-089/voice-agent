# Fixes and speed after the 50-task test

## Context

On 2026-12-27 the app got 126 of 150 tries right, and the first sound came 3.0 s after Sejal stopped talking (median). She asked for the four
problems it found to be fixed, and for better speed, accuracy and latency. I traced every one of the 24 misses, and read the timings of 425
of her own requests since 14 December.

- **Accuracy:** 21 of the 24 misses have a cause that can be fixed in code. In 5 tries the app offered the wrong text for a message. It was always shown first.
- **Speed:** short commands are fine (about 2.8 s). The slow ones answer after 6 to 10 s of silence: web search 9.6 s, readPage 7.2 s,
  readFile 5.7 s, summarize 6.2 s, email about 20 s. The app waits for the whole answer before saying any of it, and writing the answer is
  most of that wait for pages and files.

**Her decisions (2026-12-27):**

| Question | Her answer |
|---|---|
| Say a few words while it works | Yes. Pointing stays an icon |
| Keep one connection ready for 5 minutes after use | Yes |
| Paid tests | Only the final run, about $0.50 |
| Faster lane at twice the price | Measure, then ask her |

The last two pull against each other: the faster lane can only be measured by paying. The spending limit wins, so it is **not measured now and stays off**.
The same goes for turning down how long the models think.

**So fixes go in code, not in prompts.** With one paid run at the end, a prompt change that breaks something else would be found too late. Only two tool descriptions change (part B).

**Full process** for A to E (they touch sends and connections): spec.md §2 first, mutations, one live checklist, her ticks. Each part is tested, committed and pushed before the next.

## Accuracy

### A. The right words in a message (`core/tools/sendMessage.ts`, `core/chain.ts`)
- **"Tell my team the build is fixed"** (3 of 3 wrong: it offered the clipboard). When the model sends back her whole sentence as the message, code takes the message out of it: "tell / let / inform / notify" + who + the rest.
  If it can't, it sends nothing and asks what to say. The clipboard is used only when she didn't dictate anything ("send these notes to #bugs"), as today.
- **"Check my calendar and send it to my team"** once made up a message without the calendar in it. A plan that reads something and then sends "it" must contain what was read. If not, the model is asked once more, then it is refused.
- **"Send the reply"** once rewrote the reply first. When those are her only words, only the send runs.

### B. Slack names, and words instead of an action (`sendMessage.ts`, `core/planner.ts`, new `core/askedAct.ts`)
- "social channel **on Slack**" finds #social. "team" finds the channel she saved for her team when she said "my team" and the model dropped the "my". Exact matches only, never a near one.
- The description of `sendMessage` says "Slack", which it never did; the model told her 3 times it has no Slack. The description of `rewrite` says it translates.
- **Asked again once:** when she asked for a send or a translation and the model only answers in words, it is asked one more time, the way routines already do it (`FOR_LATER`). Never more than two asks per request, all rules together.
- "Translate what I copied into French" planned as a summary runs `rewrite` in French instead.

### C. GitHub issues, and changing a saved fact (`core/mcp/adapter.ts`, `connectors/github.ts`, `core/tools/remember.ts`)
- GitHub's `description` is taken as `body` when there is no `body` (5 misses). It is a fixed pair in the connector's own definition. Every other unknown name is still refused.
- **"Change my team channel to general"** (3 of 3 wrong) becomes `remember`, only when the app already has that fact. "Team channel" and "team" count as the same one. It still asks before changing it.

**Left alone:** three single misses (a chart on screen, going round in circles showing Notepad's font, opening Calculator's menu before refusing). Each happened once, and any rule for them would break requests that work.

## Speed

### D. Hearing something sooner (`core/planner.ts`, `core/types.ts`, `core/llm/openai.ts`, the reader tools)
- **A few words at once** for webSearch, readPage, readFile, readInbox, summarize and createRoutine: "Searching the web." Declared on each tool in fixed words, spoken through the same path as the narrations. Not in a chain or a routine's run.
  About 3 s to the first sound instead of 6 to 10.
- **The answer starts while it is still being written** for readPage, readFile, readInbox and summarize. The text arrives in pieces, and the first whole sentence is spoken as soon as it is there. My estimate from the logs is 1 to 3 s sooner, more for email.
  The screen and the log still get the finished answer. What is said early must be the start of what `toSpokenResult` would say; if not, nothing is said early. Escape stops both.
  Web search is left out, because an answer without sources is worded differently and that is known only at the end.

### E. Skipping the wait (new `core/plainRequest.ts`; `core/llm/realtime/press.ts`, `main/realtime/`)
- **Plain requests need no planning call:** the time, the date, volume up / down / mute, play, pause, next or previous song, and "summarize / read / explain this page / file". About 1 in 7 of her requests, and about 1.4 s faster each.
  Only when the whole sentence matches a closed list; one word more and the model plans it as today. Code picks the tool, and every check after that is the same. None of them sends or changes anything. The readers reuse `core/pageRequest.ts`.
- **One connection kept ready** for 5 minutes after she uses it. About 0.4 s on short commands, and fewer "couldn't connect" errors.
  - No sound, words or picture go on it before a press. Each press uses a new one, so nothing carries over.
  - At the press it is checked with a ping. No quick answer means a new connection, while what she says is kept, as now.
  - Dropped at once when the PC sleeps, a key or voice setting changes, Realtime is turned off, or the app quits.
  - **First, a free check against OpenAI:** does an idle connection really stay open for 5 minutes and cost nothing? If not, I keep to what holds and tell her.
  - PRIVACY.md and spec.md §2 say it, with `node scripts/installer-privacy.mjs` in the same commit.

## What to expect
If every fix works, up to 147 of 150. I expect about 140, because the models vary from run to run. First sound: about 3 s for slow requests, about 1.5 s for plain ones, about 2.4 s for other short commands.

## Checks
1. `npm run typecheck`, `npm test`, `npm run build` at each part. The 24 misses go in as tests, using what the models really sent (saved in the kit's results). Beside them go the near ones that must not change: "send these notes to #bugs",
   "change the tone to formal", "what time is it in London", "summarize this page and send it to the team".
2. **Mutations** for every new rule: `node scripts/mutate.mjs <list>`.
3. **Scripts, free:** the kept connection (idle, dead, slept, changed key); speech in pieces, with Escape in the middle and a failure in the middle; the kit's `check`, `interrupt` and `stop` on the new code.
4. **The paid run, once, last:** `setup.ps1 -Commit <sha>`, then the same 50 tasks three times, with a hard stop at $0.50. Compared task by task with 126 of 150 and 3.0 s. If a task that used to pass fails, I find the cause and tell her; no second paid run without her yes.
5. **Live checklist, one sitting, about 10 boxes** (`docs/speed-and-accuracy-live-checklist.md`): only what needs her voice, her screen or a real Slack message. The timings I read from the log.

## Close-out
Record in `docs/milestones/speed-and-accuracy.md`, `docs/STATUS.md`, spec.md, ARCHITECTURE.md, README, and the report's comparison table. Publishing a new version is not part of this plan.

## Not in this plan
The faster lane and less thinking time (both need paid tests); a smaller screenshot; planning straight from the sound; new abilities. Memory decisions and M46 stay next in line.
