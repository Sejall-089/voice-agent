# Routines, finished (M47 part 2)

## Context

M47 closed on 2026-12-25 with things left out on purpose, one known problem and three things nobody has seen work. Sejal asked to
finish all of them before M46. Today a routine runs once a day at most, can't use email or the screen, can't read the calendar in the
installed app, and nobody else has routines.

**Her decisions (2026-12-25):**

| Question | Her answer |
|---|---|
| Something on the screen | Volume and play/pause run alone. Everything else waits for her **Start** |
| Email | Read only |
| How often at most | Every hour |
| The app is quit | Warn when quitting; nothing opens it again |
| Google sign-in for other people | Calendar and email for everyone, up to Google's 100. Past that it stops for new people, tells her, and never pays |
| Publishing | Once, when all this is done |

**Unchanged:** Slack messages and new issues still wait for her yes at every run. No routine changes the calendar, Notion or what the
app remembers. Nobody but her makes a routine.

**Full process** (it runs on its own): spec.md §2 change first, mutations with `scripts/mutate.mjs`, one live checklist, her ticks. Each part runs and is
committed and pushed before the next.

## What she does

1. **Before part E, about 15 minutes in Google's console** (I write the steps; she signs in and clicks). Two Google projects:
   - **her own**, the one she has: turn on the Gmail API and add the email permission;
   - **one for everyone else**: new, "In production", with its sign-in ID and secret put into GitHub's repository secrets by her.
   Two, because the 100 is for a project's whole life and Google may switch sign-in off for all of a full one. Hers must not be affected.
2. A yes to the paid check (part G), with its cost stated first.
3. One live checklist at the end, then pressing Publish.

## The parts

### A. Scope and schedule (`src/core/routines/schedule.ts`, `RoutineStore.ts`, `core/memory/db.ts`)
- spec.md §2 "Added after v0 (M47 part 2)", CLAUDE.md's summary, and the roadmap (Google sign-in leaves M48).
- `Schedule` becomes a **rule and its times**. Rule: weekdays every 1 to 4 weeks (with a start date to count from); a day of the month (31 means the last day in a
  short month) or "first Monday"; or one date. Times: 1 to 24, at least 60 minutes apart.
- `dueSlot`, `missedSlot`, `nextInWords`, `scheduleInWords` are rewritten over it. Still pure, still asked of the clock on the wall.
- **Never twice** stays the database's `UNIQUE (routine_id, slot)`.
- **Late, with several times a day:** only the latest one due today runs, once. Earlier ones are written down as missed.
- **Once only:** after it has run it says Done, leaves the list a day later, and does not count towards the 20. Missed for its whole day, it is not run, and the notch says so.
- **Bounds:** 20 routines, 48 runs a day over all of them, the monthly limit as now.
- A new `schedule` column, added as the other columns are. Old rows are read as they are; new rows leave the old `days` empty, so an older version runs none of them.

### B. Asking for one, and the page (`request.ts`, `draft.ts`, `tools/createRoutine.ts`, `page.ts`, `renderer/settings/.../Routines.tsx`)
- "Every hour from 9 to 5", "at 9 and at 6", "every 3 hours", "on the 1st of every month", "every other Monday", "tomorrow at 9". Still refused, in words: more often than
  hourly, and yearly.
- **Her words and the model's schedule must agree in kind.** If she said "every hour" and the model sent one time, it is refused, not saved. `withoutSchedule` learns the new phrases.
- The question before saving shows the schedule in fixed words, and above one run a day also how many: "About 9 runs a day, 270 a month."
- Editing on the page: how it repeats, days or date, and a list of times.
- **The known problem** ("What's on my calendar today, tell me that every morning at 9", planned as two steps): when a plan has `createRoutine` among other steps, code
  keeps that step alone. Nothing runs before it, and nothing a page or email said can get in. The answer adds "I only saved the routine. I did nothing else now.", so a dropped step is never silent.

### C. Quit warning (`main/settings/settingsHandlers.ts` `settings:quit`, beside `QUIT_BUSY`)
- "Your next routine is at 6:00 PM, and it won't run while Voice Agent is closed." with Quit anyway. Only when one is on, and as one question with `QUIT_BUSY`.

### D. The screen (`core/routines/menu.ts`, `JobManager.ts`, `JobShell.ts`, `main/routines/`, the pill)
- **Alone:** `systemVolume` and `mediaControl`. `JobShell` lets a routine's run send the media keys and nothing else on the screen. If Windows refuses the key (locked), it says so.
- **Waits for Start:** `openApp`, `openTarget`, `searchSpotify` and the task loop. The check at saving finds that it needs her (`needsYou`, saved like `sends`). The question says
  "It will wait for you to press Start."
- At its time nothing is planned or paid for: a chime, and an amber row "Ready: ..." with **Start** and ×. It waits 24 hours or until its next run, on the pause and Resume that jobs already have.
- Start puts the job in front and runs her words with the task loop and every gate as today: `runStep`, risky names asked, its limits, one task at a time. It is given no
  clipboard, screenshot or earlier turns. A run that wasn't saved as needing her can't reach these tools at all.

### E. Sign in with Google (new `core/google/`, `main/google/`; Accounts page)
- The browser sign-in of `scripts/calendar-connect.mjs`, in the app: her normal browser, an address on this PC only, one use, PKCE and a `state` check, five minutes. **Calendar** and **Email** are two buttons and two
  sign-ins, so either can be used without the other. Tokens are kept as the other keys are (`core/secrets.ts`, encrypted by Windows) and never logged. Disconnect removes them and tells Google.
- `GoogleCalendarAuth` is reused for both. It no longer says "run npm run calendar:connect" in the installed app.
- **Which Google project:** her own ID and secret if set (under "Use your own Google setup"), otherwise the app's. The app's are put in when GitHub builds the installer, and are never in the repository. A build
  without them hides the buttons. Google doesn't treat a desktop app's secret as hidden, and anyone can dig it out of an installer; the worst they can do is use up the 100. That is written in SECURITY.md.
- **At 100:** Google itself refuses new people. Nothing is bought: the yearly check is something a person orders from a testing company, and nothing in the app can. The app has no
  server and can't count, so:
  - a sign-in that Google didn't finish says "Google may have reached its limit for this app" with **Tell the developer**, which opens a ready-written GitHub issue. Sending it makes GitHub email her;
  - a small file in the repository, read before a sign-in, lets her pause new sign-ins at once. People already signed in go on, as far as Google lets them;
  - the DEVELOPER.md page says where Google shows the count.

### F. Reading email (new `core/gmail/GmailInbox.ts`, `tools/readInbox.ts`)
- Google's `gmail.readonly`, so it can't send, delete or mark as read. One tool: unread or recent, since when, from whom; at most 20 emails, each cut to 2,000 characters, and the answer says when there were more.
- In routines it runs alone. She can also ask for it any time ("summarise my unread email"); reading the open email in Chrome stays as it is.
- **An email is written by a stranger.** The plan is made before any email is read, so an email can't choose a tool. In code: what came from an email, or from a summary of one, may go only to a summary, to the answer, or
  into a message she says yes to. Never into a web search, a link or anything opened. Links in it are not clickable. Its text is never logged.
- PRIVACY.md and the sign-in screen say plainly that the email's text goes to OpenAI to be summarised (Google requires this to be told). `node scripts/installer-privacy.mjs` in the same commit.

### G. Checks and close-out
- **Scripts:** `routine-check.mjs` gets hourly, missed and late, once only, Start, volume alone, and the quit warning. A new `google-check.mjs` runs the sign-in and both readers against a stand-in Google, with refused, cancelled, full and expired.
- **Uninstall:** a real install and uninstall of the renamed test app (as `update-recon.mjs` does), checking its Startup entry is gone. I run it from the Terminal panel, and say so first.
- **Fakes** match Google's real errors, from its documentation and one read-only recon she runs on her own account that prints counts and kinds only.
- **Mutations** for every new rule. **Full suite and typecheck** at each part.
- **Paid check, on her yes:** the new phrases on both models, with the plan's other choices as controls, since the new tool and arguments can change them (CLAUDE.md, M28). Last time was $0.78 at most; I state the figure before running.
- **Live checklist, one sitting.** Only what needs her: both sign-ins; one hourly routine; a morning email summary; one that waits for Start; quitting; the PC asleep past a routine's time (I confirm the sleep from Windows' own record); a changed time zone and back.

### H. Release
- After her ticks: version beta.6, tag, GitHub builds a draft, she presses Publish. M43 to M45, M47 and this go out together. README, release notes and PRIVACY say what is new.

## Order and stops
A, B, C, D need nothing from her. E and F need her 15 minutes in Google's console; until then they are built against the stand-in. Then G, her checklist, one re-watch if needed, H.

## Not in this plan
More often than hourly; sending email; a routine that changes the calendar, Notion or its memory; opening the app by itself; waking the PC; Outlook or other mail; several Google accounts; the paid Google check.

## Verification
`npm run typecheck`, `npm test`, `npm run build`, then `node scripts/routine-check.mjs` and `node scripts/google-check.mjs`; `node scripts/mutate.mjs <list>`; the packaged smoke test; the live checklist `docs/M47-part2-live-checklist.md`.
