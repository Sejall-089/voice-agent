# M47 handover: routines, and launch at login

Written 2026-12-25, for the session that plans M47. It holds the prompt to start with, what the code has today, and the questions the plan
must answer. Status is in `docs/STATUS.md`, not here.

**M47 comes before M46, on Sejal's say (2026-12-25).** Routines are useful every day. M46 helps only in apps where the normal way of finding
buttons fails, and nobody has counted how many of hers do. Nothing planned for M47 needs M46.

## The prompt to start the M47 session with

```text
Plan M47, routines and launch at login, for this repo (voice-agent). Start in Plan Mode; build nothing until I approve the plan.

Read first, in this order:
1. CLAUDE.md (working rules, scope, non-negotiables, testing lessons).
2. docs/STATUS.md, then docs/M47-handover.md (what exists, what blocks M47, the questions the plan must answer).
3. docs/capabilities-roadmap.md: "The rules", and "v1 M46 (now M47): routines, and launch at login".
4. spec.md §2 (scheduling is still in its "Still out" lists), and the M23 section on jobs: Tool.background, States, the confirm gate
   when nobody is there.
5. ARCHITECTURE.md's part on jobs, src/core/jobs/ and src/main/jobs/JobRunner.ts.

Then propose the plan: the spec.md §2 change, what a routine may do in the first version, recon first, the build order in parts,
the risk rules for something that runs on its own, and the live checklist's outline. Ask me the questions only I can decide, in
plain words, with your recommendation.

Rules that hold: full process for anything that acts or runs on its own (Plan Mode, recon, a mutation pass, a live checklist, my ticks).
No real-model evals or paid recons unless I say so, with the cost stated first. No subagents unless asked. Never kill my running app.
Clear ELECTRON_RUN_AS_NODE before Electron or vite-node. Run tests with `npm test` or `node scripts/vitest.mjs run <file>`. Don't read
my files; never record control names, page text, file names, tabs, bookmarks or searches from my screen or photos. Commit and push
finished work, with no Co-Authored-By line.
```

## What M47 is, as agreed in the roadmap

- **Create by asking.** "Every weekday at 9, …": the app reads the schedule back and saves only on her yes.
- **A Routines page** in the Voice Agent window: list, pause, edit, delete, run now.
- **Risky steps wait** in the notch, with the chime, for her yes.
- **A run missed while the PC was off** runs once at the next start, and says it is late.
- **Launch at login** is a switch.
- **Still out:** resuming a half-done job after a restart. A routine starts again from the beginning.

## What the code has today (read 2026-12-25)

**Can be built on**

- **Jobs** (`core/jobs/JobManager.ts`): at most 3 run at once, the rest queue. A detached job waits at a confirm, or before a step that
  needs her there, and shows in the jobs notch.
- **`Tool.background`**: every tool already says whether it may run with nobody there. `ok` today: `readSchedule`, `createEvent`,
  `moveEvent`, `summarize`, `recall`, `remember`, `sendMessage`, `webSearch`, `tellTime`, `giveLink`, `jobStatus`, Linear and GitHub.
- **The app keeps running with every window closed.** It ends from Quit on the Status page.
- **The monthly spending limit** (`core/spend.ts`, `main/overLimit.ts`), and one SQLite file with a `settings` table.

**Gets in the way**

1. **The roadmap's own example can't run.** "Summarize my unread email" needs a list of unread mail. `readEmail` reads only the one email
   open in Gmail, and is `foreground-only`. There is no tool that lists unread mail. "Tell me today's meetings" can run (`readSchedule`).
2. **Starting a job takes the bar.** `submit` (`JobManager.ts`) sends the job she is in front of to the background and gives the new one the bar.
   An attached job also opens its confirm at once, over whatever she is doing. A routine must start detached, and leave hers alone.
3. **A job captures context when it is submitted** (`captureContext`, `core/planner.ts`): the clipboard, and with the setting on, a
   screenshot. The planner adds the name of the app in front. A routine at 9:00 must send none of these: nobody asked about them,
   and a clipboard may hold a password.
4. **A waiting job expires after 30 minutes** (`EXPIRY_MS`). A 9:00 routine is lost if she sits down at 10:00.
5. **A plan has at most 3 steps** (`MAX_STEPS`, `core/chain.ts`). M44's task loop isn't an answer here: it acts on the window in front.
6. **Nothing schedules anything.** There is no timer for a wall-clock time, no wake-from-sleep handling and no login item in `src`.

## Questions the plan must answer

Hers to decide:

1. **What may a routine do in the first version?** Recommended: only tools tagged `ok`, checked by code when the routine is saved, so it is
   refused then and not at 9:00. Email is then its own question: leave it out, or add a way to read unread mail (a new surface: ask, and
   recon first).
2. **How does a result reach her?** Spoken aloud at 9:00 in a meeting is bad. Recommended: the chime and the notch, with speech off by default.
3. **How long does a risky step wait for her?** Recommended: until she answers or the next run is due, and never sent late without saying so.
4. **Several missed runs:** once, not once each. After how long is a late run no longer worth doing?
5. **Is launch at login on or off by default?** Recommended: off, offered when she saves her first routine.

For the plan itself:

6. **Is the saved thing words or a plan?** Words are planned again each time, so the same routine can do something else tomorrow. A saved plan
   does what she approved, but can't adapt. Whichever it is, the check in 1 and every confirm run again at each run.
7. **Her yes to a routine is a yes to the schedule, not to its sends.** A `dangerous` step still asks every time. She wants to be asked only
   about what is really risky (ordering, paying, deleting, sending), so nothing `safe` in a routine should ask.
8. **Time.** The model proposes the schedule; code parses, validates and reads it back in fixed words. Decide what happens when the clock
   changes, the time zone changes, the PC sleeps through the time, and a run is still going when the next is due. Keep the clock
   behind a seam, so tests set the time. Node and Electron format dates differently (CLAUDE.md, M14).
9. **Never twice.** Record that a run started before it starts. A crash or a restart at 9:00 must not post the same message again.
10. **What a routine reads is data.** An event title or a web result must not be able to create, change or run a routine. Only her own
    instruction may. Test it as an attack.
11. **Cost.** Each run is at least one paid call, and nobody sees it happen. State the cost per run, count it under the monthly limit, and say
    in the notch when a routine was skipped because of the limit.
12. **Quit, restart, update, Clear history, Delete all my data:** say what each does to routines, and test it.
13. **Docs that become untrue:** spec.md §2, CLAUDE.md's scope summary, PRIVACY.md (then `node scripts/installer-privacy.mjs`), SECURITY.md,
    README.md, ARCHITECTURE.md.

## Traps already found

- **The installed app and the app from source share one data folder and one lock** (`singleInstance.ts`, `launchOptions.ts`). With launch at login on,
  the installed app is already running when she types `npm run dev`, so the second one quits at once. Decide what she does while testing.
- **What a program started from the Claude app writes to AppData, and to most of HKCU, can be a private copy** (CLAUDE.md, M42f). Check the login
  item from an ordinary terminal, or it can look set when Windows doesn't have it.
- **From source, the program is `electron.exe`,** not the app. Launch at login can only be watched with an installed build.
- **"Nobody is there" is a new way to reach old code** (CLAUDE.md, M25). Re-read every rule downstream of a detached job for what it
  assumed: expiry, how long a finished job stays in the notch, speech, the chime.
- **Never test with real sends.** Scripts use fakes. Real Slack, Linear or GitHub writes are only made by her, from the checklist.

## How the live work with Sejal runs

- One checklist, one sitting, finished before she starts. She reports the boxes together; everything is fixed together, then one re-watch.
- **Script whatever a script can stage,** and leave her only what needs a person. In M47 a script can move the clock; she shouldn't wait for 9:00.
- **Don't send her back to the same box again and again.** In the dialogs work she was sent back until she stopped it. After a second failure, reproduce it on
  windows a script opens, and make the log able to say why it failed, before asking once more.
- Write each step so that it can't start in the wrong state, and name the log line that proves the path ran.
- Keep it short and plain. End with the one question that is hers, if there is one.
- The log is `%APPDATA%/voice-agent/logs/voice-agent.log`, in UTC. She is on UTC+5:30.
