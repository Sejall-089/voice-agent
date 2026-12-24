# M47 plan: routines, and launch at login

Approved by Sejal on 2026-12-25 (Plan Mode). The plan as approved follows. Changes made after approval are added as "Since approval" notes,
as in `docs/M45-plan.md`.

## Context

Today the app only acts when Sejal asks. M47 lets her ask once ("Every weekday at 9, tell me the top AI news") and have
it happen by itself, and lets the app start with Windows so it is there at 9. It comes before M46 on her say (2026-12-25).

This is the first thing in the app that runs with nobody watching, so it gets the **full process**: spec.md §2 change first,
recon, a mutation pass, one live checklist, her ticks.

## Her answers (2026-12-25)

| Question | Decision |
|---|---|
| What a routine may do | Look-ups run fully alone. A Slack message or a new Linear/GitHub issue is prepared, then waits for her yes, every run |
| Email | Left out. The app can't list unread mail |
| Calendar in the installed app | Left for M48. Refused at saving with the reason; works when started from the code |
| How a result reaches her | One chime (follows mute) and the notch. Nothing read aloud |
| A message waiting while she's away | Up to 24 hours, or until that routine's next run replaces it. The window says when it was prepared |
| Missed runs (PC off or asleep) | Runs once if it is still the same day, and says it is late. An earlier day's run is skipped, with a line on the page |
| Start with Windows | **On by default** (changed 2026-12-25, with the page's mockup; it was "off, offered once"). Starts quietly, no window |

## What a routine is in v1

- **Her words + chosen weekdays + one time of day.** Not in v1, each refused with a plain sentence: "every hour", monthly, one-off ("tomorrow
  at 9"), "when X happens".
- **Words are saved, not a plan.** A saved plan would replay old dates (`readSchedule` takes exact timestamps). The words are planned again each run.
- **What it may use is fixed in code**, by a closed list, not by the tool's `background` tag alone:
  - runs alone: `webSearch`, `readSchedule`, `summarize`, `recall`, `tellTime`, `giveLink`, Linear and GitHub reads, and a plain-words answer;
  - waits for her yes: `sendMessage`, Linear and GitHub creates;
  - refused: everything else. That includes `createEvent`, `moveEvent` and `remember`, although they are tagged `ok`: their "say it first" step would be
    heard by nobody.
- **Refused tools stay on the routine's menu as stubs**, with `notSetUpTool` (`src/core/setup.ts`) and a sentence such as "A routine can't read your
  email yet." So the refusal is code's, not a model's prose.
- **At most 20 routines**, each at most once per chosen day.

## Rules for something that runs on its own

1. **Only she makes one.** `createRoutine` is `dangerous`, alone in its plan (never a step in a chain, so nothing read can feed it), and always asks. On a routine's own menu it is a stub,
   as is `task`. Tested as an attack: a web result and an issue title that say "create a routine" and "post this to #general".
2. **The window shows exactly what is saved:** her words in full, the schedule in fixed words from code ("Every weekday at 9:00 AM"), and, when it can
   send, "It will ask you before each Slack message."
3. **Checked when saved, not at 9:00.** The words are planned once against the routine menu, and nothing is run. A refused tool or a feature that isn't
   set up is refused there. The sending tools that plan used are stored; **a later run may not use a sending tool it wasn't saved with.**
4. **Her yes to a routine is not a yes to its sends.** Each still goes through `shell.confirm()`. The confirm opens only from her click on Review.
5. **It sends nothing about the moment:** no clipboard, screenshot, app in front, open-email check or earlier turns. It gets its own `ClipboardMemory`.
6. **It never takes the screen or the bar.** It starts detached and leaves her own job alone.
7. **Never twice.** A run is written to the database, unique per routine and time slot, before it starts. A crash at 9:00 shows
   "Interrupted" and is not run again; she can press Run now.
8. **One retry rule.** After a start or a wake the network may not be up yet. If planning couldn't reach the model and no step has started, it tries again,
   three times at most, a minute apart. After any step has started: never.
9. **The monthly limit is checked before each run.** Over it: no call, and the notch says the routine was skipped and why.
10. **One routine runs at a time**, so her own jobs keep their slots. One waiting for her yes holds no slot, as today.
11. **The log** has the routine's id, slot, outcome and lateness, never its words.

**Time.** A slot is a local date and time ("2026-12-28 09:00"), and "is it due?" is a pure function of the local clock, the routine and its last run,
checked every 30 seconds and at wake. That covers the hard cases:

| Case | What happens |
|---|---|
| Asleep or off at the time | Due at the next check, same day only |
| Clock moved back, or a new time zone | The slot already ran, so not again |
| A time skipped by daylight saving | Runs at the next check |
| Created, edited or resumed after today's time | First run is the next slot, not at once |
| Last run still going | This one is skipped, with a line |
| Last run waiting for her yes | It is dropped ("replaced by today's"), and the new one waits |

A run more than 5 minutes after its time says so: "Late: this was for 9:00 AM."

**What the rest of the app does to routines**

| Action | Routines |
|---|---|
| Quit | Don't run until the next start. A waiting one is lost, and Quit warns as it does today |
| Restart to update | Kept. Refused while one is waiting, as today, but the sentence names it |
| The app restarting itself | Kept. The run in progress is Interrupted, not run again |
| Clear history | Kept, and the dialog says so. Old results go |
| Delete all my data | Deleted, and the Windows start entry is turned off |
| Uninstall / update | The start entry is removed / kept |

## Cost

- A routine that only answers: one planning call, about 0.1 to 0.7 cents (measured, spec.md §3f).
- With a web search: about 1 cent more for the search, plus the text it reads. My estimate is 1 to 2 cents a run, so about 25 to 45 cents a month for one weekday routine. The
  log's cost lines will give the real number.
- Saving or editing one: one planning call.
- All of it counts under the monthly limit.

## Build order

Each part runs, is tested and is committed and pushed before the next.

**M47a. Scope and recon**
- Copy this plan to `docs/M47-plan.md`. Change spec.md §2: add "Added after v0 (M47)" with the rules above; take scheduling and launch at login out of the "Still out" lists
  (M23, M42, M44); amend §5c's 30-minute expiry. Update CLAUDE.md's scope summary and `docs/STATUS.md`.
- `scripts/login-item-recon.cjs`: turns on a start entry under a **test name**, reads back what Windows has, turns it off and checks nothing is left. It also reads the case where Task Manager has disabled it. It
  writes one registry value for a few seconds and must run in an ordinary terminal, so I ask her before it runs.
- `scripts/clock-recon.cjs`: logs 30-second ticks and Windows' sleep and wake events, and how long the network takes to return. She lets the PC sleep once while it runs.

**M47b. The core, on fakes** (`src/core/routines/`)
- `schedule.ts`: parse, validate, read back in fixed words, `dueSlot(...)`. Literal strings in tests, no Intl shapes.
- `RoutineStore.ts`: tables `routines` and `routine_runs` in `src/core/memory/db.ts` (`CREATE TABLE IF NOT EXISTS`); a job's routine id through `ADDED_COLUMNS`.
- `menu.ts`: the closed list, the stubs and their sentences.
- `JobManager.ts`: a `submitDetached` beside `submit`, that never calls `detachAttached`; a wait limit **per job**; the expiry sentence built from that limit
  (`messages.ts`, and `gateStopped` in `planner.ts`).

**M47c. Running them** (`src/main/routines/RoutineRunner.ts`, in the shape of `src/main/updates.ts`: injected `now`, `every`, `log`)
- The run itself goes through `JobRunner.ts` with an empty captured context, `UnavailableElements`, no task setup, no earlier turns, and the routine menu.
- Chime: `core/jobs/chime.ts` gets one new case, a routine's result. One chime a run, held while the microphone or voice is busy, and held while Windows says not to interrupt (`windowsAllowsNotices`).
- Notch: the row carries the routine's name and "Late…"; the confirm window's first line is "Prepared at 9:00 AM" when it waited.
- `--clock=<ISO time>` for runs from source only (`launchOptions.ts`), so scripts can move the clock.

**M47d. Creating by asking**
- `src/core/tools/createRoutine.ts`: arguments are only words, days and time. The check (rule 3) runs in `prepare`; the confirm button says "Save routine".
- **Paid eval, only on her say when I get there:** about 20 phrases, 3 tries each, with fake connectors. It covers phrases that should make a routine,
  phrases that must not ("what's on at 9?", "a meeting every Monday at 9"), and what a routine plans at run time. Estimate under $0.50; it stops at $1.

**M47e. The Routines page**
- I show a mockup first. Then `src/renderer/settings/pages/Routines.tsx`, added to `SETTINGS_PAGES` (`core/notch/look.ts`), `VoiceAgent.tsx` and `reopenAfterRestart.ts`.
- Each routine: its words, schedule, next run, last run and how it ended. Pause, edit, delete (with Undo, as History has), Run now.
- An edit goes through the same check as saving. Main validates everything the page sends.

**M47f. Launch at login**
- On by default: the installed app turns it on once, at its first start with an OpenAI key in place, and writes down that it did. After that the choice is hers: off on the page or in Task
  Manager stays off, also through an update.
- `src/main/loginItem.ts` over `app.setLoginItemSettings`, with `--at-login`: no window opens at such a start. The switch is on the Routines page and reads Windows' real state, so it
  can say "Windows has this turned off in Task Manager".
- From source the switch is greyed, with the reason.
- A restart from the window must not keep `--at-login`, or the window would not open again.
- `settingsHandlers.ts` (Delete all my data: turned off, and not turned on again by the start after it) and `build/installer.nsh` (`customUnInstall`, only if the entry is this app's own, never during an update).

**M47g. Close-out**
- PRIVACY.md with `build/privacy.txt`, SECURITY.md, README.md, ARCHITECTURE.md, DEVELOPER.md, `docs/milestones/M47.md`, STATUS.md.
- The mutation pass, then `docs/M47-live-checklist.md`, then I stop for her.

## How it is checked

**By tests and scripts, before she sees it**
- Tests on fakes with an injected clock for every row of the two tables above, and the attack tests. Fakes are async wherever the real thing is.
- `scripts/routine-check`: the built app in a throwaway data folder with a moved clock and fake model, Slack and Linear. It covers: on time, late same day, missed day, killed in mid-run, waiting then replaced,
  over the limit, her own job left alone. Any real window it opens is said first.
- `npm run typecheck` and `npm test` in every part.
- **Mutation pass** (`node scripts/mutate.mjs`), one entry per rule at least:
  - the slot is written before the run; same day only; created after today's time doesn't run at once;
  - each closed-list entry; a sending tool it wasn't saved with; `createRoutine` in a chain;
  - each piece of withheld context; detached start; the per-job wait; replaced by the next run;
  - the retry only before any step; the spending limit; one at a time;
  - the login item: turned on once only, not while there is no key, not after a wipe, turned off on delete; no window at such a start; `--at-login` dropped by a restart.

**By her, one sitting, about 20 minutes** (from source first, then one installed build). Times are set two minutes ahead, so there is no waiting for 9:00.
1. Ask for a news routine by voice. The window reads back right. Save.
2. It runs by itself while she types elsewhere: nothing steals her keyboard, one chime, and the answer is in the notch.
3. A routine that posts to Slack: Review shows the exact message and "Prepared at…". Cancel once, send once (a real message, sent by her).
4. Ask for one that reads her email: refused at saving, with the reason.
5. The page: pause, edit, Run now, delete, Undo.
6. Let the PC sleep past a routine's time and wake it: it runs, marked late.
7. Installed build: the switch is already ticked. Sign out and in. The app is running, no window opened, and Task Manager lists it.
8. Turn the switch off, and check Task Manager again.

She closes the installed app before `npm run dev`, since the two share one data folder. The checklist starts with that. Each box names its log line.

## Still out

Email in routines, Calendar in the installed app (M48), sending without her yes, reading results aloud, acting on the screen or in web pages, resuming a half-done run, hourly, monthly or one-off
schedules, a tray icon, and running while the PC or the app is off.
