# Privacy

**Settings** opens by itself the first time, and afterwards from the gear in the command bar or
by starting the app again while it is running.

There is no server behind this app. It has no accounts, no telemetry and no analytics, and it
does not phone home. You bring your own API keys. What leaves your machine goes directly from
your PC to the services you configured, under your own account with each.

## What stays on your machine

- **Speech to text.** Your voice is transcribed locally by whisper.cpp. Audio is written to a
  temporary file for one transcription and deleted right after, including when it fails.
- **Text to speech.** Spoken replies are made locally by Piper. No audio leaves the machine.
- **Memory.** Facts you teach it ("remember the team is #social") are stored in a local SQLite
  database, `memory.db`, in the app's data folder (`%APPDATA%\voice-agent`).
- **The action log.** Each instruction, the tool it ran, its arguments and the result are kept in
  the same database, so you can see what the app did. Results can include text it read, such as
  an email summary.
- **Logs.** Diagnostic logs stay in the app's data folder.
- **Keys.** They are stored in the app's data folder, encrypted with Windows' per-user
  protection. A developer running from source can use a `.env` file instead.

## What is sent to the model API (OpenAI, or Anthropic if you chose it)

Each instruction makes a planning call. It contains:

- **the instruction** you typed or said (as text, never audio);
- **the clipboard's text, if it holds any.** The clipboard is captured when you press the
  hotkey and is included in **every** planning call, whether or not the instruction is about it,
  so the model can resolve "this". **Don't press the hotkey with a password or anything secret
  on the clipboard.** You can stop this entirely: turn off **Include clipboard text in
  requests** in Settings. It applies to the very next instruction, with no restart. With it
  off, "summarize this" and "send this" can't see what you copied.
- **the title of the window** you were in;
- **the previous turn** (your last instruction, the tool it ran and its result), when it was
  recent;
- the current date and time.

Some tools then make a second call with more:

- **email and page text the tools read:** the open Gmail message for a reply, the open Notion
  page for an addition;
- **the text being summarized, rewritten or formatted for Slack;**
- **facts from memory the task needs,** such as your preferred tone and your name for a reply;
- **pointing** (off unless you turn it on): the names of the controls in one window ("File",
  "Send", a tab title). Never a screenshot.

Model providers have their own data policies for API traffic. Check your provider's.

## What goes to the other services you connect

Only when an instruction uses them, and for sends and creates only after you approve the exact
text in a confirm dialog:

- **Slack:** the message you approved, to the channel shown.
- **Linear / GitHub:** the issue title and body you approved, to the team or repository you set.
  Searches send your search words.
- **Gmail / Notion:** these run inside the separate Chrome the app launched, signed in as you.
- **Google Calendar** (run-from-source only): event reads, and the creates and moves you approve.

## What the app can do on screen

- **Dictation** types the words you just spoke into the focused window, using keystrokes.
- **Pointing** reads one window's controls through Windows UI Automation and draws a marker. It
  never clicks.
- **Gmail / Notion** automation happens only inside the agent's own Chrome profile. See
  [SECURITY.md](SECURITY.md) for the risk that comes with it.

The risk tiers and confirm gates that bound all of this are described in
[SECURITY.md](SECURITY.md).

## Deleting your data

Uninstalling removes the app. Your data folder stays, so a reinstall keeps your memory. To
remove it, use **Delete all my data** in the app's settings. That clears the memory database,
the action log, the logs, the stored keys and the agent's Chrome profile. Or delete
`%APPDATA%\voice-agent` yourself.
