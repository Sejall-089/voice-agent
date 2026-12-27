# Handover for the next session

Written 2026-12-27, after 1.0.0-beta.7 was published. It holds the prompt to start with, Sejal's decisions from the last session, and the
traps. She gives the task herself, in her prompt. What is open is in `docs/STATUS.md`, not here.

## The prompt to start with

```text
This is the voice-agent repo. 1.0.0-beta.7 is published and nothing is half-built. I give you the task myself; if it isn't in this message, read and wait for it.

Read first, in this order:
1. CLAUDE.md (working rules, scope, non-negotiables, testing lessons).
2. docs/STATUS.md (where the project is).
3. docs/next-handover.md (what I already decided, the traps).
4. Only the parts of spec.md §2, ARCHITECTURE.md and docs/capabilities-roadmap.md that the task touches.

Rules that hold:
- Full process for anything that can send, delete, click, pay or run on its own (Plan Mode, recon, a mutation pass, a live checklist, my ticks). Build nothing until I approve the plan. Light process for wording,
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
