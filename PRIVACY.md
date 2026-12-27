# Privacy

The settings named here are in the **Voice Agent** window. It opens by itself the first time, and afterwards
from the gear in the notch or by starting the app again while it is running.

There is no server behind this app. It has no accounts and no analytics: it doesn't report how
you use it. You bring your own API keys. What leaves your machine goes directly from your PC to the
services you configured, under your own account with each. Besides those, it asks GitHub for
[updates](#updates), and the one thing it sends to its developer is a short **crash report** when it
breaks, which you can turn off: see [Crash reports](#crash-reports).

**In short:** by default each request sends OpenAI what you said, the text on your clipboard and one
picture of your screen. Each has a switch on the **Voice and privacy** page.

## What stays on your machine

- **Speech to text, if you choose it.** With **How it hears you** set to **On this computer**
  (**Voice and privacy**), your voice is transcribed locally by whisper.cpp. Audio is written to a
  temporary file for one transcription and deleted right after, including when it fails. The
  default is **OpenAI Realtime**, which sends the recording to OpenAI: see below.
- **Dictation** (Ctrl+M, typing what you say into any window) goes the way **How it hears you**
  says. With OpenAI Realtime (the default), what you dictate goes to OpenAI, streamed as you
  speak when **Send while I speak** is on. With **Tidy what I dictate** on (off by default), the
  words it heard go back once more to be tidied (filler sounds out, punctuation and capitals
  fixed); the tidied text is typed only if it has your words, otherwise what was heard is typed. Turn on **Private dictation** (**Voice and
  privacy**) to keep dictation on this PC, heard by whisper. If you press Escape while
  dictating with Send while I speak on, what you said has already reached OpenAI, though nothing
  is done with it. What you dictate is never written to the log.
- **Text to speech.** Spoken replies are made locally by Piper, always. No reply audio comes from
  or goes to anyone.
- **The voice files** (only if you press *Download voice files* in Settings): about 240 MB, fetched
  once from GitHub (whisper.cpp, Piper) and Hugging Face (the models). Those two sites see your
  IP address and what is downloaded, as for any download; nothing about you or your data is sent.
  The files live in the `speech` folder inside the app's data folder.
- **Memory.** Facts you teach it ("remember the team is #social") are stored in a local SQLite
  database, `memory.db`, in the app's data folder (`%APPDATA%\voice-agent`).
- **The action log.** Each instruction, the tool it ran, its arguments and the result are kept in
  the same database, so you can see what the app did. Results can include text it read, such as
  an email summary.
- **Your history.** Each instruction you give, how you gave it (typed or spoken) and the text the
  app showed as its answer are kept in the same database, one row per instruction. The **History**
  page lists them, where you can search, copy, ask again or delete one. A follow-up question ("and
  the second one?") is sent to the model with the few most recent of them. The clipboard and screenshots
  are never stored, so they are never in it. Nothing is deleted on its own: use **Clear history**
  (below).
- **Logs.** The app writes a diagnostic log to `logs\voice-agent.log` in its data folder (at most
  two files of 1 MB each; the older one is replaced). It holds what the app decided and did, and
  the results it showed you, much like the action log. Keys and tokens are masked before anything
  is written. Nothing leaves your machine unless you export it (below).
- **Exporting the log** (Settings → *Your data* → **Export log**) saves a copy you choose where to
  put, for example to attach to a bug report. In the copy, keys and tokens, email addresses and
  your Windows user folder are always masked. **By default it also leaves out what your
  instructions returned and what the model wrote** (results, the model's replies, plans it
  proposed, instruction excerpts); a box, off by default, includes them. Read the file before you
  share it.
- **This month's spend** (M42d). An estimated total for the month, the day counting began, and your
  limit if you set one. Not what was asked, or when. **Clear history** keeps it; *Delete all my data*
  doesn't.
- **Keys.** They are stored in the app's data folder, encrypted with Windows' per-user
  protection. A developer running from source can use a `.env` file instead.

## What is sent to the model API (OpenAI, or Anthropic if you chose it)

Every request to OpenAI's text model asks it not to store the request (`store: false`). OpenAI's own
rules on keeping data for abuse checks still apply.

Each instruction makes a planning call. It contains:

- **the instruction** you typed or said, as text (with **OpenAI Realtime** chosen, the recording
  was sent first to be transcribed: see the next section);
- **the clipboard's text, if it holds any.** The clipboard is captured when you press the
  hotkey and is included in **every** planning call, whether or not the instruction is about it,
  so the model can resolve "this". **Don't press the hotkey with a password or anything secret
  on the clipboard.** You can stop this entirely: turn off **Include clipboard text in
  requests** in Settings. It applies to the very next instruction, with no restart. With it
  off, "summarize this" and "send this" can't see what you copied.
- **a picture of the screen you're on**, unless you turn it off. When you press the hotkey, the
  app takes one picture of the display under your mouse pointer (at most 1280 pixels wide, as a
  JPEG of about 80 KB) so the model can answer "what's this error?" or "where do I change the
  font?". It goes with that one instruction and is then discarded: it is **never saved** to
  disk, the action log or the log file (the log notes only its size). The app's own bar, status
  pill and pointer are kept out of the picture. Anything else on that screen is in it, so **don't
  press the hotkey with something private showing.** Turn off **Let it see my screen when I
  ask** in Settings and no picture is taken at all; it applies to the very next instruction;
- **the name of the app in front** (with pointing on), as the program names itself, such as "Notepad",
  "Calculator" or "Windows Explorer", so it knows that app is already open. **Never the window's title**, which
  can hold a file's name or an email's subject; a name that is not short and plain is not sent at all;
- **the last few turns** (up to three recent instructions, the tool each ran and its result,
  from the last 10 minutes), so follow-up questions work;
- the current date and time.

Some tools then make a second call with more:

- **email and page text the tools read:** the open Gmail message for a reply, the open Notion
  page for an addition;
- **your Gmail inbox, when you ask about it or a routine of yours does** (off until you sign in with Google for Email): who each email is
  from, its subject, its time and up to 2,000 characters of its text, for at most 20 emails, with what you asked. No attachments. The app doesn't save or
  log the emails; your history keeps the answer, as it does any other;
- **the text being summarized, rewritten or formatted for Slack;**
- **facts from memory the task needs,** such as your preferred tone and your name for a reply;
- **pointing** (off unless you turn it on): the names of the controls in one window ("File",
  "Send", a tab title), the names on your taskbar (pinned and running apps, Network, Volume,
  Battery, the clock and date, the weather), your question as you asked it, and the same picture
  of the screen when that setting is on. Where the
  pointer goes still comes from Windows, never from the picture.
- **the web page in front, when you ask about it** (with pointing on): "summarize this page" sends the text
  of the page open in Chrome, Edge or Brave, read from the window through Windows UI Automation (up to
  60,000 characters), its site's name, and what you asked. The app never fetches the page, so nothing goes to
  the site. The text is not saved or logged; your history keeps the answer.
- **the file you selected, when you ask about it** (with pointing on; asking to do something to it, like "delete
  this file", never reads it): "what's in this file?" with one file
  selected in File Explorer or on the desktop sends the file's text (a text file, a PDF or a Word .docx, up to
  60,000 characters), its name without the folder, and what you asked. The same goes for a file you pick with
  **Choose a file…**, which opens Windows' file dialog only when you press it. The file is read on your PC only when
  you ask; a file that's only in OneDrive is refused, never downloaded. Its text and name are not saved or
  logged (the log keeps its extension and size); your history keeps the answer.
- **a task, when you ask for one** (with pointing on, OpenAI only): "show me how to…" or "turn on word wrap" sends,
  once a step, for up to 15 steps, what you asked, the steps so far and their results, and a fresh read of the
  window in front: its title, its app's name, and its controls, those in view and up to 50 out of view (their names and kinds, and whether each is on or
  off, open or closed, selected, or read-only; never what is typed in a field). In a web page in the agent's own
  Chrome, or in a browser with the Voice Agent extension, it sends the site's name (never the rest of the address), the page's title, and its headings and controls,
  with the first 100 characters of what is in a field, but nothing from a field the page marks as a password, a card
  number or a one-time code. In Chrome, Brave or Edge without the extension it sends the site's name, the page's
  title and its controls, and nothing of what is in a field. It sends the picture of the screen too, taken again each step, only while **Let
  it see my screen when I ask** is on. None of it is saved or logged: the log keeps the tool each step used and how
  it ended, and your history keeps the task's last line.

## What is sent when it searches the web

When an answer needs fresh facts (the news, today's weather, a score, opening hours), the app asks
OpenAI to search the web for it. That is one more call to OpenAI, with `store: false` like the rest.
A quick question (the weather, the news, a release date) goes to OpenAI's smaller, faster model, `gpt-6-luna`;
a careful one (a place's hours, health, law, a fare, a score or result) to the app's usual model. Either way it contains:

- **the search**, as the planning call worded it from what you asked;
- **your country and time zone**, as Windows is set (for example "IN" and "Asia/Kolkata"), so "the
  weather" and "open now" mean where you are. Never a city, an address or your position.

It does not contain your clipboard, the picture of your screen, your window title or your earlier
turns. OpenAI runs the search; the app itself never opens a web page. The pages OpenAI found are shown
under the answer as site names you can click, and only those open. A link written inside an answer's
text is never made clickable.

Each search costs about a cent on your OpenAI account, on top of the tokens, and counts toward
**Spending**. Searching needs OpenAI: with Anthropic chosen, the app says so and doesn't search.

Model providers have their own data policies for API traffic. Check your provider's.

## What is sent when OpenAI Realtime hears you (the default)

With **How it hears you** set to **OpenAI Realtime** (**Voice and privacy**), and an OpenAI key:

- **When you press the hotkey**, the app opens a connection to OpenAI's Realtime API carrying
  only its settings (the transcription model, `gpt-transcribe` unless `LLM_TRANSCRIBE_MODEL` says
  otherwise, and the audio format). Nothing you said or have on
  screen is in it.
- **After each use**, the app opens one more connection of the same kind and keeps it ready for up
  to 5 minutes, so your next request starts sooner. It carries the same settings and nothing of
  yours, not even the list of names below. The next press uses it, or it is closed: after 5 minutes,
  when the PC goes to sleep, when you choose **On this computer**, or when you quit.
- **While you speak** (with **Send while I speak** on, the default), your voice goes over that
  connection as you talk, so the words are ready when you stop. **When you press Enter**, the app
  asks for the words of what was sent. Then the planning call above goes over the same
  connection, as text and the picture of the screen, exactly the content listed above. Typed
  instructions use it too.
- **The setup's microphone check** (M42c) opens the microphone while that step is on screen, to draw
  how loud it is. Nothing is recorded, kept or sent.
- **Holding the hotkey** (M41d): while you hold the hotkey (Alt+Space unless you chose another) or Ctrl+M, the app checks every 20 ms
  whether those keys are still down, so it knows when you let go. It reads only those keys, only
  during that press, and nothing leaves this computer. It never reads what else you type.
- **Help it hear my names** (off by default, **Voice and privacy**): when it is on, each
  press also sends a short list of names so they are spelled your way. The list holds your
  Slack channel names, the apps the app opens, the services it connects to, and short things you
  asked it to remember (three words or fewer). It never holds what you copied, your screen or
  your history.
- **If you press Escape or start typing**, what was sent is cleared, and on Escape the
  connection is closed at once. **What you said before that has already reached OpenAI**,
  though nothing is done with it.
- **With Send while I speak off** (**Voice and privacy**), the recording goes only when
  you press Enter. Escape, typing, or nothing heard then sends nothing.
- **If OpenAI Realtime can't be reached**, the app listens on this computer instead and says
  nothing was sent. If it was reached but didn't send back what you said, the app listens on
  this computer and says your recording did reach OpenAI.
- The recording is never written to disk by this app, and the log notes only that it was sent.

Choose **On this computer** and no recording leaves your PC; your instruction still goes to the
model as text.

## What goes to the other services you connect

Only when an instruction uses them, and for sends and creates only after you approve the exact
text in a confirm dialog:

- **Slack:** the message you approved, to the channel shown.
- **Linear / GitHub:** the issue title and body you approved, to the team or repository you set.
  Searches send your search words.
- **Gmail / Notion:** these run inside the separate Chrome the app launched, signed in as you.
- **Gmail inbox** (a separate Google sign-in, for Email): the app asks Google for the newest emails that match, and can only read. What it
  reads is used to answer you and for nothing else.
- **Google Calendar:** event reads, and the creates and moves you ask for. Ones with guests wait for your yes.
  - **Signing in** happens in your own browser, on Google's page. The app never sees your password. Google gives it a token, which is
    kept on this PC as your keys are, and it may read and change events, and nothing else of your calendar.
  - Before a new sign-in the app reads one small public file on GitHub, which says whether new sign-ins are paused. Nothing about you is sent;
    GitHub's servers see your IP address. With your own Google setup it isn't read.
  - **Disconnect** (Accounts → Google) deletes the token here and asks Google to end it. **Tell the developer** only opens a GitHub page with
    a few fixed words: nothing is sent until you press Submit there.

## Updates

The installed app asks GitHub whether there is a new version of it, a minute after it starts and once a
day, and downloads it from there. As with any download, GitHub's servers see your IP address. Nothing
else about you or your PC is sent, and no id: the update library would make one up for each PC, so the
app sends the same made-up one from every PC instead.
There is no switch for this yet.

## Crash reports

When the installed app breaks, it recovers by itself and tells its developer what broke, so you
don't have to. This is **on by default**. To turn it off, go to Settings → *Voice and privacy* →
**Send crash reports**. Off takes effect at once, and a report still waiting to be sent is deleted.
You can also turn it off while installing: the installer shows this policy, then a **Send crash reports**
box to untick. An installer run silently with `/CRASHREPORTS=0` turns it off the same way. The installer can
only turn reports off, never back on: installing again leaves your choice as it was.

**Everything a report holds:**
- the app's, Windows' and Electron's version numbers;
- what stopped (the notch, the jobs notch, the settings window, a helper process, or the app);
- the kind of error (such as `TypeError`) and its code (such as `ECONNRESET` or `429`);
- where in the app's own code it happened: up to five function names and line numbers;
- whether the app recovered, the time, and a random number that is new for each report.

**What is never in it:** what you said or typed, answers, what you copied, your screen, window titles,
file names and folders (they can hold your name), your keys, and the error's own message, because
messages can quote any of these. Nothing in it says who you are or ties two reports to the same PC.
There are no memory dumps.

**Where it goes:** to [Sentry](https://sentry.io), a company that collects crash reports for
developers, and is stored in the US. As with any connection, Sentry's servers see your IP address; the
project is set not to store it.

At most ten are sent a day. With no internet, up to ten wait in `crash-state.json` in the data folder.
Nothing is sent when the app is run from source. The fields are a fixed list in
`src/core/crashReport.ts`, and tests plant keys, names, paths and sentences in errors and check that none
gets out.

## What the app can do on screen

- **Dictation** types the words you just spoke into the focused window, using keystrokes.
- **Pointing** reads one window's controls and the taskbar's through Windows UI Automation and
  draws a marker and an arrow. It never clicks. With pointing on, it also reads the text of the web page in
  front when you ask about that page, and the one file selected in File Explorer or on the desktop when you
  ask about that file.
- **Tasks** (with pointing on) show you steps one box at a time, or do them for you through Windows UI Automation
  (pressing a button, ticking a box, choosing from a list, filling a field) and a fixed list of keys, in the window
  in front only. They can open an app from a fixed list, or a website, and go on there; a site you didn't name asks you
  first, with its whole address. In the agent's own Chrome they also work in the web page, through Chrome's debugging
  port. In your own browser they do that if you add the Voice Agent extension to it (below); in Chrome, Brave or Edge
  without it, through Windows UI Automation. They never move your
  mouse, and never act in the app's own windows, a window running as administrator, a
  terminal, a browser's own menus and pages, a private window, Google's account pages, or a password, card or one-time-code
  field the page marks as one. Downloads are stopped in that browser while a task works in it (not without the
  extension). Anything like Delete, Send or Pay asks
  you first. So does a key that could do that where the keyboard is, or that the app can't tell about. To judge a key, the app
  looks at what has the keyboard: its kind and its name, never what is typed in it. The log keeps the kind only. A task can
  paste what is on your clipboard (asking first, unless you asked it to paste), and what it pasted is then on the screen that
  the next step sends. A task stops at 15 steps or 5 minutes. One doing the steps stops if you switch to another window; one
  showing you follows the window you go to.
- **The Voice Agent extension** (only if you add it to a browser: Settings → Accounts → **Your browsers**) sends nothing
  anywhere but to the app on this PC. When a task begins in that browser it tells the app each window's place, and the
  address and title of the tab showing in it, not of your other tabs. While a task runs it passes on the page the task is
  in. The app keeps none of that. What goes to OpenAI from a page is the same as in the agent's Chrome (above).
  **Remove**, or uninstalling the app, deletes its files and its two entries in the Windows registry; you remove the
  extension on the browser's own page.
- **Screen pictures** are taken only when you press the hotkey, one per instruction, and only
  while **Let it see my screen when I ask** is on.
- **Gmail / Notion** automation happens only inside the agent's own Chrome profile. See
  [SECURITY.md](SECURITY.md) for the risk that comes with it.

The risk tiers and confirm gates that bound all of this are described in
[SECURITY.md](SECURITY.md).

## Routines, and starting with Windows

A routine is something you asked the app to do by itself at a time of day. It is kept in the memory database: your words, the
days and the time, and how its runs went.

- **When it is saved or edited,** your words go to the model API once, to check that a routine can do them.
- **When it runs,** the model API gets your words and what the routine looks up: a web search, your calendar, Linear or GitHub.
  It gets nothing about the moment: no picture of the screen, no clipboard, no app name, and nothing you asked before.
- **One that needs your screen waits for you to press Start,** at every run, and nothing is sent before that. Then it works as if you had
  just asked: the model API gets the name of the app in front and, for a task, the names of the controls in its window, but no
  picture of the screen.
- **What other people would see waits for you.** A Slack message, or a new Linear or GitHub issue, is prepared and then waits for
  your yes at every run, for a day at most. Without it nothing is sent.
- The log has the routine's number, its times, how it ended and its answer, as for any request. It doesn't have the routine's words.

**The app starts with Windows,** so a routine doesn't miss its time. This is on from the first start after you add your OpenAI key, in the
installed app only, and opens no window. It is one entry in the Windows registry. Turn it off on the **Routines** page, or in Task
Manager under Startup apps, and it stays off. Uninstalling removes the entry.

## Clearing your history

**Clear history** (Settings → *Your data*) deletes your past instructions and their answers from
the database, and empties the log files. After it, the bar's thread is empty and a follow-up
question can't refer to anything from before. It asks first, in a Windows dialog.

It keeps:
- remembered facts, your routines, your settings and your saved keys;
- anything still running, or still shown in the jobs notch: those are cleared by the next
  Clear history once they have left the pill (dismissed, or faded after you have seen them).

Deleting a row in a database leaves its text in the file until something overwrites it, so the
app also rebuilds the file. If another program has the database open, that step can't finish and
the app says so: some text may stay in the file until you clear history again.

## Deleting your data

Uninstalling removes the app. Your data folder stays, so a reinstall keeps your memory. To
remove it, use **Delete all my data** in Settings → *Your data*. After a confirm, the app:

1. closes the agent's Chrome, if it can confirm that Chrome is its own;
2. clears its web storage;
3. stops starting with Windows;
4. restarts.

On that start, before anything else opens, it deletes:
- the memory database: memory, the action log, jobs, your routines, your settings and your saved keys;
- the logs, and any crash report still waiting to be sent;
- the agent's Chrome profile, which signs that Chrome out of Gmail and Notion.

Settings then opens as on a first run and says what was deleted. If something couldn't be
deleted, it says that instead: for example, when the agent's Chrome was still open because it
was started by hand.

**The downloaded voice files are kept** (the `speech` folder in the data folder): they hold
nothing personal, and deleting them would mean downloading 240 MB again. The confirm and the
sentence afterwards both say so. Delete the folder by hand if you want it gone.

What else remains is Electron's own housekeeping (caches, `Local State`, `Preferences`), which
holds none of your data. To remove every trace, delete `%APPDATA%\voice-agent` yourself after
uninstalling.
