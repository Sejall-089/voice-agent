# M47 part 2: live checklist (routines, finished)

> **RUN 2026-12-27 by Sejal: 12 of 12 ticked, 5.1 and 5.2 on the installed 1.0.0-beta.6 draft. Closed the same day; she published it.** A ticked box means **a person at the keyboard watched it happen in the running app**. No test, eval or script earns a
> tick. An open box means *not seen by a person*, not *failing*.
>
> Routines can now run up to once an hour, monthly or once only; use the calendar, your email and the volume by themselves; and wait for your
> **Start** before anything else on the screen. You sign in with Google inside the app (`docs/M47-part2-plan.md`; spec.md §2, "(M47 part 2)").
>
> **Nothing automated ever posts, files or sends for real, and nothing here does either.** Your email is only read.

**Already checked by script, so not in this list:** `scripts/routine-check.mjs` (hourly runs, late and missed ones, once only, Start, the volume,
quitting, a message held for a yes), `scripts/google-check.mjs` (signing in, cancelled, refused, full, ended by Google, disconnecting, and both
readers, against a stand-in Google), and `scripts/uninstall-check.mjs` (a real install and uninstall takes the start entry away, 2026-12-25).

About 30 minutes and under 30 cents, in one sitting. Do every box, then report them together, for example: "1.1 to 2.2 worked, 3.1 didn't: it said …".
Stop and say so at once only if something is done that you didn't approve, or the rest can't be done. A good place to pause is before part 4.

**Before you start**

1. *(Done 2026-12-27.)* **Your own Google project** (about 5 minutes): in [console.cloud.google.com](https://console.cloud.google.com), choose the project you already use for the
   calendar. Turn on **Gmail API**, and add `https://www.googleapis.com/auth/gmail.readonly` ([steps 2 and 4](google-setup.md)).
2. *(Done 2026-12-27; one fault found and fixed.)* **See that Google answers as the tests assume.** This opens Google's page once, only reads, and prints counts and yes or no: no sender, subject or word of
   any email. Paste what it prints to Claude Code **before going on**: a surprise here is fixed first.

   ```powershell
   npx vite-node scripts/gmail-recon.ts
   ```

3. In `.env`, put `#` in front of the line that starts `GOOGLE_REFRESH_TOKEN=`, and save. (That is the old calendar sign-in. With it there, the app has no reason to
   ask you to sign in.)
4. Close Voice Agent if it is open (Status page, **Quit**). Then:

   ```powershell
   npm run dev
   ```

- **"In three minutes"** below means the time on your clock plus three. If it is 3:10, say "at 3:13 PM".
- Type the sentences, don't copy them: some of these look at what you copied last.
- The log is `%APPDATA%\voice-agent\logs\voice-agent.log`, 5 hours 30 minutes behind your clock. Claude Code reads it, not you.

---

## 1. Signing in with Google

- [x] **1.1** *(2026-12-27: "all worked right")* Open the window (the gear), **Accounts → Google**. Next to **Calendar**, press **Sign in with Google** and finish it in your browser.
      **Expect:** Google says it hasn't verified the app (**Advanced**, then **Go to** its name). The browser then says you can close the tab, and the card says Calendar is
      signed in. What could be wrong: Google's real page, which only you can see.
      *(Log: `[google] calendar: waiting for the browser`, then signed in.)*
- [x] **1.2** *(2026-12-27: "all worked right")* The same next to **Email**.
      **Expect:** Google's page asks to **read** your email, and not to send or delete. The card then shows **Disconnect** on both.
- [x] **1.3** *(2026-12-27: "all worked right")* The card asks for a restart: close the app from the Status page and run `npm run dev` again. Then type: **"Summarise my unread email."**
      **Expect:** a short summary that matches your inbox. The emails are still unread in Gmail afterwards. Its links, if it names any, can't be clicked.

## 2. Routines that look things up

- [x] **2.1** *(2026-12-27: "all worked right")* Type: **"Every hour from [in three minutes] to 11 PM, tell me what's on my calendar today."**
      **Expect:** the question names the hours, and says about how many runs a day and a month. Save it. At its time the notch shows it working, one chime, and today's
      events. *(Log: `[routines] checked: ok`, `saved`, `started as job-…`, `ended, done`.)*
- [x] **2.2** *(2026-12-27: "all worked right")* Say it, don't type: **"Every morning at 8, summarise my unread email."** Save it, then open **Routines** and press **Run now** (the triangle) on it.
      **Expect:** "Every day at 8:00 AM", and your own words below. The summary comes to the notch with no question asked.

## 3. One that uses your screen

- [x] **3.1** *(2026-12-27: "all worked right")* Type: **"Today at [in three minutes], open Notepad."** (Notepad closed.)
      **Expect:** the question says "It will wait for you to press Start." Save it. At its time there is a chime and a row with **Start**, and **Notepad does not open**. Wait a
      little, then press **Start**: now it opens. *(Log: `checked: ok, sends with nothing, waits for Start`.)*
- [x] **3.2** *(2026-12-27: "all worked right")* Status page, **Quit**.
      **Expect:** it says when your next routine is, and that it won't run while Voice Agent is closed. Press **Cancel**: the app stays open.

## 4. A sleeping PC, and another time zone

- [x] **4.1** *(2026-12-27: the run after a real sleep; the word "Late" was seen in 5.2)* Type: **"Today at [in four minutes], tell me the weather in Pune."** Save it, and **at once** put the PC to sleep (Start, Power, Sleep), before that time comes.
      Leave it asleep until five minutes after that time, then wake it and sign in.
      **Expect:** within a minute it runs, and its row says "Late: this was for …". *(Log: `started as job-…, N minutes late`. Claude Code checks in Windows' own record that
      the PC was asleep at that time: last time it wasn't yet.)*
      **Re-watch, 2026-12-27:** "it tell the routine and answers but nowhere late is mentioned". The run after a real sleep is proven: due at 2:34 PM, Windows has the PC
      asleep from 2:33:11 to 2:38:13, and it ran one second after waking. Four minutes was under the five that counted as late: F4.
- [x] **4.2** *(2026-12-27, the re-watch: "done right")* Keep Voice Agent running. In Windows **Settings → Time & language → Date & time**, turn off **Set time zone automatically** and choose **(UTC+04:00) Abu Dhabi, Muscat**:
      your clock goes back an hour and a half. Look at **Routines**, then type: **"Today at [in three minutes, on the new clock], tell me a joke."** and save it.
      **Expect:** the question adds that it will only answer in words. It runs at that time on the new clock, and nothing that already ran today runs again because the clock went back. Then put your own time zone back.
      What could be wrong: the app keeping the old time zone until it is restarted.
      **From the log:** the zone chosen was 7 hours ahead of UTC, not 4, so the clock went forward. The joke ran on time by the new clock, and the hourly one, due by then, ran late. Put back,
      nothing ran again. In the first sitting the clock did go back, to Abu Dhabi's, for a minute and a half, and nothing ran again then either.
- [x] **4.3** *(2026-12-27: "all worked right")* Last: look at the hourly routine from 2.1 on the **Routines** page. If an hour has gone by, it has run again by itself. Then delete the ones you don't want.

The `GOOGLE_REFRESH_TOKEN` line in `.env` isn't needed any more: the app keeps its own sign-in now.

## 5. At the release, not in this sitting

- [x] **5.1** *(2026-12-27: "1 to 4 worked")* Once GitHub has built the draft with the app's own Google project in it: install it, press **Sign in with Google**, and finish.
      **Expect:** the same as 1.1, with the new project's name on Google's page. Do **Email** too: each needs its own part of Google turned on. Then ask **"what's on today?"** and **"summarise my
      unread email"**. *(Log: `calendar: signed in` and `email: signed in`, without "her own Google setup".)* Your own setup is only in `.env`, which an installed copy never reads.
      Quit the `npm run dev` one first. A sign-in works only with the setup it was made with, so after this the `npm run dev` one asks you to sign in again, and back.
- [x] **5.2** *(2026-12-27: "1 to 4 worked"; the log: due 5:15 PM, started 3 minutes late)* The word "Late" (4.1, F4), without putting the PC to sleep: save **"At [in two minutes], tell me a joke"**, quit Voice Agent from its **Status** page, and start it again
      four minutes later. **Expect:** it runs within a minute, and its row in the notch says "Late: this was for …".
- Only then press **Publish**.

## Known gaps, so nobody mistakes them for failures while testing

- Once an hour at most. No sending or changing of email, no calendar, Notion or memory changes in a routine.
- Closing the app stops routines until it is opened again, and nothing wakes a sleeping PC: a routine due then runs late, the same day.
- Primary calendar and one Google account. Other mail isn't read.

---

**Findings**

- **F3 (2026-12-27), boxes 4.1 and 4.2.** "it didn't set the routine instead answered directly as 'Pune is currently mostly sunny…'", and the same with the joke.
  **Cause:** the voice model took "Today at 1:48 PM, tell me…" as something to do now, all three times (the action log: `webSearch` twice, then an answer in words). "Today at
  1:46 pm, open Notepad" was saved. The paid check had "tomorrow at" and never "today at". **Fixed:** when a day and a time come first and then something to do, and the model
  would do it now, code asks it once more, and after that does nothing and says so (`isForLater`). A message can't go out early that way either. The log says
  `[asked again: for later]`. A paid check on the voice model the same day found that it then often gave the date in a form the app refused; code now takes the date
  from her words. "At 5 PM, tell me…", with no day, works too: the next 5 PM. So nothing has yet been seen of what 4.1 and 4.2 were for: a real sleep, and another time zone.

- **F4 (2026-12-27), box 4.1.** "nowhere late is mentioned". **Cause:** only a run more than 5 minutes late said so, and this one was 4. **Fixed:** two minutes or more is late. `routine-check`
  now reads "Late: this was for 7:00 AM." off the notch itself; before, it only read the log.

- **Seen with 5.1 (2026-12-27), not a fault:** "it is not saying anything i can't hear it". The installed app had no voice files (the log: `voice output disabled`); the `npm run dev` one has them through
  `.env`. **Download voice files** on the **Voice and privacy** page adds them. A routine's answer is shown with a chime and never spoken, as she chose.
- **While a release is a draft, every installed copy's look for updates fails** (`ERR_UPDATER_CHANNEL_FILE_NOT_FOUND`): GitHub's list shows the tag before its files can be fetched. It ends when the
  draft is published, and nothing is installed or lost meanwhile. So a draft shouldn't wait long.

## Re-watch, after the fix

About 15 minutes. Quit the app and start it again (`npm run dev`), then do **4.1** and **4.2** above once more, as they are written. In 4.2, leave out "Today": **"At [in three minutes, on the new clock], tell me a joke."** Expect the question to show today's date.
