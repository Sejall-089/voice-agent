# M47: live checklist (routines, and starting with Windows)

> **NOT YET RUN.** A ticked box means **a person at the keyboard watched it happen in the running app**. No test, eval or script
> earns a tick. An open box means *not seen by a person*, not *failing*.
>
> A routine is something the app does by itself at a time you choose. Look-ups run alone; a Slack message or a new issue waits for your yes
> every time (spec.md §2, "Added after v0 (M47)"; `docs/M47-plan.md`).
>
> **Nothing automated ever posts, files or sends for real.** The one real Slack message here (3.2) is sent by you.

**Already checked by script, so not in this list** (`node scripts/routine-check.mjs`, with stand-ins for OpenAI and Slack): a run at its time makes one search and
opens no window; the app killed half-way never runs it twice; Run now, pause, edit, delete and Undo on the page; a message sent once, only after the yes. The tests
cover the monthly limit, no internet, a missed day, and a run still going at its next time.

About 20 minutes and under 25 cents, in one sitting. Do every box, then report them together, for example: "1.1 to 1.3 worked, 3.1 didn't: it said …".
Stop and say so at once only if something is sent that you didn't approve, or the rest can't be done. A good place to pause is before part 5.

**Before you start**

- Close Voice Agent if it is open (Status page, **Quit**). The installed app and this one share their data, so only one may run.
- Slack has to be set up, with a channel you don't mind posting one test message to. Below it is **#social**: use your own.
- Then:

  ```powershell
  npm run dev
  ```

- **"In two minutes"** below means the time on your clock plus two minutes. If it is 3:10, say "at 3:12 PM".
- The log is `%APPDATA%\voice-agent\logs\voice-agent.log`. Its times are 5 hours 30 minutes behind your clock. Claude Code reads it, not you.

---

## 1. Making one

- [ ] **1.1** Say it, don't type: **"Every day at [in two minutes], tell me the top AI news."**
      **Expect:** a window asks "Save this routine?" with the right days, the right time with AM or PM, and your own words below. The button says **Save routine**. Press it.
      The answer says when it runs next. What could be wrong: the time misheard, or words of its own in place of yours.
      *(Log: `[routines] checked: ok, sends with nothing`, then `saved`.)*
- [ ] **1.2** Type: **"Every morning, summarise my unread email."**
      **Expect:** no window. It says a routine can't use your email, or can't read or write it yet.
      *(Log: `[routines] checked: refused`.)*
- [ ] **1.3** Type: **"Every hour, tell me the time."**
      **Expect:** it says a routine runs at most once a day.

## 2. It runs by itself

- [ ] **2.1** Before the time you chose in 1.1, open Notepad and keep typing until it has passed.
      **Expect:** your typing is never interrupted and no window opens. The notch shows it working, one chime plays, and the news is in the notch. It isn't read aloud.
      It may start up to 30 seconds after the minute.
      *(Log: `[routines] r-…: … started as job-…`, then `ended, done`. `routine-check` showed no window took the keyboard; whether it disturbs you is yours to say.)*

## 3. One that posts to Slack

- [ ] **3.1** Type: **"Every day at [in two minutes], post hello from my routine to #social."** Save it: the window should also say "It will ask you before each Slack message."
      Then wait.
      **Expect:** one chime, and the notch says it is waiting for you. Nothing is in Slack yet. Press **Review**: the window shows the exact message and "Prepared at …". Press **Cancel**.
      Nothing is posted.
- [ ] **3.2** Open the app's window (the gear), then **Routines**. Press **Run now** (the triangle) on the Slack one. When it waits, press **Review**, then **Send**.
      **Expect:** the message is in Slack once, worded as the window showed it. *(This is a real message. Delete it in Slack afterwards.)*

## 4. The Routines page, and a sleeping PC

- [ ] **4.1** On the page: pause the Slack routine, resume it, then edit it (the pencil): change a day and press **Save**.
      **Expect:** each change shows at once, and saving takes a few seconds ("Checking…"). The page looks like the mockup you approved.
- [ ] **4.2** Delete the Slack routine, press **Undo**, then delete it again and leave it.
      **Expect:** it comes back once, then stays gone.
- [ ] **4.3** Edit the news routine to run **in three minutes**, and put the PC to sleep (Start, Power, Sleep). Wake it about ten minutes later and sign in.
      **Expect:** within a minute it runs, and its row in the notch says "Late: this was for …".
      *(Log: `started as job-…, N minutes late`. The clock was moved by script; a PC really asleep was not tested.)*

## 5. Starting with Windows (the installed app)

Quit the app from its Status page. Then install this build; it goes over the one you have and keeps your data:

```powershell
Start-Process "dist\Voice-Agent-Setup-1.0.0-beta.5.exe"
```

(It has the same number as the published version, and M43 to M47 as well. It is only on this PC.)

Windows warns that it isn't signed, as before. If the installed app has never had your OpenAI key, add it first: nothing starts with Windows until there is one.

- [ ] **5.1** Open **Routines** in its window.
      **Expect:** "Start Voice Agent with Windows" is already ticked, with nothing in orange under it.
      *(Log: `start with Windows: turned on, as by default`.)*
- [ ] **5.2** Sign out of Windows and in again (Start, your picture, Sign out). Wait half a minute.
      **Expect:** no Voice Agent window opens, and Alt+Space works. Task Manager's **Startup apps** lists Voice Agent as Enabled.
      *(Log: `started with Windows - no window opened`.)*
- [ ] **5.3** Untick the box on the Routines page, then look at **Startup apps** again.
      **Expect:** Voice Agent is gone from the list. Tick it again if you want to keep it.

## Known gaps, so nobody mistakes them for failures while testing

- Google Calendar in a routine works only from source; the installed app refuses it when you save (M48).
- One time a day, on weekdays you choose. Not hourly, monthly or once only.
- Closing the app stops routines until it is opened again. One cut off half-way is not run again.
- From source, "Start Voice Agent with Windows" is grey, and says why.

---

**Findings**

(none yet)
