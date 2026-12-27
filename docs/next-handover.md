# Handover for the next session

Written 2026-12-27, after 1.0.0-beta.7 was published. It holds the prompt to start with, what Sejal has to choose between, her decisions from
the last session, and the traps. What is open is in `docs/STATUS.md`, not here. Delete this file when the next milestone has its own plan.

## The prompt to start with

```text
This is the voice-agent repo. 1.0.0-beta.7 is published and nothing is half-built. I want to plan what comes next.

Read first, in this order:
1. CLAUDE.md (working rules, scope, non-negotiables, testing lessons).
2. docs/STATUS.md (what is open, next and queued).
3. docs/next-handover.md (what I have to choose between, what I already decided, the traps).
4. Only the parts of spec.md §2, ARCHITECTURE.md and docs/capabilities-roadmap.md that the choice touches.

What I want next: <write it here, or leave this line and help me choose>

If I haven't said what I want, compare the choices in the handover in plain words: what I would notice, how big it is, what could go wrong,
and which one you recommend. Then ask me. When it is chosen, go into Plan Mode and write the plan: the spec.md §2 change, recon first, the build order in parts, the checks,
and the live checklist's outline. Ask me the questions only I can decide, with your recommendation. Build nothing until I approve the plan.

Rules that hold:
- Full process for anything that can send, delete, click, pay or run on its own (Plan Mode, recon, a mutation pass, a live checklist, my ticks). Light process for wording,
  visuals and docs.
- No real-model evals or paid recons unless I say so, with the cost stated first. The last approval is used up.
- Never test with real sends. Scripts use stand-ins; real Slack, Linear or GitHub writes are only made by me.
- Ask me to check only what a script or a paid run can't show, in one sitting. After I report, read the log too, including for what I say worked.
- No subagents unless I ask. Never kill my running app, and send no keys to my desktop.
- Clear ELECTRON_RUN_AS_NODE before Electron or vite-node. Run tests with `npm test` or `node scripts/vitest.mjs run <file>`.
- Don't read my files. Never record control names, page text, file names, tabs, email, bookmarks or searches from my screen, log or photos.
- Commit and push finished work, with no Co-Authored-By line. Publishing a version needs my yes each time.
- Short, plain answers. One question at the end, only when the next step is mine.
```

## What to choose between

**1. Memory (first in STATUS).** ARCHITECTURE.md and spec.md call it what sets the app apart. Today it is small:

- It saves a fact only when she says "remember…", or teaches a name when asked. A changed fact becomes a new version and the old one is kept.
- Code uses saved facts to fill in names ("my team" is a channel), the tone and name in an email reply, a sender's name for the inbox, and the hearing hints if she turned them on. The model isn't given
  them when it plans or answers, so they change nothing else. After 30 days `recall` shows a fact as stale; nothing else changes with age.
- There is no "forget", by voice or in the window: only **Delete all my data**. Old junk facts are still there (`docs/milestones/M34.md`, open finding 1).
- The roadmap already has this as **M49**: "forget X", a "What I've learned" page, and learning her style. So the choice is to bring some of M49 forward, or to stop saying it sets the app apart.
- Suggested first step, free: count from the action log how often a saved fact was used. Counts only, no words. If it is rare, the honest answer may be the wording, plus "forget" and a page.

**2. M46, points from a screenshot.** Only for apps where Windows gives no list of controls. Suggested first step, free: count how many of her everyday apps are like that. With one or two, it may
not be worth building. The open suggestions are in `docs/capabilities-roadmap.md`, M46.

**3. More of what the 50-task test began.** Small pieces, each on its own:

- Rewriting and translating still say nothing for about 4 s. A few words while they work, as the other slow tools have, needs her yes (she approved six tools by name).
- The slow end in real use: one reply in ten took over 8 s before this work. Nobody has read the log since, to see whether that changed.
- "Show me how to change the font in Notepad" worked 1 time in 3, and 2 in 3 the run before. It goes round in circles.
- OpenAI's faster lane at about twice the price, and less thinking time. Both need a paid comparison. Off until then.
- A second set of tasks: the 50 don't cover routines, the inbox, websites, or reading a page or a file.

**4. Showing it to people.** All small, none started:

- The GitHub page has no description. Suggested: "Voice assistant for Windows: hold a key, say what you want, and it answers, points, or does the task. Open source, uses your own OpenAI key."
- `docs/demo-script.md` is from M35 and shows nothing from M43 on. It needs a scene where the app does a task. She records it.
- The checklists from before M40 still have about 200 open boxes. They could be closed in one go, as "not seen by a person".

## What she decided, so nobody asks again

- **Outside testers:** dropped for now (2026-12-25). Don't put them first, or make other work wait for them.
- **"Listening…" before the microphone is on:** leave it (2026-12-27). Talking the moment the key goes down can lose the first word: the microphone takes about 0.4 s, 1.2 s at worst.
- **Pointing stays an icon.** No words are spoken for it.
- **A connection is kept ready for 5 minutes** after use, and no longer.
- **Routines:** look-ups run alone, a send always waits for her yes. At 100 people Google refuses new sign-ins to the app's project. Nothing tells her when it is close, so she has to look now and then (DEVELOPER.md,
  "The app's own Google project"). Nothing is ever paid by the app.
- **Checks:** shown a list of 14 boxes, she asked "are these checks really required?". Four were. Give her those four the first time.

## Traps

- **Two copies share one lock.** The installed app starts with Windows, so `npm run dev` closes at once while it is open. It now says so, and the terminal gives the prompt back. The first live try of this work ran on the old
  version for that reason. Before believing a live report, read the version line in the log and a line only the new code writes.
- **Keys are kept apart.** From source the app reads `.env`; the installed app reads only its own Settings. Slack is in her `.env` and not in the installed app, so there it shows the setup steps.
- **The installed app speaks only after "Download voice files".**
- **What a program started from the Claude app writes to AppData can be a private copy** (CLAUDE.md, M42f). The log is `%APPDATA%/voice-agent/logs/voice-agent.log`, in UTC. She is on UTC+5:30.
- **The test kit is not in this repo.** It is the folder `voice-agent-bench` beside it, with its own README. It has both paid runs' answers in it, so don't delete it. A run costs about $0.40 and takes 17 minutes.
- **A release:** the steps are at the end of `docs/DEVELOPER.md`. A tag builds, installs and tests it on GitHub, and leaves a draft. Check the draft's SHA-256 and its install test before publishing.
