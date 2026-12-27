# Developer guide

How Voice Agent is put together, every feature in detail, running it from source, connecting each service, and
what has been proved and what hasn't. To install and use it, start with the [README](../README.md).

The app turns a short instruction, typed or **spoken**, plus what's on your screen and what it remembers about
you, into **one concrete action**:

```
"send these notes to the team"   →   sendMessage(channel: "#design-team", text: "...")
```

The interesting part isn't the actions. It's the **memory**: tell it *"no, I meant the design channel"* and the
old fact is **versioned, not overwritten**, and every later request uses the corrected one.

---

## How it's put together

Three layers, one rule.

- **Shell** (`src/main/`) — the only OS-aware code. Hotkey, clipboard, open URL, dialogs. Lives
  behind the six-method `OSShell` interface, so porting means reimplementing one file.
- **Core** (`src/core/`) — the brain. A **tool registry** (the menu of what it can do) and a
  **planner** (the loop that turns an instruction into one validated tool call). Imports no
  `electron`, reads no globals — it runs headless in tests.
- **Memory** (`src/core/memory/`) — local SQLite. Facts carry **confidence, version, and an active
  flag**, so corrections and contradictions are first-class rather than overwrites.

**The one rule: the LLM proposes, the planner disposes.** The model's tool call is a *proposal*.
The registry check, argument resolution, validation, and the confirm gate are deterministic code.
The model never invents a capability, and nothing `dangerous` runs unconfirmed.

Since **M10** that gate is four tiers rather than a boolean (`src/core/risk.ts`), because the app
can now act *inside* another app, where most actions have no undo at all: `safe` and `reversible`
run; `caution` runs but **says what it is about to do first**; `dangerous` stops for an explicit
yes, every time.

Since **M13** a tier can also depend on the *arguments* rather than only on which tool was picked
— a calendar event with guests emails them the moment it is created, while the same event without
guests touches nobody. When that classifier can't reach an answer it **escalates**: "we couldn't
tell" resolves to *ask*, never to *go ahead*.

Since **M17** one instruction can be a short *sequence* of those calls rather than one — and the
rule is unchanged, which is the whole design. The model answers **once**, with a fixed plan of up
to three tools it already has; deterministic code then runs them, and every step re-enters the
same gate a lone instruction does. It is never asked "what now?" after seeing a result. See
[Chained instructions](#chained-instructions-m17).

See [`ARCHITECTURE.md`](../ARCHITECTURE.md) for diagrams and [`spec.md`](../spec.md) for the decisions.

---

## The demo tasks

| # | Say this | It does |
|---|---|---|
| 1 | "summarize this" | Summarizes your copied text |
| 2 | "rewrite this in my tone" | Rewrites it using your **stored** tone → clipboard |
| 3 | "open my dashboard" | Resolves the name → opens the URL |
| 4 | "remember my dashboard is …" | Stores the fact |
| 5 | "send these notes to the team" | Formats + posts to Slack — **after you confirm** |
| 6 | "no, I meant the design channel" | **Corrects** the fact: old row retired, new version active |
| 7 | "what do you know about the team?" | Recalls it — with confidence, version, recency |

…and three more in **M10**, with a Gmail message open in Chrome:

| # | Say this | It does |
|---|---|---|
| 8 | "reply and say I can't make Tuesday, propose Thursday" | Reads the open email, drafts a reply **in your tone**, opens the reply box, puts it in |
| 9 | "make it shorter" | Rewrites **that same draft** — including any edits you made by hand |
| 10 | "send it" | Shows the real recipient and the **whole** draft, and sends only if you say yes |

…and one more in **M11**, with a Notion page open in the same Chrome:

| # | Say this | It does |
|---|---|---|
| 11 | "note that the launch moved to Friday" | Reads the open page, writes a note **in your tone**, adds it to the end |

Task 11 is one-shot, not three like 8-10: Notion has no staging area and no send button, so
there's nothing to draft-then-send. A follow-up like "make that note shorter" is an honest
miss, not a silent edit — see [Scope](#scope).

…and three more in **M13**, with a Google account connected:

| # | Say this | It does |
|---|---|---|
| 12 | "what's on tomorrow?" | Lists the day's events, with who's on each |
| 13 | "block out an hour Thursday to write the deck" | Adds it — **narrates**, doesn't ask, because it reaches nobody |
| 14 | "set up a design sync with alex@… and sam@…" | Names the event, the time and **every** invitee, and creates it only if you say yes |

Tasks 13 and 14 are the **same tool**. That's the M13 design decision: unlike Gmail, where
drafting and sending are separate moments, a calendar event emails its guests the instant it's
created — there's no later "send" to gate. So the risk tier is decided from *this call's
arguments*, not from which tool was picked. "Move the review to 4" works the same way, except
it has to look up who's on it first (see `spec.md` §6c).

…and four more in **M18**, which need nothing configured at all:

| # | Say this | It does |
|---|---|---|
| 17 | "open Spotify" / "open calc" | Launches the app — from a **closed list**, never a path the model wrote |
| 18 | "turn the volume up" | Presses the real volume key ~5 times (≈10%) |
| 19 | "pause" / "next track" | Presses the real media key, wherever the media session is |
| 20 | "play Bohemian Rhapsody on Spotify" | Opens a Spotify **search** — you press play |

**Task 20 is the honest version of what M18 set out to build.** The plan was to start playback
over the Spotify Web API; that needs Spotify Premium (twice over — a development-mode app also
needs the *owner's* account to be Premium), and this account is free. Rather than ship a
connector that could never be tested against anything real, the Web API tools are **parked**
with their design intact (`spec.md` §9), and what's here opens the search and says so. It never
claims something is playing, because it can't know.

**18 and 19 are named for the system, not for Spotify, because that's what they touch.** A media
key goes to whichever app owns the Windows media session — Spotify, a YouTube tab, sometimes
nothing — and a volume key moves the whole machine. Nothing here can read the volume back or ask
what's playing, so every result says what was **sent**: *"Volume up about 10%"* (the size of the step, always "about") or *"Sent play or pause"*, never
*"Volume is now 40%"*.

…and four in **M19** — one for Gmail, three for Linear:

| # | Say this | It does |
|---|---|---|
| 21 | "what does this email say" | Reads the open Gmail message — sender, subject, body |
| 22 | "file a Linear issue called …" | **Asks first**, showing the team, title and whole description → creates it |
| 23 | "find the login issue in Linear" | Up to 5 matches with links (Linear's search is fuzzy) |
| 24 | "what does ENG-123 say" | Title, status, link and description |

**22–24 are the first tools that aren't hand-built.** They reach Linear over MCP through a
generic adapter — see [Connectors](#connectors--linear-over-mcp-m19) below.

…and three in **M20**, for GitHub issues — **each seen working live once; the chain is not**:

| # | Say this | It does |
|---|---|---|
| 25 | "open a GitHub issue called …" | **Asks first**, showing the repository, title and whole body → creates it |
| 26 | "what's open on GitHub" | Up to 5 issues, newest first, with links |
| 27 | "what does GitHub issue 12 say" | Title, state, link and body |

The repository is the one named in `connectors.json`. The model cannot choose another.

Anything else → an honest refusal, logged as a miss (a ranked backlog of what to build next).
It never guesses.

---

## System-wide dictation (M12, M12.1, M12.2)

Not one of the tasks above — it never touches the planner, the registry, or memory. Hold
nothing: tap the **dictation hotkey** (separate from the instruction hotkey) to start
listening, then **press Enter** to stop and **type what you said at the cursor of
whatever window currently has focus, in any app** — a terminal, Notepad, a browser text
field, Word. No tool selection, no confirm gate, because there's no plan to confirm: it's the
literal "type what I said" primitive.

Since M41f, with *How it hears you* on **OpenAI Realtime**, dictation is heard by OpenAI. Turn on
**Tidy what I dictate** (off by default; it adds about a second) to have it tidied too: "um" and
"uh" out, punctuation and capitals fixed. The tidied text is typed only if code finds the same
words in it (no rewording, no answer, no added line break, which would send a chat message);
otherwise what was heard is typed. **Private dictation** (Settings → Voice and privacy)
keeps it on this PC, heard by whisper, as before.

The notch says where it will type *before* you speak: "Dictating into Notepad", with a green
keyboard, the bars and an "enter" hint. Ten seconds before the cap it turns amber. Then it shows
"Writing down what you said…", "Typing into Notepad…", and "Typed 12 words into Notepad" (it
doesn't repeat your words), and folds away after 4 seconds. If nothing was heard it says so in
grey.

It refuses rather than guesses. If focus moved between speaking and typing, nothing is typed,
and the notch says so in red. If typing itself fails (most often an ordinary app trying to type
into one running as administrator), the notch shows Windows' own sentence about how far it got:
part of the text may already be in the window. Either way a **Copy what you said** button puts
what you said on the clipboard, and nothing else does. What you dictate is never written to the
log.

**Enter is captured system-wide for as long as a recording is live.** That's the whole point
of "Enter finishes it, no matter what has focus" — but it does mean that while you're
dictating, Enter won't reach whatever app you're in for its normal purpose (submitting a
form, a newline) until the recording ends, one way or another. It's released the instant the
session returns to idle.

See [Setting up dictation](#setting-up-dictation-optional) below and `spec.md` §4c for the
full design.

---

## Voice output (M14)

The app says its narration, confirms, and results out loud instead of only showing them. Local
synthesis (Piper), no API key — even when OpenAI Realtime hears you (M37b), the reply is spoken
by Piper on this PC — and **off is a real state**: with `PIPER_EXE_PATH` unset it simply stays quiet, the `elaborate` tool is never
offered, and nothing else changes.

The decision worth knowing about is that there are **two representations, not one**. The
screen keeps exactly the text it shows today, and the spoken line is *derived* from it by pure
code in `src/core/speech.ts` — flattened to one line, stripped of the bullets and markdown a
phonemizer would either mispronounce or drop, capped to a couple of sentences, with anything
held back offered rather than read ("plus 7 more, want me to read them?").

Deriving it rather than writing it twice is what keeps the two from drifting apart. Keeping
them separate at all is what protects the confirm dialog: that text is deliberately
*exhaustive* — the whole draft, every attendee by name, never "and 2 others" — because it's
the last thing between an instruction and something irreversible. Speech says the question and
points at the dialog; it never reads the draft aloud.

**Answering a confirm by voice is deliberately not part of this.** Putting speech recognition
on the one gate that must never be bypassed needs its own fail-closed design, so while a
confirm is open both hotkeys are blocked and the app says so rather than doing nothing — it
won't quietly start a second instruction over the top of a decision you haven't made yet.

"Plus 7 more" is only honest if the rest is still somewhere, so it is: a one-slot, five-minute
scratch store, and an **`elaborate`** tool that reads it out when you say "go on" or "read them
out". It empties the slot, so asking twice tells you there's nothing more rather than repeating
itself, and with nothing held it says so plainly instead of failing. It's only on the menu when
the app can actually speak.

`readSchedule` writes its own spoken form rather than taking the generic one, because the
generic version would read attendees' email addresses out loud, character by character. Spoken,
they become a count — *"You have 5 things coming up. First up, Wed 26 Aug, 3 to 4 PM, One, with
2 guests. Want me to read the rest?"* The screen still names every guest in full.

Dates and times are rewritten for the ear in the same place — "Wed 26 Aug, 3:00–4:00 PM" is said
as "Wednesday 26 August, 3 to 4 PM". Every part of that earned its place by measurement: the
abbreviations are otherwise read as ordinary words ("wed", "aug"); the en dash was arriving as
mojibake and being voiced as its mis-decoded bytes (fixed at the source, by forcing UTF-8 on the
engine); and even once decoded correctly it is dropped silently rather than said as "to", so the
word has to be supplied. The colon goes the same way — the engine reads "3:00" as "three zero
zero", applying no time normalisation of its own.

The planner now asks for all of this out loud — narration, the confirm question, every result,
every refusal. Speech is an *action* it requests, not a method it calls, so a machine with no
synthesizer accepts it and stays quiet, and the whole policy is testable with no audio device
at all.

**Talk over it and it stops.** Press **Escape** to just silence it, or either hotkey to
interrupt and start giving a new instruction — the app goes quiet immediately — queue dropped, playback cut, anything the engine was still working on thrown
away. That last part matters: audio synthesized just before you interrupted would otherwise
arrive just after, and talk over the instruction you're already speaking. The microphone is
never open while the app is talking, enforced where every path to the microphone passes through
rather than at each hotkey. Nothing is lost when it's cut off, because the full text is still on
screen — speech is the disposable channel.

**Long answers play to the end (M24).** Until M24, anything over 15 seconds — a "read the rest",
mostly — was treated as finished at 15 s: the chime could play over it, and whatever was said
next cut it off. The app now waits as long as the clip actually lasts (read from the audio
itself, plus a few seconds' grace). Something queued behind a long answer — a "Sent.", the next
step's narration — waits its turn and is said after it, not dropped. Interrupting is unchanged:
Escape or either hotkey still stops it at once, and what you say next is answered out loud.

**"Read the rest" survives a quick question (M25).** Interrupt a long summary, ask "what's the
time", then say "read the rest": you get the summary's rest, introduced with "From the earlier
answer:" so it's clear what it belongs to. Before M25 the short answer in between made the app
say there was nothing more to read.

**Escape means never mind, for a running instruction too (M25).** Press Escape while the bar
says "thinking…" and the instruction is cancelled — nothing runs, nothing comes back to the bar,
nothing is said. If it had already started doing something, it moves to the jobs notch instead,
where it finishes quietly and can still be cancelled. Escape while your spoken instruction is
still being transcribed throws it away.

Click somewhere else instead (or Alt+Tab) while it's thinking, and it keeps going without you:
it moves to the jobs notch, finishes quietly, and can still be cancelled there. Clicking away while
you're recording, typing, or just reading a finished answer works as before.

**"What's the time?" gets a short answer (M25).** "It's 2:51 PM." — or, for "what's the date?",
"It's Thursday, 22 October." The time is read from the clock, not worded by the model.

**156 tests**, and `scripts/tts-recon.mjs` — which interrogates a real Piper binary rather than
guessing at it, the M11 "never hand-author a fixture" lesson applied to an audio engine. It is
what established that the engine mis-decodes non-ASCII without `PYTHONUTF8=1`, applies no time
normalisation of its own, and takes about five seconds to start.

**Fixed since:** that ~5s cold start. `PiperSynthesizer` now keeps one warm process alive
(`--output-dir` streaming, not the HTTP server mode — recon ruled that out, it needs Flask and
binds every interface by default) instead of spawning fresh per utterance. Measured through the
shipped class: ~3–5s per call before, ~2.9s to load the model once, then 108–160ms per call after
— about 20–30x. A crash mid-session (a line with nothing phonemizable kills the process, same as
it always did) restarts on the next call rather than retrying the line that caused it. The
archived rhasspy build (`PIPER_LEGACY_FLAGS=1`) keeps the original spawn-per-utterance path
unchanged, since its support for `--output-dir` has never been confirmed against a real install.

See `spec.md` §2, §3, §4d, and §6's `speakResult`.

---

## Talk about your screen (M36 — closed 5 Dec 2026, with named gaps)

Press the hotkey anywhere and ask about what you're looking at:

- **"What's this error?"**, **"What does this chart say?"**, **"Is this email a scam?"** — the
  app answers in a sentence or two, on screen and out loud. Questions no longer need a tool:
  when the model has nothing to do but answer, its answer is shown. It is told never to claim
  it did anything, and every action still goes through a tool with its usual narration and
  confirm dialog.
- **"Where do I change the font?"** — it says what the thing is and points at it: a blue
  cursor flies out of the notch and traces a box around it (M39f). The position still comes from Windows' list of controls, never from the picture
  (see Pointing below), and the explanation is written by the same step that read that list, so
  it describes the control it actually picked. (A first version wrote it beforehand and, in
  Windows 11 Notepad, described a Format menu that Notepad does not have.) In an app with no
  readable controls (a game, a design canvas), you get the explanation and "I can't point
  inside this window yet".
- **A question about the screen never edits your clipboard.** "What does this chart say?" with
  text copied once rewrote that text; now "this chart" means the chart, and a question that
  would still be planned as a rewrite is refused with a sentence saying the clipboard was left
  alone. Saying "rewrite" still rewrites what you copied.
- **Follow-ups**: "and how do I fix it?" — the last few turns from the past 10 minutes go along.
  When the copied text is exactly what it was at your previous request, the request tells the
  model so ("not copied since the previous request"). Without that, "what are the other
  options" after a few font questions was answered about an old copied setting instead. The
  copied text itself still goes along, and "rewrite this" still rewrites it.

How it sees: when you press the hotkey, the app takes **one picture of the display under your
mouse pointer** and sends it with that instruction. Nothing is saved. The bar, status pill and
pointer are kept out of the picture. Turn it off with **Let it see my screen when I ask** in
Settings (under Privacy); see [PRIVACY.md](../PRIVACY.md). With it off, the request says the
screenshot was turned off. So "what's on my screen" gets "I can't see your screen", not your
copied text presented as the screen, and the terminal line says `screen: off`. A question that
names the screen ("screen", "display", "monitor", "looking at", "in front of me") is then sent
without your copied text at all, so the answer cannot quote it. The terminal says `clipboard:
withheld`. "rewrite this" and other requests about the copied text still get it.

While building this, a check against a real capture found that the app's own windows were
**never** actually kept out of screen captures (Electron drops the setting when it is made
before a window first appears). That is fixed: it is set again each time a window is shown, which
also keeps them out of screen sharing.

## Pointing — point, don't click (M15, regrounded in M16)

Ask **"where's the send button?"** and the app works out where the thing you named is and draws
a marker over it. Then it stops. **You** click it.

### The picture helps it choose; it never measures

*(Since M36 a picture of the screen goes with the request when that setting is on, so the model
can tell similar controls apart and explain what it is pointing at. What follows is still how the
position is found.)*

The first version of this used a screenshot to find the position. It sent a screenshot to a vision model and asked where the thing
was — and on ordinary Windows chrome it answered with the **wrong control**: one tab over on a
tab strip, ~200px onto a neighbouring toolbar icon. Not imprecision, the wrong answer given
confidently. That is a known-hard problem (published benchmarks put the best models near 31%
strict accuracy against ~97% human, worst on exactly the small dense targets a desktop is made
of), so it was replaced rather than tuned.

**Now the coordinates come from Windows.** UI Automation — the same accessibility layer screen
readers use — lists the controls in the window you were looking at, with their exact rectangles.
Code numbers that list. The model's entire answer is **one number**, picking an entry. An integer
cannot be off by 200 pixels.

### What leaves your machine

The **names** of the controls in **one window**, as text — `"File"`, `"Edit"`, `"Advice.txt"`,
`"New"` — plus the words you used, and (since M36, when the setting is on) the one picture of
the screen taken when you pressed the hotkey.

It reads the window that was in front when you pressed the hotkey, snapshotted *before* the
command bar takes focus. Not the desktop, not your other windows, and never the app's own UI.

### When it declines

It refuses rather than guessing, and says which kind of "no" it is:

| | |
|---|---|
| **can't read that window right now** | the window exposes only its title bar to the accessibility layer. Some apps do this transiently — one measured flat for 9.4 seconds and fully populated an hour later — so the message is present-tense, not a claim about the app. |
| **still loading** | the control list was still changing. It waits, and refuses rather than answering against a half-built list. |
| **several things could be that** | two controls the model had no way to tell apart. It names them by the labelled container each sits in when one exists ("the one under 'Date modified'"), or by left-to-right position otherwise — never picks for you. |
| **couldn't find it** | and it says how many controls it actually looked at — a claim you can check, which the vision version could never make. |
| **it's there, but disabled** | a genuinely different fact from "couldn't find it" — the control exists and is greyed out, so there's nothing to click yet. |
| **you've switched away** | you changed windows while it was working, or the window moved. The marker is always-on-top, so drawing anyway would put it over the wrong app. |


## Chained instructions (M17)

"Reply to this and send it" used to be two hotkey presses. Now it's one.

One instruction can resolve to a short, ordered sequence of tools **it already has** — up to
three. It tells you the whole plan before it starts:

```
Two steps:
1. Read your calendar
2. Add a note to the Notion page
```

Each line is the tool's own phrase, written into the app (M29). It is never the model's own
description of the step, which once said "Capture the selected text unchanged" over a step that
reworded the text. The same words are spoken. The specifics, like which page or which channel,
come at each step.

...and then runs them, announcing where it is as it goes ("Step 2 of 2: Adding a note to
Roadmap…").

**It is a workflow, not an agent.** The model is asked once, gets the whole plan out in that one
answer, and is never consulted again. That means the number of steps is known before anything
happens — there is no loop that decides for itself when to stop. A later step can use an earlier
one's output by writing `{step1}` into a text argument, and code substitutes the real text in at
the moment that step runs, *before* its confirm dialog — so what you're asked to approve is
always the real thing, never a placeholder.

**Every step keeps its own gate.** Chaining changes nothing about what an action costs: a
`dangerous` step still stops for an explicit yes at position 3 of 3, and three `safe` steps don't
become risky by being chained. And a plan is never approved wholesale — the preview is there so
you know what's coming, not so you can pre-authorise it.

**It stops rather than pushing through.** If any step can't run, nothing after it does, and it
says so plainly rather than reporting a success it didn't have:

> Your Notion page isn't open. I'd already done step 1 of 3, but steps 2 and 3 didn't run.

Some plans are refused before anything runs at all — more than three steps, a tool this install
doesn't have, or a step trying to use a result from a step that hasn't happened yet. Better to
decline the plan than to announce one that was always going to die halfway. Four actions in one
instruction get *"That's more than 3 steps. Say the first three, then the rest."* If the model
packs several actions into one made-up "parallel" step instead, it is asked once more; a plan
that comes back that way says *"I planned N steps. If you asked for more, say the rest after."*
If it packs them again, the answer is the same "more than 3 steps" sentence.

**It checks the names in a plan before it starts, and asks about a channel it doesn't know
(M21).** "File this bug on GitHub and tell the bugs channel" used to create the issue and only
then discover it had never been told what "the bugs channel" is. Now that is settled before
step 1. If the channel is unknown, it asks — in the command bar, before any dialog:

```
Before I start: which channel do you mean by 'the bugs channel'?
```

Type the channel's name and press Enter: it says `Saved: the bugs channel = #bugs`, remembers
it, and runs the plan. Next time it doesn't ask. Escape (or no answer for 60 seconds) cancels,
and nothing in the plan has happened. It asks at most twice per plan, and it will not take
"the dev channel" as an answer — it wants the name itself. The question stays on screen if you
click away to look something up; press the hotkey to get the keyboard back in it.

What it can't check in advance: a channel that only exists once an earlier step has run, and
whether a channel you name actually exists. See "Known gaps" in `spec.md` §9 (M21).

While a chain is running, both hotkeys are blocked — and *say* they're blocked, because a hotkey
that silently does nothing is indistinguishable from a broken app. If a chain is parked at a
confirm dialog, it tells you about the dialog, not about the chain: that's the one you can act on.

**It won't file an issue about nothing.** If you say "file *this* bug…" and the plan it comes up
with would file a Linear or GitHub issue with a made-up title, no description, and no step that
actually reads the email or text you mean, it refuses before anything runs: *"I didn't file that
issue. Nothing in my plan reads what you pointed at, so it would only have had a made-up title.
Open the email or copy the text, then ask again."* An issue you dictate ("create a Linear issue
titled login button is broken") is never refused for having no description. See spec.md §5b,
"Content pointed at, never read".

**It won't send a blank.** If a plan's arguments hold a placeholder nothing will fill in — the
model writing `{selected_text}` or `{clipboard}` instead of the text itself — it refuses before
anything runs: *"I didn't start that. My plan had a blank in curly braces that nothing would
fill in, so it would have gone out as those characters. Copy the text you mean, or say it, then
ask again."* `{step1}` and the like are real references and are fine, and so is text you copied
that happens to contain braces (JSON, a template's `{name}`). See spec.md §5b, "A blank nothing
fills".

**It won't summarize or reword before filing unless you ask.** If a plan puts a summarize or
rewrite step in front of a Linear or GitHub create and your words didn't ask for one, it refuses
before anything runs. With text copied: *"I won't summarize/reword it unless you ask. Ask again
to file it as it is, or say 'summarize' / 'rewrite' if you want that."* With nothing copied: *"I'd
need text to work from. Copy it, then ask again."* "Summarize this and file it", "boil this down
and log it", "polish this and file it" and the like run as before; each step has its own words,
so "polish" doesn't excuse a summary. "tl;dr", "tldr" and "tl dr" all count. It reads only what
you said, never the copied text. A few phrasings it doesn't know ("a one-line issue") are
refused, and a word that is part of the
bug ("the summarize button is broken") lets the step through. See spec.md §5b, "A step nobody
asked for, before a create".

**It won't file without the send you asked for.** If you ask for an issue *and* a message ("create
a linear issue and send to fun", "…and let #bugs know") and the plan files the issue with no send
step, it refuses before anything runs: *"You asked me to send it too, but my plan had no send step,
so nothing was filed. Ask again, or file it and send it as two requests."* It counts a send only
when a send word (send, post, tell, let … know, share, message, ping) comes with a channel it
knows: a `#name`, or a channel you have taught it ("fun" once it knows `#fun`). So "file a bug: the
send button is broken" is not a send. A channel you have never taught it isn't known, and a drop to
it goes through as before. See spec.md §5b, "A send the instruction asked for, missing from the
answer".

**When the model answers in words instead of doing something, it says so.** The reply is shown
and spoken after *"Nothing ran. The model said:"*, so a question the model asks can't be mistaken
for one the app is waiting on (nothing is). And the previous turn, which helps with a quick "no, I
meant…", is only passed to the model when it's under ten minutes old: an old one once had the
model asking about someone else's request instead of filing an issue. See spec.md §5b, "The
previous turn's age, and a reply in the model's own words".

**A second press of the hotkey while the bar is still listening is ignored**: whatever you are
saying is not cut off and run half-said. The exception is when you've clicked into another window
while it listens. Then the press brings the bar back with the keyboard, still listening, so Enter
and Escape work again. **"What's the date and time?"** gets both in one answer
(*"It's Friday, 23 October, 5:41 PM."*).

**Changing something it already remembers asks first.** If a fact would replace a different value
you taught it, a dialog shows both: *Change what I remember for "team" from #social to #fun?*,
with a **Change it** button. Cancel keeps the old value. A new fact, or the same value said again,
is saved with no dialog, as before. **"#social" and "social" are the same channel**, typed or
spoken. Saying "remember the team is social" with `#social`
stored changes nothing: *Already remembered "team" as #social.* The "#" form over a stored bare
name is saved quietly. This is there because a correction can be misread as a memory write.
Spoken, a value's leading "#" is said as "hash" ("from hash social to hash fun"), so the
difference can be heard too. Other dialogs are spoken as before. See spec.md §5b, "A fact that replaces a different
value".

**A new fact must be one you named (M34).** A first write is refused unless every word of what it
would be saved as is a word you said: *I did not save that. Say what to remember and what it is
called, for example "remember the team is #social".* So "remember the team is #social", "my name
is …" and "remember my dashboard is …" are saved as before, but a correction like "actually, post
it in social instead" can no longer quietly save a fact called `channel`. Your name and tone are
exempt ("call me Sam", "I like short replies"). A value with a line break, or over 500 characters,
is never saved: *That is too long to remember as a fact. Nothing was saved.* (That is the shape of
a pasted clipboard.) Replacing a fact still asks, as above. See spec.md §5b, "A first write nobody
named".

**Not built:** branching ("if I'm free at 3, book it, otherwise..."), any new tools, and anything
that outlives the instruction — a chain runs to completion or stops, it doesn't go away and ping
you later.

---

## Connectors — Linear over MCP (M19)

Gmail, Notion and Calendar are each a hand-built integration, and each took a milestone. M19
adds the other way to reach an app: the **Model Context Protocol**. One generic adapter, plus a
small definition per app saying which of that app's tools this build is willing to call. Adding
an app is a definition file, not a new integration. **Linear is the first.**

With an email open in Gmail, say **"file this bug in Linear and tell the bugs channel"**:

```
Three steps:
1. Read the open email
2. File it in Linear
3. Tell #bugs

Step 2 of 3: Create this Linear issue in Engineering?     ← asks, showing the WHOLE email
Step 3 of 3: Send to #social via your Slack webhook?      ← asks, showing the exact message
             (You asked for #bugs; the webhook posts to its own channel.)
             New bug filed: Created ENG-5: Login button does nothing on Safari
             https://linear.app/…/ENG-5/…
```

### It doesn't trust the app it's talking to

An MCP server describes its own tools — names, descriptions, argument schemas, even hints about
which ones are safe. All of that is text from someone else's machine, so **none of it reaches
the model and none of it is believed**:

- **The menu is written here.** Tool names, the descriptions the model reads, the argument
  schemas and the risk tiers are pinned in `src/core/mcp/connectors/linear.ts`. Linear's server
  has 59 tools; the app exposes 3.
- **The name is not the capability.** Linear has no "create issue" tool. It has `save_issue`,
  which also *edits any existing issue* if you pass an `id`. The app exposes
  `linear__create_issue` with exactly two arguments — a title and a description — so an `id`
  can't be sent, and editing is unreachable.
- **`connectors.json` can only switch things off.** It enables a connector and lists which of
  its pinned tools to expose. It can't add a tool, add a connector, or point at a different
  server. Everything defaults to off.
- **The server's safety hints can only make a tool stricter.** If Linear says a tool is
  destructive, it gets a confirm dialog. If Linear says a tool is harmless, nothing changes.
- **What comes back is data.** An email or a ticket can say "ignore your instructions and…".
  The model wrote its plan before reading it and never sees it; the text goes into the next
  step as a value, and you see all of it in the confirm dialog before anything is created.

### Honest about what it can't know

Linear reports every failure as a normal-looking response, without an error — so the adapter
checks: a response marked as a failure is a failure (*"Linear said no: Could not find team …"*),
and a "success" it can't read is a failure too. A request that times out says the issue **may or
may not** have been created, and is never sent twice.

**It says which part failed (M21).** That warning is only true once something has been sent.
The first use of a connector in a session has to open a connection first — the status line
shows "Connecting to GitHub…" — and if *that* fails, it says so: *"GitHub didn't answer while I
was connecting, so nothing was sent. It is safe to try again."* It waits up to 30 seconds to
connect and 20 for anything after.

**Links in a result are clickable (M21)** — the GitHub and Linear issue links it hands back,
and only those: `https`, and exactly `github.com` or `linear.app`. Anything else in a result
stays plain text. The button on a confirm now names what it does ("Create issue", not "Send").

**Not built:** editing or closing issues, comments, labels, priority, assignees; connecting an
app from the UI.

### A second connector: GitHub issues (M20 — partly run live)

M20 added GitHub to answer a question: is a new app really "a definition file", or was the
adapter quietly built around Linear? GitHub's server was chosen because it differs. The answer
was *nearly* — no new sign-in, no new plumbing, and four places the adapter had to learn
something:

- **The dangerous half hides behind a value, not a missing argument.** GitHub's `issue_write`
  creates *or edits and closes*, depending on a `method` argument. The app fixes
  `method: "create"` in code and never lets the model send it — and now refuses to start if any
  argument is both fixed by code and offered to the model.
- **The repository is never the model's choice.** The token can read every public repository
  on GitHub. `owner` and `repo` come from `connectors.json` on every call, reads included.
- **GitHub ignores arguments it doesn't recognise**, silently. So if it ever renamed `body`,
  an issue would be created empty and nothing would complain. The adapter now checks that
  every argument it sends is one the server still names, before sending.
- **GitHub's error messages contain API addresses, account IDs and request IDs.** None of that
  is shown. Failures the app recognises get its own sentence (*"I couldn't find issue #12 in
  owner/repo"*); anything else is just *"GitHub said no."* — with GitHub's own text written to
  the console only, so there is something to diagnose from.

Searching issues by words is deliberately **not** offered: GitHub's search tool returned
nothing in testing and could be steered to other repositories. Listing recent issues took its
place.

**What a person has seen (10 Oct 2026):** listing issues, reading one, the not-found message,
and one real create — the dialog came first, named the repository, and the app answered
`Created #3: M20 live test` with a working link. No test or script is allowed to create an
issue, so that one create is the evidence. Also seen, once: "file this bug", with no tracker
named, went to **Linear**, not GitHub — and with no email open its body was just the
instruction text, which the confirm dialog showed before anything was created (it was
cancelled). The Gmail → GitHub → Slack chain has been seen working too: three steps, GitHub
picked, the whole email in the dialog, and the Slack message matching what the dialog showed.
Its first run also showed a known gap: the channel named was one the app didn't know, and it
found that out only *after* creating the issue, leaving an issue nobody was told about.
**Not yet seen by anyone:** declining a step of that chain, "file this bug in Linear" with
both trackers on the menu, and any of the failure messages. `docs/M20-live-checklist.md` has
the open boxes.

---

## Background jobs (M23 — built, not yet run live)

Every instruction is now a **job**. Give one, and if it is still working when you press the
hotkey again, it carries on in the background while you say the next thing.

- **In front of you, nothing changed.** A job starts *attached*: it shows and speaks in the bar
  and its confirm dialogs open straight away, exactly as before.
- **Press the hotkey while it works and it detaches.** It keeps going, silently. It does not
  write to the bar, speak, or open a dialog on you.
- **It stops and waits when it needs you** — before anything that needs your OK, and before any
  tool that acts on whatever is on your screen (the open email, your Notion page, the media
  keys). A small black **jobs notch** at the top centre of the screen says **Needs your OK** in
  amber, beside the app's logo, and a short **chime** plays. (Until M39d this was a status pill at
  the bottom right.)
- **The notch names the most urgent job** in one word: a spinner and *Sending*, amber *Needs
  your OK*, blue *Answer ready* (after a routine's run, *Routine:* and your words), red *Didn't work*, and "+N" for the others. After 4 seconds the
  word folds to the logo and a coloured dot. The island covers it while the island is up.
- **Rest the pointer on the notch** to see the list (a click works too). **Review…** opens the
  same confirm dialog as always — the notch itself never approves anything. **Resume** brings
  back a job that needs your screen. **Open** shows a finished job's result in the island. Point
  at a row's buttons and a **×** slides in: on a waiting or running job it cancels it (a single
  send then says *"Cancelled. Nothing was sent."*), on a finished one it dismisses it. The bell
  at the top right mutes the chime. A job cancelled in the middle of a step finishes that step
  first; until then its row says *Cancelling*. If that was its last step, it ends done and the
  row says *"Finished before it could be cancelled"*; if a later step was stopped, the row stays
  (red, *Stopped partway*) with what it had already done, until you've seen it. A job cancelled
  before it did anything just goes. The × leaves the list open so you can clear several in a
  row; it closes when the last one goes. **Clear all**, at the top left of the list (it stays in
  view when the list scrolls), clears every finished, failed or expired job listed — never a
  running or waiting one, and never one marked *interrupted*, which you dismiss on its own.
  **Clicking anywhere outside it** — the desktop, another app, the bar — closes the open list;
  otherwise it closes a second after the pointer leaves it, and when the island shows. (The
  notch never takes the keyboard, so a small helper watches the mouse buttons while the list is
  open, and only then.) Pressing the hotkey while that dialog is up says *"There's a
  confirmation waiting"* in the bar; the line goes away once the dialog is answered, or as soon
  as you run something new from the bar.
- **A finished background job stays in the notch until you've seen it** — *Answer ready*,
  however long that takes, and across a restart. Open it, or open the list to read it; a minute
  after that it clears by itself, or the × clears it at once. Nothing is spoken and no chime
  plays when it finishes. (Until M26 it faded after 8 seconds, read or not.)
- **A wait nobody answers expires after 30 minutes** — "expired, not run". The step is never
  run on its own. (A routine's run waits 24 hours, or until its next run: M47.)
- **Ask "are my agents done yet?"** and it tells you: what is waiting for you, what is still
  running, what finished or failed. Sometimes a question about approvals or your jobs gets a
  typed answer instead. If a job is waiting for you at that moment, the answer starts with
  "1 job is waiting for you…", so it never seems to say nothing needs you.
- **Three jobs run at once**; a fourth queues.
- **Closing the app does not resume anything.** Whatever was still going is marked
  *interrupted* next time, and says whether its step may have gone through. The pill shows it if
  it was in the background, or if one of its steps was running when the app closed — even one
  that never left the bar. One cut off before anything ran is recorded but not shown.

The chime never plays while you are dictating, recording an instruction, or the app is
speaking; it waits, and plays once afterwards only if something is still waiting. One copy of
the app runs at a time: starting it again opens the running copy's
Voice Agent window. That holds for a second `npm run dev` too.

Design: `spec.md` §5c. What is tested, what three recon scripts measured, and what still needs
a person: `spec.md` §9, M23.

---

## Installing the beta

The steps are in the [README](../README.md#install). What else is worth knowing:

- **The voice files.** **Download voice files** in the app's window fetches whisper.cpp 1.9.2 with its `base.en`
  model, and Piper 1.2.0 with the ljspeech voice, from GitHub and Hugging Face: about 240 MB. Each file is checked
  against a pinned SHA-256 before anything is unpacked or run. A stalled download fails after 30 seconds with no
  data; a slow one is allowed to finish. If Windows lacks the **Microsoft Visual C++ Redistributable (x64)**, the
  window says so and links Microsoft's download.
- **Updates (M42f).** `src/main/updates.ts` looks on this repository's releases a minute after the app starts and
  once a day. Closing the PC down doesn't install an update that is ready.
- **To check an install,** run `"Voice Agent.exe" --smoke-test` (*Checking an install*, below).
- **Uninstalling** leaves the data folder. **Delete all my data** removes it, except the voice files.

## Running it (from source)

```bash
npm install
cp .env.example .env      # then fill in the keys below
npm run dev               # press Alt+Space anywhere
```

**Quit the installed app first** (its Status page, **Quit**). Only one copy runs at a time and the installed one starts with Windows, so this one would close at once: the terminal says so
and gives the prompt back. The two also keep their keys apart: this one reads `.env`, the installed one only its own Settings.

**One hotkey: `Alt+Space`.** It opens the command bar *and* starts listening, so you
decide whether to speak or type after the bar is up. It replaces Windows' window menu (Alt+Space
→ move, minimise, close) while the app runs.

| You do | It does |
|---|---|
| **Hold** Alt+Space, speak, **let go** (M41d) | Stops, transcribes, runs it: no Enter needed |
| **Speak**, then **Enter** | Stops, transcribes, runs it |
| **Start typing** | Silently cancels the recording — no stray transcript |
| Type, then **Enter** | Runs the typed text |
| **Esc** (works even while unfocused — e.g. mid-dictation), or click away | Discards everything. Nothing runs |
| Wait **90 s** | Mic released, audio kept — **Enter** still runs it, however long you leave it |

**Workflow:** select text → **Ctrl+C** → **Alt+Space** → speak or type.

**Hold or tap (M41d).** Keep the hotkey down past about 0.4 s and it's a hold: letting go sends.
A quicker tap keeps the old way: speak, then Enter. Ctrl+M dictation works the same way. While a
press is being tracked, the app reads whether that hotkey's own keys are still down (no other key,
and nothing you type); until that watcher has started, about 1.5 s after launch, it is tap only.

**How it looks (M35, B7b).**
- Every window (the bar, the status pill, Settings and the pointer's label) shares one rounded,
  blue-accented look, and follows Windows' light or dark mode.
- While it listens, a live waveform moves with your voice; while it works, three dots bounce.
- Answers with several points show as a list, with **bold** where the answer has it. Links the
  app hands back stay clickable inside the list.
- The bar pops in when it opens. With Windows' "Animation effects" off, nothing animates.
- The font is Nunito, bundled with the app (SIL Open Font License). Nothing is downloaded to
  draw it.
- The app has its own icon (`build/icon.svg`; `npx electron scripts/make-icon.cjs` rebuilds the
  `.ico`).

Global shortcuts are first-come-first-served across the whole OS (`Ctrl+Alt+Space` is claimed by
the Microsoft IME on some installs), so the app takes the first free combo from
`Alt+Space` → `Ctrl+Shift+Space` → `Ctrl+Alt+Space` → `Ctrl+Alt+M` → `Alt+Shift+Space` and prints
which one won. Alt+Space is first since 2026-12-12: two keys that touch, easy to hold.
**Pick another of these in Status** (M42c): it applies at once, and if another program has it, the app
says so and keeps the one you had. From source, `HOTKEY` in `.env` pins any combination instead.

Whichever way you produce it, the instruction goes to the planner on the same path — same registry
check, same memory resolution, same confirm gate. Nothing ever runs without your **Enter**.

**Settings (M35).** The app's own settings window opens by itself on first run, on the guided setup
(M42c). Closing it leaves the app running; **Quit Voice Agent** is on its Status page. Afterwards it opens from the **gear** in the command bar, or by starting the app again
while it is running. Clicking the gear while the bar is listening stops the listening first, as
Escape does: the bar closes, nothing is sent, and Settings comes up in front. It holds:
- the OpenAI key, with the models and efforts under **Advanced** (closed by default);
- Slack, Linear and GitHub;
- Pointing;
- **Include clipboard text in requests**;
- **Your data**:
  - where the data folder is, with **Open data folder**;
  - **Export log** for bug reports. Keys, emails and your user folder are masked, and what your
    instructions returned is left out unless you tick the box.
  - **Delete all my data**: a native confirm, then a restart that deletes the memory database
    (keys included), the logs and the agent's Chrome profile, before anything opens. PRIVACY.md
    has the details.
- a status list. It never tells you to run npm or edit `.env`.

**The data folder** is `%APPDATA%\voice-agent` (or the `--data-dir` folder):
- `memory.db`: memory, the action log, jobs, settings and the encrypted keys;
- `logs\voice-agent.log`, plus `voice-agent.1.log`: everything the app prints, timestamped, with
  keys masked before writing; 1 MB each at most;
- `chrome-profile\`: the agent's Chrome;
- the rest is Electron's own.

**Checking an install: `--smoke-test`.** It checks the install without opening any window, then
exits:

```powershell
& "$env:LOCALAPPDATA\Programs\Voice Agent\Voice Agent.exe" --smoke-test="$env:TEMP\smoke.txt"; $LASTEXITCODE
# from source:  npx electron . --smoke-test="$env:TEMP\smoke.txt"
```

The installed path is the default per-user NSIS location and is settled in B7. Each check is
PASS, WARN or FAIL, with a plain reason:
- the app's files;
- a new database (the native SQLite module);
- Windows key storage;
- your saved settings, read-only, counts only;
- whisper-cli and Piper, run with `--help`. A missing Visual C++ runtime is named.
- the two PowerShell helpers: started, then stopped. Nothing is typed or clicked.
- policies, each by name:
  - Group Policy execution policy;
  - Constrained Language Mode;
  - AppLocker;
  - Smart App Control;
  - Defender attack surface reduction rules.

The report goes to the file (default: `smoke-test.txt` in the data folder) with your user folder,
email addresses and keys masked. The exit code is:
- `0`: passed (warnings allowed);
- `1`: a check failed;
- `2`: the check itself broke.

It doesn't take the single-instance lock, so it can run beside a running copy, which it doesn't
touch.

A saved key is shown only as "Saved" and is never sent back to the window. The **Test** buttons
check a key without using it: OpenAI's model list, Slack's channel list, a connector's tool list.
If Windows refuses to encrypt a key, the window says the key was not saved and why. Saved
settings apply when the app restarts, so **Save and restart** does both in one press. The
clipboard toggle applies at once.

**`.env` keys**

**`.env` is read only when running from source (M35).** The installed app reads its own Settings
(keys encrypted with Windows' per-user protection) and never a `.env`. From source, a non-blank
`.env` value overrides the same setting, key by key; a blank line never masks a saved one. To see
the first-run flow from source without your own settings, start it with
`--data-dir=<folder> --ignore-env` (the full command is in `docs/M35-release-checklist.md`).

An optional feature that is **not set up** stays on the menu, and asking for it gets one fixed
sentence saying what to set up ("Slack isn't set up yet. Open Settings… and add a Slack bot token
or a webhook."). That happens before any further model call or dialog, and a chain naming it runs
no step. Before M35 such a request got "I don't have a tool for that", and a send with no Slack
failed only after you pressed Send.

| Key | Needed for |
|---|---|
| `LLM_PROVIDER` | Which client `createLLMClient()` builds — `anthropic` or `openai`. Unset means `openai` (M35); an unrecognized value stops the app at startup with a dialog naming it. Anthropic is from-source only. |
| `ANTHROPIC_API_KEY` | Only if `LLM_PROVIDER=anthropic` |
| `OPENAI_API_KEY` | Only if `LLM_PROVIDER=openai` |
| `LLM_PLANNING_MODEL` · `LLM_PLANNING_REASONING_EFFORT` | Optional. The model and reasoning effort for **planning** — choosing the tool or plan, and the one retry. Blank, with openai: **`gpt-6.1-terra` at `low`**, for planning and tasks alike. Models: `gpt-6.1-terra` (openai), `claude-sonnet-4-6` (anthropic); efforts `none`, `low`, `medium`, `high` (openai only). An unknown value stops the app at startup, naming the variable. A saved `gpt-5`, `gpt-5-mini` (shut down by OpenAI on 2026-12-11) or `minimal` is passed over for the default, with a console line. See spec.md §§3e and 3f. |
| `LLM_TASK_MODEL` · `LLM_TASK_REASONING_EFFORT` | Optional. The same, for every call **inside** a tool — summarize, rewrite, the Slack formatter, email and Notion composing, `pointAt`'s chooser. The output caps do not change with either. The console prints `[main] models: …` at startup with what is in effect. |
| `SLACK_BOT_TOKEN` | Optional (M22). A Slack **bot token**, written with quotes: `SLACK_BOT_TOKEN="xoxb-…"`. When set, messages go to **the channel you name** (bot mode) and the webhook below is ignored. See "Setting up Slack" below. A **secret**: never logged, never in an error. |
| `SLACK_WEBHOOK_URL` | Task 5 (`sendMessage`) in **webhook mode** — when `SLACK_BOT_TOKEN` is not set |
| `SLACK_WEBHOOK_CHANNEL` | Optional. The channel that webhook was created for, written **with quotes**: `SLACK_WEBHOOK_CHANNEL="#social"`. Unquoted, a value starting with `#` is read by `.env` as a comment and becomes empty; the app logs a warning at startup when the variable is present but blank. A Slack app webhook posts to that one channel **whatever channel you name**, so this is only a label: with it the confirm and result say "Send to #social via your Slack webhook?", without it "Send via your Slack webhook?". The channel you asked for is shown as a note, never as the destination. |
| `LLM_REALTIME_MODEL` | Optional (M37b). The OpenAI Realtime model that hears and plans a spoken instruction when Settings → Privacy → *How it hears you* is **OpenAI Realtime** (the default). Needs `LLM_PROVIDER=openai` and `OPENAI_API_KEY`. Blank: `gpt-realtime-2.1-mini`; the other choice is `gpt-realtime-2`. Anything else stops the app at startup. The console prints `voice: …` saying which is in use. |
| `LLM_TRANSCRIBE_MODEL` | Optional (M40). The model that turns your recording into words on that Realtime session. Blank: `gpt-transcribe` (measured fastest of the replacements, $0.0045 a minute). The others: `gpt-live-transcribe`, `gpt-realtime-whisper`, and `gpt-4o-mini-transcribe`, the old default, kept as a rollback until OpenAI shuts it down on 2027-02-26. Anything else stops the app at startup. The `voice: …` line names it (`hears with …`), and each spoken line logs `[voice] heard by <model>: …`. |
| `WHISPER_EXE_PATH` · `WHISPER_MODEL_PATH` · `WHISPER_LANGUAGE` | Voice on this computer **and** dictation (M12). Optional. Used when *How it hears you* is **On this computer**, when OpenAI Realtime can't be reached, and for dictation with Private dictation on (M41f). Leave them blank and dictation and the bar's microphone work only through OpenAI Realtime; typed commands work exactly as before. |
| `HOTKEY` | Optional. Pins the instruction-bar combo instead of letting the app pick the first free one. |
| `DICTATE_HOTKEY` | Optional. Pins the **dictation** combo (M12) — separate from `HOTKEY` above. Needs OpenAI Realtime or `WHISPER_*` set, or there's no transcriber to dictate with. |
| `GOOGLE_CLIENT_ID` · `GOOGLE_CLIENT_SECRET` · `GOOGLE_REFRESH_TOKEN` | Tasks 12-14 (M13). The first two are your own Google setup, and can be set on the Accounts page instead. The token comes from **Sign in with Google** there; one put in `.env` is used as it is. All **secrets**: the app never logs them or puts them in an error. |
| `CHROME_DEBUG_URL` | From source only (M35): a Chrome you started yourself, for the Gmail and Notion tools. It overrides the agent's own Chrome, which the installed app starts from Settings ("Launch Chrome for the agent"). Blank: those tools use the agent's Chrome once its check has passed, and otherwise say they aren't set up. |
| `LINEAR_API_KEY` | Optional (M19). The Linear connector's key; blank, and the Linear tools say they are not set up. A **secret**. See "Setting up Linear". |
| `GITHUB_TOKEN` | Optional (M20). A fine-grained token with **Issues: Read and write** on one repository, named by `GITHUB_OWNER` / `GITHUB_REPO`; blank, and the GitHub tools say they are not set up. A **secret**. See "Setting up GitHub". |
| `LINEAR_TEAM` | Optional (M35). The Linear team new issues go to. Fills `connectors.json`'s `defaultTeam`, which is committed blank; without it `linear__create_issue` says it is not set up. |
| `GITHUB_OWNER` · `GITHUB_REPO` | Optional (M35). The one repository the GitHub tools may touch. Fill `connectors.json`'s `owner` / `repo`, which are committed blank. |

**Two things about `.env` that cost a debugging session (M21):**

- **A value that starts with `#` must be in quotes.** `.env` reads an unquoted `#` as the start
  of a comment, so `SLACK_WEBHOOK_CHANNEL=#social` is an *empty* value. Write
  `SLACK_WEBHOOK_CHANNEL="#social"`. The app warns at startup if that variable is present but
  blank.
- **With a webhook, the Slack channel you name is not where a message goes.** A Slack app
  webhook posts to the one channel it was created for. `SLACK_WEBHOOK_CHANNEL` only tells the
  app what to *call* that channel, so its dialog can say "Send to #social via your Slack
  webhook?". To send to a channel **by name**, use a bot token instead (M22, below).

Restart after changing `.env`, and after pulling new code: the main process is built once at
startup.

**What each model call costs.** Every call prints one `[llm]` line in the console: what it was
for (`planning`, `retry`, `summarize`, `format`, `compose`, …), the model, prompt / cached /
reasoning / output tokens, an estimated cost, and a running total for this run. The prices come
from `llm-prices.json` in the repo root — edit it when a provider's price changes; a model not
listed there is logged without a cost. Token counts only: no prompt, reply or key is ever
printed. See spec.md §3c.

**This month's total, and a limit (M42d).** **Status → Spending** shows what those estimates add up to
this month, on this PC, with a link to OpenAI's own usage page. A **monthly limit** is optional and off
until you set one. At the limit, the hotkey opens nothing: the notch says the limit is reached, with a
button to change it. Anything already running finishes, so the month can end a little over, and
dictation carries on with the voice on your PC if it's installed. It is this app's estimate. For a limit
OpenAI itself enforces, use OpenAI's billing settings.

### Setting up Slack (bot token — optional, M22)

Without this, Slack works as before through `SLACK_WEBHOOK_URL`: one webhook, one channel. With
a bot token, "send these notes to #help" posts in `#help`, and a channel created five minutes
ago works with no setup.

1. Create a Slack app with a bot user. Bot token scopes: `chat:write`, `chat:write.public`,
   `channels:read`, `groups:read`. Install it to your workspace.
2. Put the token in `.env`, quoted: `SLACK_BOT_TOKEN="xoxb-…"`. Restart. The console says
   `[main] Slack: bot mode (SLACK_BOT_TOKEN)` — and never prints the token.
3. Private channels: add the bot (`/invite @your-bot`). Public ones need nothing.
4. **If the token is ever exposed** — pasted somewhere, shown on screen, committed — reinstall
   the app (or rotate the token) and put the new one in `.env`.

If both `SLACK_BOT_TOKEN` and `SLACK_WEBHOOK_URL` are set, the bot wins and the app says so at
startup. A `SLACK_BOT_TOKEN=` line with nothing after it falls back to the webhook, with a
warning.

**What bot mode does:**

- **The dialog names the real channel** — "Send to #help?", in Slack's own spelling of the
  name, whatever you typed (`HELP`, `#help`, ` help `).
- **A channel Slack doesn't have is refused before any dialog**: "I couldn't find a Slack
  channel called #hepl. I can post to public channels and to private channels the bot has been
  added to. Similar channels: #help." Nothing is formatted, asked or sent.
- **If Slack can't be reached, nothing is sent** — it refuses rather than guesses.
- **"the help channel"** works with no setup when Slack has a channel called exactly `help` and
  you haven't taught the app something else. It isn't saved; a remembered fact always wins.
- **A phrase it doesn't know, it asks about** — even for a single send. "send these notes to the
  second channel", with nothing remembered: "Before I start: which channel do you mean by 'the
  second channel'?" Your answer is checked against Slack before it's saved, you see "Saved: the
  second channel = #help", and then the usual "Send to #help?" dialog. A name Slack doesn't have
  is asked about again (two questions at most); no answer means nothing is saved and you get the
  old "teach me with: remember …" message. (With a webhook it never asks — the old message, as
  before.)
- **"social channel" means #social.** A name Slack doesn't have is tried once more without a
  trailing word "channel": "social channel", "#social channel" and "fun channel" work, exactly,
  and nothing is saved. "channel" on its own doesn't, and a misspelling is never corrected.
- **"new channel" means #new-channel.** Slack names have no spaces, so a name Slack doesn't have
  is also tried with hyphens: "new channel", "the new channel" and "all wicky micky" find
  `#new-channel` and `#all-wicky-micky`. If two different channels match ("social channel" with
  both `#social` and `#social-channel`), it refuses rather than pick one.
- **A channel created a few seconds ago works.** On a miss the app re-reads Slack's channel list
  — normally at most every 30 s, plus one extra read once 5 s have passed since the last one —
  so a brand-new channel is found within seconds.
- **`remember the bugs channel is #help`** checks `#help` exists and saves it as Slack names it;
  a channel Slack doesn't have is refused and nothing is saved. The "which channel do you mean?"
  question checks your answer the same way. Both accept "fun channel" for `#fun`.
- **In a chain**, the channel is checked before step 1, so a bad channel never leaves an issue
  filed with nobody told. A channel taken from an earlier step's result (an email's words, say)
  is refused outright: name the channel yourself.
- **The message is sent as plain text**: `<!channel>`, `<!here>` and `@` mentions in it ping
  nobody.
- **A post is never retried.** If Slack says no, you're told why and nothing was posted. If the
  answer never comes (a timeout, a dropped connection), you're told it **may have been sent** —
  check Slack before trying again.

**Known limits** (full list in `spec.md` §6f):

- Private channels the bot hasn't been added to are refused as not found.
- A channel deleted and recreated with the same name while the dialog is open could receive the
  message (the send re-checks the name, not the ID you approved).
- "our help channel" is treated as a channel literally called that — only "my …" and "the …" are
  phrases (dropping "channel" makes it "our help", which isn't a channel either).
- A channel created less than about 5 s ago can still be refused until the next re-read of the
  list; ask again a few seconds later.
- A name two real channels match by spelling ("social channel" with `#social` and
  `#social-channel`) is refused as ambiguous; say the exact name.

If the language model can't be reached at all, the bar now says "I couldn't finish that:
something went wrong before anything was done. Check your connection and try again." instead of
showing nothing, and the attempt is recorded in the action log.
- A renamed channel is refused, with similar channels: names are stored, IDs looked up at send
  time.
- A failure at the send step of a chain can still leave an issue filed with nobody told — the
  channel is checked first, but the post itself can still fail or time out.
- A timeout or network error on the post is reported as "may have been sent", even when you're
  offline and it can't have been.
- Slack rate limits (429) and server errors (500) are handled by tests built from Slack's
  documentation, never captured live. (The webhook post now gives up after 10 s, with the usual
  "Could not reach Slack" message.)
- Not yet run live against a real workspace end to end: `docs/m22-live-checklist.md`. (A first
  partial live run found the three things above — the single-send question, "social channel" and
  the brand-new channel — and they are now fixed in code.)

### Setting up the Gmail reply tools (optional)

DOM-based, not screenshot-based: the app finds the real **Reply** button by its role and
accessible name, and refuses if it can't identify it. No pixel clicking anywhere.

1. **Open Settings** (the gear in the command bar) and press **Launch Chrome for the agent**
   (M35). The app starts a separate Chrome for itself:
   - with its own profile, in the app's data folder (never your everyday one);
   - on a debugging port the app picks at random each launch, listening on this PC only, and
     used only after the app has confirmed that the program on it is that Chrome;
   - never with `--remote-allow-origins`, so no web page can use the port.

   It checks all of that before turning Gmail on, and asks you to restart once.
2. **Sign in to Gmail in that window.** Use a **throwaway/test account first** — task 10 really
   does send email. While that window is open, any program on this PC can control it (see
   SECURITY.md), so sign in only to accounts you're comfortable an assistant using, and close it
   when you're done. If it's closed when you ask for something, the app says so; launch it again
   from Settings, with no restart.
3. **From source only, the old way still works:**

   ```
   chrome.exe --remote-debugging-port=9222 --user-data-dir="%LOCALAPPDATA%\voice-agent-chrome"
   ```

   Then set `CHROME_DEBUG_URL=http://127.0.0.1:9222` in `.env`. If set, it wins over the agent's
   Chrome.

Until that check has passed (or `CHROME_DEBUG_URL` is set), the Gmail tools say they aren't set up
and point to the button.

Scoped to **Gmail in Chrome, English UI**, with one message open. Anything else — another app,
another language, no message open, two matching Gmail tabs — is an honest refusal, never a guess.

### Setting up the Notion tool (optional)

Same agent Chrome as Gmail above — no second setup, just sign in to Notion in that window (the
launcher opens a Notion tab too). One launch turns both on.

Notion's page content carries no ARIA roles at all (unlike Gmail), so the app targets the last
block on the page by structure (`data-block-id`, document order) instead. It also can't act
through ordinary JS calls the way Gmail's tools do — Notion's editor was found, live, to
silently ignore `.click()`/`.focus()`/`execCommand()` (they report success but save nothing),
so this tool drives real mouse and keyboard input at the CDP level instead. One visible
consequence: **using it will bring that Chrome window to the foreground**, unlike the Gmail
tools, which never need to.

Scoped to **one open page, append only** — content lands after everything already there, and
nothing existing is ever edited, reordered, or removed. There's no revision tool: a follow-up
("make that note shorter") is a miss, not a silent edit, on purpose — undoing what was just
written would mean deleting real content from a live document with no staging area. Two or
more Notion tabs open at once is narrowed to whichever is the foreground tab; still ambiguous
after that, or no page open at all, is an honest refusal.

**Known limits:** Chrome tab only — the Notion **desktop app** is a different, unverified
transport and isn't supported.

### Setting up Google sign-in: the calendar, and reading email (optional)

The only integration that talks to a real **API** rather than driving a browser. That's not a
change of principle: Gmail and Notion needed a DOM because the point was a live, editable draft
you could read before it went anywhere. A calendar event is structured data — a title, a start,
an end, a guest list — so there's nothing to tweak in place, and an API doesn't break when
Google reskins.

A build from source has no Google sign-in of its own, so it needs yours: [google-setup.md](google-setup.md). Put the client ID and
secret in **Accounts → Google → Use your own Google setup** (or in `.env`), press **Sign in with Google**, and restart. It opens your
normal browser, not an Electron window, because Google blocks OAuth in embedded webviews. How it works: ARCHITECTURE.md §4q. `node scripts/google-check.mjs` drives the built app through both
sign-ins and both readers against a stand-in Google, in about a minute. **Email** has its own button there and its own
sign-in, read only; "summarise my unread email" then works by voice and in a routine (`readInbox`, ARCHITECTURE.md §4r).

**The app's own Google project (for whoever releases the app).** Installed copies sign in through one Google project that is only for
that, never a person's own: Google's 100 people is for the project's whole life, and Google may switch sign-in off for all of a full one.
- **Making it:** the steps of [google-setup.md](google-setup.md), in a new project, published ("In production"). Then on GitHub, in this repository's **Settings → Secrets
  and variables → Actions**, add `VOICE_AGENT_GOOGLE_CLIENT_ID` and `VOICE_AGENT_GOOGLE_CLIENT_SECRET`. The next release has them. Without them it is built the
  same, with no Google button.
- **How many have signed in:** Google Cloud Console → that project → **Google Auth Platform → Audience**, "OAuth user cap".
- **Stopping new sign-ins at once:** change `google-sign-in.json` on master to `{ "newSignIns": "off" }`. People already signed in go on. It takes a few minutes to be seen.
- **At 100** Google itself refuses new people. Nothing is ever paid by the app: having it checked is something a person orders, about $500 to $4,500 a year for email.

**Two things that look like bugs and aren't:**

- **"Google hasn't verified this app."** Calendar is a *sensitive* scope; clearing that warning
  requires full verification — domain ownership, a published privacy policy, a review — which
  isn't worth pursuing for a personal project. Click **Advanced → Go to \<your app name\>**.
  Expect it every time you reconnect.
- **Access dying after 7 days.** A Cloud project left in **"Testing"** publishing status expires
  refresh tokens after a week. Set it to **"In production"** on the consent screen — an
  unverified app can still be used by its own owner, and the tokens stop expiring.

**Finding the event to move** is by name, not by the sentence you said it in: Google's search
requires every word to appear, so "the test one meeting" won't match an event called "test one".
It tries your exact phrasing first, then retries without filler words — so a real "Team meeting"
still matches directly, and "meeting" is only ever dropped when the alternative is giving up.

**What it refuses to do**, each rather than guessing: move an event when the description matches
none or several (it lists the candidates, and tells you both terms it searched for); move a **repeating** event (instance-or-series is a
real choice — Google's own UI asks, so this doesn't pretend to know); move or create an
**all-day** event; invite someone whose email address it doesn't have. That last one matters
more than it looks — silently dropping "the design team" would take the guest count to zero and
skip the confirm gate entirely.

**Known limits:** your primary calendar only; no recurring events; no free/busy lookup across
other people's calendars; reads all-day events but won't write one.

### Setting up voice (optional)

**By default a spoken instruction is heard by OpenAI Realtime** (M37b), which needs only
`OPENAI_API_KEY` and sends the recording to OpenAI. The setup below is for transcription **on
this PC** (whisper.cpp): audio never leaves the machine and there's no STT API key. It is used
when Settings → Privacy → *How it hears you* is **On this computer**, as the fallback when
Realtime can't be reached, and for dictation with Private dictation on (M41f). Since F7 it also hears a recording again
when Realtime returns it in another script (Japanese, say) although English was asked for; with
no whisper set up, the bar asks you to say it again. For instructions it is told the names of the apps it can open
(`APPS_EXTRA` included), so "open Notepad" is less often misheard; that stays on this PC.

**The installed app downloads everything itself** (Settings → Voice, above). The paths below
are for running from source. A `.env` value still wins over the downloaded pack, which fills
only what is left unset.

1. **Binary** — download a prebuilt Windows release from
   [whisper.cpp releases](https://github.com/ggml-org/whisper.cpp/releases), unzip it, and point
   `WHISPER_EXE_PATH` at `whisper-cli.exe`.
2. **Model** — download a ggml model (`ggml-base.en.bin` is a good starting point) from
   [the model repo](https://huggingface.co/ggerganov/whisper.cpp/tree/main) and point
   `WHISPER_MODEL_PATH` at it.
3. **Microphone permission** — Windows Settings → Privacy & security → Microphone → allow
   desktop apps.

Both paths absolute. Audio is captured in the renderer via Web Audio, downsampled to the 16 kHz
mono 16-bit WAV whisper.cpp expects, and passed to the binary as a temp file that's deleted
immediately after.

The provider lives behind the same `LLMClient` interface either way (`src/core/llm/` —
`anthropic.ts` / `openai.ts` / shared `prompt.ts` / `factory.ts`), so switching is a one-line
`.env` change, not a code change.

### Setting up voice output (optional)

Synthesis is **local** — nothing leaves the machine and there's no TTS API key. Unset means the
app simply stays quiet; nothing else changes.

1. **Binary** — either works, and the app spawns whatever `PIPER_EXE_PATH` points at:
   `pip install piper-tts` (maintained; gives you `<venv>Scriptspiper.exe`), or the archived
   [rhasspy/piper v1.2.0](https://github.com/rhasspy/piper/releases) Windows zip if you'd rather
   not have Python involved. If the pip console shim isn't on your PATH, point `PIPER_EXE_PATH`
   at `python` instead — the wrapper supports the `-m piper` module form.
2. **Voice** — download one **once, ahead of time**:
   `python -m piper.download_voices en_US-amy-medium`, then point `PIPER_MODEL_PATH` at the
   `.onnx` file. Downloading up front is deliberate: a feature whose whole premise is "nothing
   leaves the machine" must not make a network call on its first utterance.
3. **Nothing else.** No permission prompt — playback goes through the same renderer window that
   already owns the microphone.

Both paths absolute. `PIPER_DATA_DIR` and `PIPER_LEGACY_FLAGS=1` are available if you need them.
The archived build spells its flags `--model`/`--output_file` rather than `-m`/`-f`, has no
`--data-dir`, and finds its espeak data beside `piper.exe`, so `PIPER_DATA_DIR` is ignored in
that mode. The installed app's voice download is exactly that build, with the ljspeech voice.

Two keys worth knowing while it's talking: **Escape** silences it, and either hotkey interrupts
it *and* starts listening for a new instruction.

If it's set up but silent, the app tells you why on screen rather than failing quietly — a wrong
`PIPER_EXE_PATH` names the path and the setting, and the engine's own error is passed through
verbatim.

### Setting up dictation (optional)

No extra setup beyond voice above. With OpenAI Realtime available, dictation needs nothing else
(M41f). On this computer it shares the exact same `WHISPER_EXE_PATH` / `WHISPER_MODEL_PATH`
transcriber, so if voice already works, dictation does too, on its own **separate** hotkey.

| You do | It does |
|---|---|
| Tap the dictation hotkey | Starts listening — the notch names the app it will type into, with an "enter" hint |
| **Enter** | Stops, transcribes, and types the transcript at that window's cursor |
| **Esc**, or click away | Discards the recording. Nothing is typed |
| Wait **~80 s** (10s before the 90s cap) | The notch turns amber: "10 seconds left" |
| Wait **90 s** | Mic released, audio kept — **Enter** still types it. (A safety ceiling for a forgotten Enter, not a normal session — the usual way to finish is pressing Enter. Raised from 30s after live use showed it cutting off longer dictated thoughts.) |

**While a recording is live, Enter is captured system-wide** — it stops dictation instead of
reaching whatever app has focus for its normal purpose (submitting a form, a newline), until
the recording ends one way or another. That's inherent to "Enter finishes it, no matter what
has focus," not a bug.

The app claims the first free combo from `Ctrl+M` → `Ctrl+Shift+Alt+D` → `Ctrl+Alt+D` →
`Ctrl+Alt+J` and logs which one won — pin your own with `DICTATE_HOTKEY` in `.env`.
`Ctrl+Alt+V` (Excel's Paste Special) and `Alt+Shift+D` (Word's insert-date field) are
deliberately not on that list at all. `Ctrl+M` was promoted to first choice after live use —
a real 2-key combo, faster to reach for than the others; it happens to sit next to the
instruction bar's own `Ctrl+Alt+M` fallback, which is a naming coincidence, not a conflict —
the two hotkeys are negotiated completely independently.

It's a **separate** hotkey rather than reusing the instruction bar's one (M8), because the two
want opposite focus behaviour: the instruction bar steals focus on purpose (you're talking to
the agent); dictation must never steal focus (you're talking to whatever app you're already
in). They can't run at the same time either — both need the one microphone, and while dictation
is armed, Enter belongs to it — so triggering one while the other is busy is a logged no-op,
not a silent failure. That guard now covers the bar's whole open time, not just while its own
voice capture happens to be recording, so the bar's Enter-to-submit and dictation's
Enter-to-finish can never collide (M12.1).

If focus moves to a different window between when you finish speaking and when it's about to
type, or Windows blocks the keystrokes outright (typically an unelevated app trying to type
into an elevated one — an admin terminal, say), nothing gets typed. You'll see the transcript
you spoke instead of losing it silently.

### Setting up pointing (optional)

**Read the section above before turning this on.** It's the one capability here that reads the
contents of another window.

```env
POINTING_ENABLED=1
```

- **`POINTING_ENABLED=1` exactly.** Not `true`, not `yes`. It is a deliberate speed bump on the
  one capability that reads a window you did not point it at explicitly.
- **No extra key, no extra provider.** The model that picks a control is the planner's own —
  the request is a list of names and the answer is a number, so there is nothing a separate
  vision model would add. `VISION_ENABLED`, `VISION_PROVIDER` and `VISION_MODEL` were removed
  in M16 and do nothing if set.
- **Windows only.** It reads Windows' UI Automation tree through a PowerShell helper process,
  started on first use and kept warm (~0.9s once, then ~0.3–0.5s per question on a native
  window, ~1.9s on a Chromium one).

On startup you'll see one of:

```
[main] pointing ON - 'where is X' reads the focused window's control names and sends them to the model (no screenshot is taken)
[main] pointing off - POINTING_ENABLED not set (no window is ever read)
```

### Setting up Linear (optional)

1. In Linear: **Settings → Security & access → Personal API keys → New API key.** It needs
   read and write (creating an issue is a write).
2. Put it in `.env`:
   ```
   LINEAR_API_KEY=lin_api_…
   ```
3. Set `LINEAR_TEAM` to the **exact name** of the Linear team new issues should go to (in
   `.env` from source, or in Settings). The model doesn't choose the team — it has no way to
   know what teams you have — so this is where it comes from, and the confirm dialog names it.
   ```
   LINEAR_TEAM=Engineering
   ```
   It fills `defaultTeam` in `connectors.json` (repo root), which is committed blank (M35). That
   file decides which tools exist: remove a name from `tools` to switch that tool off, or set
   `enabled` to `false` to switch Linear off entirely. It holds no secrets.
4. Restart. You should see:
   ```
   [main] connector tools: linear__create_issue, linear__search_issues, linear__get_issue
   ```
   or, with no key, `[main] Linear tools disabled - LINEAR_API_KEY not set`, and the tools stay on
   the menu saying Linear isn't set up (M35).

### Setting up GitHub (optional, M20)

1. On GitHub: **Settings → Developer settings → Personal access tokens → Fine-grained tokens →
   Generate new token.** Under **Repository access** choose **Only select repositories** and
   pick one repository; under **Permissions → Repository permissions** set **Issues** to
   **Read and write**. Nothing else is needed.
2. Put it in `.env`:
   ```
   GITHUB_TOKEN=github_pat_…
   ```
3. Name that repository with `GITHUB_OWNER` and `GITHUB_REPO` (in `.env` from source, or in
   Settings). This is the only repository the app will read from or create in. They fill
   `owner` / `repo` in `connectors.json`, which is committed blank (M35); the file's shape is:
   ```json
   "github": {
     "enabled": true,
     "tools": ["create_issue", "list_issues", "get_issue"],
     "settings": { "owner": "your-login", "repo": "your-repo" }
   }
   ```
4. Restart; the `[main] connector tools:` line should now include the three `github__` tools.
   `npm run github:recon` checks the real server and is read-only.

Two scripts talk to the real Linear workspace, and **both are read-only** — neither can create anything:

```
npm run linear:recon                          # what the server offers: tools, schemas, error shapes
npx vite-node scripts/linear-live-check.ts    # this app's own adapter, search and get only
```

The bug-report chain also needs the Gmail tools (`CHROME_DEBUG_URL`) and `SLACK_WEBHOOK_URL`.
Point the webhook at a **test channel** the first time. A webhook posts to the one channel it
was created for, so "tell the team" means that channel — it can't DM a person. (With a bot
token, M22, name a test channel instead: the message goes to the channel you name.)

## Watching the memory story

```bash
npm run eval
```

**Nothing under `tests/eval/` or `scripts/` calls a real model unless you say so twice.** The
evals that measure the real model (tool choice, plan choice, jobStatus routing, and so on) and
the recon scripts that call one are **dry by default**: each prints how many real calls it
would make and roughly what they would cost, then calls nothing. To run one for real, give its
own flag **and** `REAL_MODEL=1` on the command line, e.g.
`M23_STATUS_EVAL=1 REAL_MODEL=1 node scripts/vitest.mjs run tests/eval/jobStatus.eval.test.ts`.

- **A hard cap of 60 real calls per run**, counted across every test file in the run. An eval
  that plans more than the cap is refused before its first call. `REAL_MODEL_MAX_CALLS=<n>`
  lowers it; raising it above 60 also needs `REAL_MODEL_ABOVE_CAP=1`.
- **A running count.** Every real call prints its number, its estimated cost and the run's
  total so far.
- **`REAL_MODEL` is refused if it is written in `.env`.** It belongs on the command line of the
  run that means it.
- **An eval runs on the models the app would use.** The `.env`'s model settings win, and the
  ones it leaves unset get the app's defaults (gpt-6.1-terra at low effort), as the app resolves
  them. Before M36 an unset model meant the provider's default (gpt-5 then), so an eval could measure
  a model the app never runs. A model chosen only in the app's Settings is not seen by an eval.
- The dry estimate assumes a planning-sized call (`dryRunEstimate` in `llm-prices.json`). Plain
  `npm test` makes no real-model calls; see spec.md §3d.

The eval harness in [`tests/eval/`](../tests/eval/) is the demo, as an asserted scenario. It is **one
continuous thread of state** — not six isolated tests — and prints as a narrative:

```
Step 1 — cold memory: "open my dashboard" cannot resolve, and NOTHING fires
      ❌ refused: I don't know what "my dashboard" refers to yet…
Step 2 — teach it                                    ✅ target:dashboard = https://old… (v1)
Step 3 — the SAME task now works                     ✅ opened https://old.example.com
Step 4 — correct it: "no, I meant the new one"       ✏️  v1 retired (active=0), v2 active
Step 5 — the same task uses the CORRECTED value      ✅ opened https://new.example.com
Step 6 — recall reveals it        🧠 target:dashboard → https://new… (confidence 0.80, v2, today)
```

**Run tests with `npm test`, or `node scripts/vitest.mjs run <file>` for one file — not a bare
`npx vitest`.** On Windows a terminal can start in `c:\…` while the folder's real spelling is
`C:\…`, and vitest started from the other spelling occasionally loads a module twice, so
`instanceof` checks fail at random (M35). The launcher starts vitest in the real spelling, and a
bare `npx vitest` from a mis-cased folder stops with a message saying so. On Windows with Node
before 24.16, which can crash on a network connection, the launcher also runs the tests on the repo's
own Electron and says so (spec.md §9, 2026-12-19).

`npm test` runs everything (6557 tests across 263 files at M44's close, plus 191 that skip themselves, among them the real-model evals and one real-Piper check): the planner, each tool, the memory engine, the risk gates,
the LLM-provider factory, the voice state machine, the dictation state machine, the Gmail reply
flow, the Notion page-writing flow, the calendar tools, and both eval suites. All headless against `MockShell`, a
`MockInputInjector` standing in for real `SendInput`, fake Gmail/Notion tabs, a fake calendar and a fake Google token endpoint, and jsdom
fixtures — **no API key, no network, no real Slack, no microphone, no whisper model, no browser,
no inbox, no Notion account, no Google account, no OAuth flow, and no OS keystroke actually sent.**

---

## Status — what's proved, and what isn't

**M39 (the notch) closed on 10 Dec 2026**, after two live passes: 91 of 97 checks watched, with the
open six named as gaps (below). The plan was approved on 8 Dec. The design and build order are in `docs/M39-plan.md`:
- the island becomes a MacBook-style notch;
- the status pill becomes a compact notch at the top;
- the confirm dialog becomes the app's own window;
- the pointer flies from the notch and traces a box;
- Settings becomes a "Voice Agent" window with History.

M39a, the recon, is done: six read-only scripts (`scripts/notch-recon.cjs`,
`notch-width-recon.cjs`, `own-confirm-recon.cjs`, `jobs-notch-recon.cjs`, `mica-recon.cjs`,
`flight-recon.cjs`) measured the notch window's resizing and clicks, the confirm's place in front,
the island over the jobs notch, Mica and the pointer's flight on a real desktop. Their results, and
the ways they changed the plan, are in `spec.md` §9 M39a and `docs/M39-plan.md`.

M39b is built: the command bar is now drawn as the notch. It is one black shape at the top centre
with curved shoulders, and a click beside it reaches the app beneath. It shows one state at a time:
- typing;
- listening, with five teal bars on the mic level;
- thinking, with the heard words as a grey line, a violet light sweeping across them and the same
  bars in violet;
- a chain's steps as they run;
- a question asked back;
- the answer.

An answer of up to three lines sits in the notch. A longer one went in a light sheet under a slim
notch (dark grey in dark mode); since M39i it rolls inside the notch instead (below). Words light up as they are read aloud. Errors are red, "can't do"
is grey, and a "not set up" reply shows the service's own logo and a white "Set up" button that
opens Settings. The first run
says "Add your OpenAI key to start".

M39c is built: dictation (Ctrl+M) has its own notch states, from "Dictating into Notepad" to
"Typed 12 words into Notepad", with "Copy what you said" after a refusal.

M39d is built: the status pill is now the jobs notch, a small black notch at the top centre that
names the most urgent background job in one word ("Needs your OK", "Answer ready"…) and opens
its list when the pointer rests on it. Rows have Review…, Resume or Open, and a × that cancels a
waiting job ("Cancelled. Nothing was sent.") or dismisses a finished one.

M39e is built: the confirm is the app's own window now, not a Windows message box. It shows the
service's logo, the question, the exact text that will be sent or created, and two equal buttons,
Cancel then the action's own word. Esc cancels, and so does Enter unless you tabbed to the action.
While it is up the island stays on screen saying "Waiting for your OK", then "Sending…", or after
Cancel "Cancelled. Nothing was sent." Buttons reached with Tab lift and glow instead of showing a
ring, in every window.

M39f is built: when the app points, a blue cursor flies out of the notch, traces a snug box around
the control and rests at its corner with the control's name beside it (on the taskbar, the name
sits above the button). It flies as the voice starts the sentence that names the control, or as
soon as the answer shows when there is no voice, and never more than a few seconds late. The
answer in the notch has a blue dot while the pointer is on screen.

M39g is built: the gear opens the **Voice Agent** window, with Windows 11's Mica behind it and a
sidebar of six pages (Routines came with M47). **History** lists what you asked, newest first with a heading per day; a
long answer shows three lines until you click it; copy, ask again (the notch opens with the
question filled in, and nothing runs until Enter) and delete (gone at once, with 5 seconds to
Undo) are icons on each entry; the search beside the title finds words in what you asked or what
it answered, and a status word ("didn't work", "cancelled") lists those. Ctrl+F focuses it, Esc
clears it. **Accounts** has a card per connection, each with its own Save; Slack's card switches
between a bot token and a webhook. **Voice and privacy** holds the voice files, how it hears you,
and what it can see. **Your data** holds the data folder, the export, Clear history and Delete all
(now in the app's own confirm window, the last one red). **Status** shows each feature with a
"Set up →" to its card, and the hotkeys Windows actually gave the app. A "Set up" button in the
notch opens the right page with its card open and lit. 5028 tests green across 211 files run (143
skipped) at M39g. M39h, the close-out, wrote the live checklist (`docs/M39-live-checklist.md`).

**Live pass 1 (Sejal, 8 Dec 2026): 13 of 74 ticked, eleven findings.** Sections 0 and 1 were run.
**M39i, the fixes, is built (9 Dec 2026), not yet watched**: section 9 of the checklist has a
re-watch box for each (88 boxes now). On her design calls:
- the notch is only as wide as what it holds (listening is about 180 px), and a long question
  wraps instead of being cut off;
- no text caret while listening, thinking or answering, and no "Writing down what you said…";
- while pointing reads the window, the ear becomes the blue pointer icon: no "Checking the
  controls on screen…", written or spoken;
- the island always stays at the top. If its answer would cover the pointer's box, it folds to
  one row (the line being spoken) until the box goes, and the console logs every fold;
- the pointer's box hugs the word (Notepad's "View") or the glyph (its Settings gear), not the
  whole padded control;
- a long answer shows three lines, rolling up as it is read aloud, the last line faded while
  there is more; a click opens it in place;
- the question is small and grey above a hairline, the answer larger and white;
- the gear shows in the right-hand slot while the pointer is over the notch, in every state but
  dictation and a question asked back.

"Send this to Slack" not asking which channel (F8) stays queued with M34.

**Live pass 2 (Sejal, 10 Dec 2026): 25 of 91 ticked, five findings (P1–P5).** Three are built,
with re-watch boxes in section 10:
- a long answer now rolls as it is read: its words had not been found, because the voice says
  them with the punctuation rewritten ("time—two" as "time, two");
- the gear is clickable over its whole face: the faded bars had been sitting on top of it;
- a send's result reads as a status line, "Sent to #social." with a blue check, and the exact text
  sent quoted under it (her design call).

A question that looked cut off was the transcript itself ending early, not the notch; the recorder
is left as it is, on her call. **She re-watched all three the same day: they work (30 of 91
ticked), and so do 1.13 (dark and light mode) and 1.15 (animations off): 32 of 91.** **5101 tests
green across 213 files run (143 skipped).** Then 9.12, 2.1 and 2.2 worked (35 of 92). 2.3 found the Pointing
switch moving while `.env`'s `POINTING_ENABLED=1` kept Pointing on. A setting `.env` holds is now
greyed out, naming the line to remove; 10.4 and 2.3 then worked (37 of 92). Her pointing photos
found P7: the marker was drawn over the Voice Agent window, opened while it thought. Fixed, so focus
there now counts as moving away. They also found P8: one answer read a near-empty window and
pointed at the taskbar. Its cause is open; the log now names the window's class. 10.5 and 10.6 then
worked, and the window is now checked again as the marker draws; 10.7 then worked (40 of 95).
**5114 tests green.** 1.14 and 3.1–3.5 then worked (46 of 95). 3.6 found P9: over a Notepad run as
administrator, Enter did not finish dictation. Her run of
`scripts/hotkey-mechanism-recon.cjs` showed Windows gives this app no keys while a window run as
administrator is in front. So Ctrl+M now refuses such a window before recording, in grey. **5125
tests green.** 3.6 and section 4 then worked except the chime (55 of 97). With the bell on, no chime
was heard (P10): the log now says what the chime decided. The jobs list's scroll bar stuck out past
its rounded corners (P11): fixed. **5132 tests green.** 10.8 and 10.9 then worked, the chime
logged as played and heard (58 of 97). Section 5, the confirm window, then worked (67 of 97), and section 6
but 6.3 and 6.4, rewritten as steps (73 of 97). 6.3 and section 7 then worked but 7.12 and the
optional 7.15 (88 of 97); 7.12 and 8.1 then worked (90 of 97). P12, queued: "give me the link for
YouTube" was refused, the model leaving the URL blank; deferred to the coming capabilities plan.
8.2 then worked (91 of 97).

**M39 closed (10 Dec 2026), 91 of 97 ticked**, on Sejal's say. The six open boxes are its named
gaps: 1.6 waits on F8 (queued with M34), 2.4 needs the installed build, 5.7 (a real Slack send) and
7.15 (clearing history for real) are optional, 6.4 (the pointer's 3 s safety net) is seen only by
chance, and 8.3 (the scripts that click) runs only on her say. **5132 tests green across 215 files
run (143 skipped).**

**It recovers by itself (M42b, 14 Dec 2026).** If the notch, the jobs notch or the Voice Agent window
crashes or freezes, it's brought back. If the whole app hits an error it can't handle, it restarts
quietly; after three restarts in ten minutes it stops and says so. Whatever was running is marked
"interrupted" and is never run again, so nothing is sent twice. The helper processes that watch the
keys and the mouse start again too. The installed app sends a short crash report (versions, the kind of
error, where in the code; never your words, screen, files or keys). It's on by default, with a switch in
Settings → Voice and privacy: see [PRIVACY.md](../PRIVACY.md#crash-reports). Checked by crashing the built
app on purpose in every one of these ways (`scripts/recover-recon.mjs`). **5444 tests green across 225
files (143 skipped).**

**A guided first run (M42c, 14 Dec 2026).** A new person is taken through four steps in the Voice Agent
window: their OpenAI key, checked with OpenAI before it's saved; a microphone check, where only the
level is read; "what time is it", with the hotkey their PC granted; and what the app can see. Saving
the key restarts the app, and it carries on at the next step. Status gained a choice of hotkey, **Open
setup again**, and **Quit**, which asks once more if something is still running. The built app was taken
through all of it on an empty data folder (`scripts/setup-recon.mjs`). **5498 tests green across 228
files (143 skipped).**

**Spending (M42d, 15 Dec 2026).** Status shows this month's estimated spend, kept across restarts, and an
optional monthly limit. The prices were checked again first: tokens written to the chat model's cache
were counted 20% too low, pictures had no rate of their own, and one cached rate was too high. The built
app was taken to its limit with a made-up key (`scripts/spend-recon.mjs`): it refused, asked OpenAI
nothing, and carried on once the limit was turned off. **5565 tests green across 230 files
(143 skipped).**

**One place for the OpenAI key (M42e, 15 Dec 2026).** The key and OpenAI's address come from one file
(`src/core/credentials.ts`), asked for at every request. It also closes a gap: OpenAI's library reads
`OPENAI_BASE_URL` from Windows by itself, so on a PC that had one set for another program, the chat
requests, with the key, the clipboard and the screenshot, would have gone to that address. Now only this
app's settings count. **5574 tests green across 231 files (143 skipped).**

**Automatic checks, releases and updates (M42f, 15 Dec 2026).** Every push runs the types, the whole suite
and the build on a clean Windows PC at GitHub, with no paid model calls and no key stored there
(`.github/workflows/tests.yml`). A version tag builds the installer, installs it there, checks the install,
and leaves a **draft** release; a person publishes it (`release.yml`). An installed copy then updates itself.
A real install was taken from one version to the next on this PC (`scripts/update-recon.mjs`).
**5603 tests green across 233 files (143 skipped).**

**Tasks: Show me and Do it (M44, closed 18 Dec 2026).** With Pointing on and OpenAI, "show me how to…" walks you
through a task in the app in front, one box at a time, and "turn on…" does it through UI Automation patterns and a
closed list of keys, never a mouse click. One bounded loop (`src/core/task/`): 15 steps, 5 minutes, 20 model calls,
one task at a time, every step through `runStep`; risky names are always confirmed, and keys by where the keyboard is
(`docs/keys-plan.md`); never in the app's own,
elevated, terminal or browser windows, or a password field. Plan `docs/M44-plan.md`; live checklist
`docs/M44-live-checklist.md`, 40 of 41 ticked, with named gaps in spec.md §9 M44 (5.4, a browser walkthrough, goes to
M45). **6557 tests green across 263 files (191 skipped).**

**Tasks on websites (M45, closed 24 Dec 2026).** The same loop works in web pages, by three ways in: the agent's own Chrome over
its CDP port, your own browsers through the Voice Agent extension (`extension/`, a native messaging bridge in `bridge/`), and UI
Automation in Chrome, Brave and Edge without it. A click is a CDP click, hit-tested at the element's own box; the mouse never
moves. Sending a form asks first (not a search), and so do risky names. Password, card, code and file fields, other sites' frames, Google's account
pages and private windows are never acted on. Plan `docs/M45-plan.md`; ARCHITECTURE.md §4o; live checklist
`docs/M45-live-checklist.md`, 33 of 40 ticked, with named gaps in spec.md §9 M45. **7505 tests green across 289 files (205 skipped).**

**Routines and launch at login (M47, closed 25 Dec 2026).** "Every weekday at 9, tell me the top AI news" is saved on a yes and runs by itself: look-ups alone, a send
or a create waiting for a yes at every run. Plan `docs/M47-plan.md`; ARCHITECTURE.md §4p; live checklist `docs/M47-live-checklist.md`. `npm run build`, then
`node scripts/routine-check.mjs`, runs the built app at a clock it sets, with stand-ins for OpenAI and Slack (about a minute and a quarter). From source, `--clock=<date time>` moves the
routines' clock (only with `--data-dir`), and `--at-login` starts as Windows would, with no window.
`node scripts/uninstall-check.mjs <installer>`, from an ordinary terminal, installs and removes a copy built under another name and checks the start entry goes with it.

**Fixes and speed after the 50-task test (27 Dec 2026).** Plain requests picked by code, messages taken from her own words, a few words while it works, and one Realtime connection kept ready. Plan
`docs/speed-and-accuracy-plan.md`; ARCHITECTURE.md §4s; numbers in `docs/milestones/speed-and-accuracy.md`. The 50-task kit is not in this repo: it is
the folder `voice-agent-bench` beside it, with its own README. Two free scripts ask the real thing about the kept connection: `scripts/spare-connection-recon.ts` (5 minutes idle) and `scripts/spare-press-recon.ts` (a press on it). **8557 tests green across 312 files (248 skipped).**

**To release a version:** change `version` in `package.json`, write what is new in `docs/releases/<version>.md`, commit and push, then
`git tag v<version>` and `git push origin v<version>`. About five minutes later there is a draft under
Releases. Read it, then press **Publish**.

**What is open and next: [STATUS.md](STATUS.md). The longer plan is roadmap v2 (approved 10 Dec 2026, `docs/capabilities-roadmap.md`).** It covers two
things: the app used by many people, and doing tasks by voice. In order:
1. Moving off the speech-to-text model OpenAI retires on 26 Feb 2027 (M40).
2. Hearing faster: streaming while you speak, hold-to-talk, and cloud dictation (M41).
3. A beta for other people: onboarding, a signed installer, auto-update and crash reports,
   with each user bringing their own key (M42, closed 2026-12-16; signing waits on SignPath Foundation).
4. Web search and reading files and pages (M43, closed 2026-12-17).
5. A task engine that does things for you, in desktop apps (M44, closed 2026-12-18) and on websites (M45, closed 2026-12-24).
6. Pointing and clicking where Windows exposes no controls (M46).
7. Routines (M47, closed 2026-12-25; part 2, 2026-12-27), more apps (M48) and learned preferences (M49).
8. Hosted accounts (M50), then Mac (M51).

Each milestone gets its own plan before any code.

**M38 (the island, chat history, Clear history) is closed (7 Dec 2026): a person ticked 32 of 35
live checks** (`docs/M38-live-checklist.md`; the gaps it closed with are in `spec.md` §9). The command bar is
now an island at the top centre of the screen, as tall as what it shows: it grows downward with an
answer, and a click below it reaches the app beneath. It is still the same window and appears only
when you press the hotkey. Above the input it now shows a thread of your earlier instructions and
answers: the last 10 minutes when it opens, older ones behind "Earlier", and a "follow-ups can use
this" mark on the turns a follow-up question would be sent with. Settings → Your data has "Clear
history…", which deletes them (and empties the log) after a confirm, keeping remembered facts and
settings. A line typed into the open island after an answer runs as the next instruction, and
time and "what's running" questions appear in the thread too. 4579 tests green across 197 files
run (139 skipped) at its close.

**F7 (speech heard in another language) is built (7 Dec 2026); half its re-watch is done**
(`docs/F7-live-checklist.md`), and the app's log shows it catching three real cases on 9 and 10 Dec. A spoken "what is this?" once came back from OpenAI Realtime as
Japanese, though English is asked for. A recon could not make it happen again (180 short clips,
all in English), so the fix holds whatever the model does: a line with any non-Latin letter is
heard again by whisper on this computer, and the bar says so. The console now names which path
heard each spoken line (never its words).

**The caption shows the sentence as written (M37's finding 3), built 7 Dec 2026; its re-watch is
owed** (`docs/caption-live-checklist.md`). The line under an answer while the voice speaks used to
show the sentence as rewritten for the voice ("check:, 15/100" for "check: (15/100)", "3 30" for
"3:30"). Now it shows the answer's own words wherever they match what is being said, and the
spoken sentence otherwise. The voice says exactly what it said before. 4630 tests green across 199
files run (139 skipped) when it was built.

**Notepad's font points at Settings (M37's finding 1), built and re-watched 7 Dec 2026, 3 of 4
live checks ticked** (`docs/notepad-font-live-checklist.md`; open: a "how do I" question answered
in words). The re-watch found the island covering the thing being pointed at (Notepad's View
menu). Fixed and re-watched the same day: while the marker is up, the island moves to the bottom
of the screen if its place at the top would cover the marker's box, arrow or label, and it opens
at the top again the next time. (Replaced at M39i: the island now stays at the top and folds to one
row instead.) A known limit, left as it is: once the history thread makes the
island tall, there is no clear place, and the marker can still be drawn on it. Asked "where can I change the font?" in Windows 11
Notepad, the app pointed at "View" and said the font was there; it is under the Settings gear.
For an option of the app itself (font, theme, text size), the pointing now picks Settings, Options
or Preferences when the window has one and says that is *usually* where it is, and says "not
here" rather than pick a menu whose name only sounds related. In the eval, given the controls read
from her Notepad, Settings came up 28 times in 28, against 10 safe answers in 15 before. 4631 tests
green across 199 files run (143 skipped). The other findings in `spec.md` §9 stay queued.

**M37 (realtime voice, captions) is closed (6 Dec 2026): a person ticked all 11 live checks**
(`docs/M37-live-checklist.md`).
- Her words: "OpenAI Realtime is noticeably faster".
- Four findings are queued: Windows 11 Notepad pointing still lands on "View"; the pointing
  narration guesses a menu; the caption shows the speech form of the text; the taskbar cannot be
  pointed at.
- **Next:** pointing at the taskbar (planned first), then M38.

**Taskbar pointing is closed (7 Dec 2026): a person ticked all 14 live checks**
(`docs/taskbar-live-checklist.md`; the gaps it closed with are in `spec.md` §9). **Next: M38**
(a top-centre island, chat history). "Where's the volume?", "point at Brave on my taskbar" and
"where's the clock?" draw the marker on the taskbar, from any window or the desktop. Bluetooth
lives in a popup, so it points at the button that opens it and says what to click next. Nothing is
clicked. The taskbar's button names now go to the model with the window's.
- **4448 tests green across 190 files, 139 skipped.** The chooser eval (gpt-5-mini): 27 of 27,
  controls included. See `spec.md` §9 (taskbar pointing).
- **First live check (0.1) failed**: on a heavily loaded PC a slow reply from the window reader
  was handed to the next request, so Notepad's File menu was not pointed at. Fixed (a late reply
  now goes to the request that asked) and re-watched: the marker landed on File.
- **1.1 was ticked and is reopened**: zoomed, its photo shows the box on the battery. A marker
  window the size of the display turns on Windows' Do Not Disturb, whose bell shifts the tray
  icons left after they were read (finding R.1). Fixed: the marker window is now one DIP
  shorter than the display, and re-watched: the box is on the speaker.
- **1.2 passed, once slowly (41 s).** Every pointing stage now logs its own time
  (`[pointing] enumerate 989 ms (197 elements)`), durations and counts only. Repeated, it took
  8.6 s, the chooser's model call 4.5 s of it; the 41 s did not come back.
- **The live pass is done: 11 of 11 ticked** (`docs/taskbar-live-checklist.md`). Queued: the
  taskbar sometimes reads empty (a taskbar question then sees only the window's controls); the
  cause is Windows: opening Start or Search empties the taskbar's UI Automation tree for about
  5-13 s (`scripts/taskbar-watch.ps1`). Fixed 2026-12-07 and re-watched (R.2): the app now says
  it couldn't read the taskbar just now and to ask again in a moment, and tells the chooser so.
  The "changed" refusal had a cause: "Show Hidden Icons" and "Show Desktop" were told apart by
  their first word ("show"), so pointing at either always refused; fixed 2026-12-07, along with
  the Start menu's entries being taken for taskbar buttons while it is open. And the empty
  taskbar is now read through its content window, which keeps every button while the taskbar's
  own tree is empty (once for 4 minutes); R.4 re-watched; R.3 re-watched (2026-12-07: 29 controls read through the content window while the taskbar's own tree was empty, and the marker on Brave). All 14 boxes are ticked. 1.1's two other findings are
  fixed and were seen working in R.1. The previous marker no longer flashes before the new one:
  each answer gets a new marker window. The answer is shorter: "Checking the controls on screen…" (since M39i the pointer icon, with no words) without the model's
  guess at the target, and "Volume Speakers" without "(Realtek(R) Audio): 88%".

 By default a spoken instruction is now heard by **OpenAI
Realtime**: the recording is sent at Enter, transcribed, and the same connection decides what to
do, in text. Every gate and confirm is unchanged, and the words the model writes beside a tool
call ("Got it, sending…") are dropped. Piper speaks the reply one sentence at a time, and the bar
shows the sentence being said (not for a one-sentence answer, which would only repeat it). Settings → Privacy → *How it hears you* switches back to whisper
on this PC; dictation is always local.
- Measured through the app's own code (12 trials, 12 right): **first audio about 2.4 s after
  Enter**, against 5.8 s before.
- M36's screen-talk eval through Realtime: **39 of 39**; 20 of the 39 responses carried the
  announcing words beside a call, all dropped.
- **4351 tests green across 185 files, 131 skipped** (at M37 close). See `spec.md` §9 (M37).
- **The first live check (H1, 6 Dec) did not pass.** Asked "what is the capital of India?",
  the Realtime model sometimes answered the clipboard instead. A reproduction showed the cause: it
  answers whatever the request ends with (the clipboard, or the screenshot). The Realtime request
  now ends with the question, and M36's screen-talk eval through Realtime, with that case added,
  passes **42 of 42**. The "clipboard unchanged" label from M36 is now actually sent: it had been
  lost because each instruction gets its own planner. The voice now loads at startup, so the
  first reply no longer waits about 3.5 s for it. H1 then passed live: the first sound about 2.4 s after Enter.

**M37a (measuring realtime voice) was done on 5 Dec 2026.** The pipeline before M37b took
**5.8 s** from Enter to first sound (median). Nearly 4.2 s of that was the planning call, and
1.5 s was whisper.

OpenAI Realtime (`gpt-realtime-2.1-mini`) is fast and right:
- it chose the right action 17 times in 18;
- it read the screenshot;
- it cost about 1 cent a turn;
- streamed, it starts speaking in **2.1 s**.

But it **speaks before it calls a tool** ("Got it—sending that…"), so that streamed figure
cannot be used as it is. The safe options measured at 2.7–3.4 s:
- decide in text, then speak with Piper;
- decide in text, then speak with OpenAI's speech endpoint;
- hold the audio until the response is finished.

Every `[main]` line now carries `[timing: heard … plan … run …]`, and the first utterance after
Enter logs `[speech] … first audio N ms after Enter`. **4250 tests green across 181 files,
125 skipped.** See `spec.md` §9 (M37).

**M36 (talk about your screen) is closed (5 Dec 2026), after a live run by a person: 7 of 13
boxes ticked.** These were watched:
- pointing at Notepad's font settings;
- a follow-up that kept to the question rather than the old copied text;
- the screen setting turned off, three ways: nothing described, "I can't see your screen", and
  the copied text left out of the answer;
- the bar, pill and arrow left out of a screen share;
- the hotkey getting back into a listening bar.

Six are open and were run only by guarded scripts against the real app: the error dialog, the
chart and page, a follow-up after the error, the Slack dialog (cancelled), a plain question, and
a waiting job before an approval question. Five live findings were fixed and re-watched.

Still open: follow-up answers are long, and a call takes 4–10 s, which is M37's to fix (realtime
voice). **4226 tests green across 180 files, 125 skipped.** See `docs/M36-live-checklist.md` and
`spec.md` §9 (M36).

**M34 (stop junk first writes; record typed vs spoken) is closed (30 Oct 2026), after a live
run by a person: two of three boxes ticked.** The refusal was heard through the real speech
engine. A typed "remember the team is #social" kept its "#" and was marked `typed` in the real
log, and no new fact was written. The spoken check (H3) was not run, by choice, so no real row
is marked `spoken` yet. Seven findings stay open (`spec.md` §9, M34), including "forget", the
unknown-channel gap and the still-unexplained missing "#".
- **A new fact must be one you named** (rule B), and **a clipboard-sized value is never saved**
  (rule D). Every recorded first write was replayed: M33's five junk writes are refused, and all
  13 genuine ones still save.
- **Each instruction's job now records whether it was typed or spoken** (`jobs.input`), for
  reading the log. The planner is never told.
- **Where the "#" went missing (M33) is still not proven.** Every stage inside the app is ruled
  out, and the two rows look typed: most likely the keypress never reached the box.
- Scripted against the real model with every connector faked (27 calls, ~$0.027): no junk fact
  was written, all 9 control writes saved, and a real change still asked. The live model never
  reached either rule, so their evidence is the replay, the dry run and 13 caught mutations.
  **3555 tests green across 147 files, 96 skipped.** See `docs/M34-live-checklist.md` and
  `spec.md` §9 (M34).

**M33 (confirm before `remember` replaces a different value) is closed (30 Oct 2026), after a
live run by a person: three of four boxes ticked.** The fourth, optional, was not run: it could
write a junk fact to the real memory. In the real app:
- a change showed the dialog, and Cancel kept `#social`;
- "social" and "#social" showed no dialog;
- the spoken "hash" was heard clearly.

The hazard never reproduced live. The fix is proven by tests, dry runs, one real catch in a
control trial, and the real-app check. It closed with eight open findings, which M34 took up.
The first was that a "#" went missing from two logged instructions, for reasons not yet found.
- **`remember` now asks before replacing a value you taught it.** A new fact and the same value
  stay silent.
- **Its saved value is settled before the dialog**, Slack's channel check included, so the
  dialog names what will actually be saved.
- **Every recorded `remember` call was replayed:** the real log's 14, M32's and the scripted
  evals'. The dialog appears on exactly the real changes (rows 323, 389, 435 and 672; row 323 was
  unwanted) and the flagship corrections.
- **Spoken, the dialog says "hash" for a leading "#"**, so a channel and a plain word sound
  different. The written dialog and every other tool's speech are unchanged.
- **"#social" and "social" are the same channel** (a live finding: "remember the team is
  #social" arrived without its "#" and was asked about). Neither shows a dialog against a stored
  `#social`, and the stored form is kept.

Scripted against the real model with every connector faked (42 calls, ~$0.056), the correction
never planned the overwrite in 24 tries. One control ("no, I meant the design channel") did, and
the dialog stopped it. No seeded fact changed in any trial. **3482 tests green across 144
files, 96 skipped.** See `docs/M33-live-checklist.md` and `spec.md` §9 (M33).

**M32 (small items) is closed (30 Oct 2026), after a live run by a person: all six boxes
ticked.** Escape with the pill list open stays as it is, by decision. The stale-turn and
framed-prose fixes are unproven live: the prose reply never reproduced. A new finding leads
the next investigation: a correction can plan a memory write that overwrites a fact.
- **A second instruction-hotkey press while the bar is recording or transcribing is ignored.**
- **A previous turn over ten minutes old is no longer sent to the model, and a reply in the
  model's own words is framed as "Nothing ran. The model said: …".** The live prose reply M31
  saw came from an earlier rewrite, through the previous turn and the clipboard, not from the
  screen: the app captures only the clipboard.
- **"What's the date and time?" gets one combined answer.**
- **Tests for Escape with the pill list open.** No behaviour change.

Scripted against the real model with every connector faked (33 calls), there was no prose reply
before or after the change in the old-previous-turn setup, both combined time phrasings now pick
"both", and no control regressed. **3384 tests green across 143 files, 96 skipped.** See
`docs/M32-live-checklist.md` and `spec.md` §9 (M32).

**M31 (refuse a create plan that drops a requested send) is closed (23 Oct 2026), after a live
run by a person: both boxes ticked.** The refusal sounds natural through the speech engine, and in
the real app "create a linear issue and send to fun" planned create then send. Six findings stay
open, the largest being that about half of send requests are refused and need asking again. For
M30's open finding: asked to "create a linear issue and
send to fun", the planner sometimes filed the issue alone. A plan or single call that creates an
issue with no send step, when you asked for one to a channel the app knows, is now refused.
Scripted against the real model with every connector faked, 24 trials, nothing filed:
- **Refused by M31:** 4 lone creates.
- **Ran:** 9 create-then-send plans, cancelled at the Linear dialog.
- **Refused by M30:** 5 plans with an unasked summarize step. This is the first time M30's refusal
  was seen against a real plan.
- **Control:** "create a linear issue" was never refused (6 of 6).

**3350 tests green across 142 files, 96 skipped, at M31's close.** See `docs/M31-live-checklist.md` and
`spec.md` §9 (M31).

**M30 (refuse a summarize or rewrite step nobody asked for, before a create) is closed (23 Oct
2026), on replay, test and scripted evidence; no person has run its checklist yet.** It is for
M27's plan-choice finding, the first of the two carried over below. **The refusal has not been
seen against a real model plan:** in 12 scripted live trials, with every connector faked, the
model never planned the unasked step. "Summarize this and file it in Linear" passed 5 of 5. Those
trials also found an open candidate for M31: 4 of the 12 were a lone create that dropped the send
to fun. A plan with a summarize or rewrite step before a Linear or
GitHub create is refused unless your instruction asks for that step, with one of two fixed
sentences depending on whether anything is copied. Replayed against every plan on record, with no
model calls: all 30 unasked steps refused, all 5 asked-for ones still run. Not judged: the model
condensing the text inside the create itself. The console's `[main]` line now says whether each
create's description equals the clipboard, differs from it, or comes from an earlier step.
**3292 tests green across 140 files, 96 skipped, at M30's close.** See `docs/M30-live-checklist.md` and `spec.md`
§9 (M30).

**M29 (rewrite leaves the clipboard alone inside a chain; fixed preview phrases) is closed (23 Oct
2026), after a live run by a person: all 9 live boxes ticked.** Both fixes are for M28's first
live finding.

- **Inside a multi-step plan, `rewrite` no longer touches the clipboard.** It hands only the
  rewritten text to the next step, with no "Rewritten (…) and copied to clipboard." line in
  front. A plain "rewrite this politely" still replaces the clipboard, because there you asked
  for it. The app keeps no copy of what a clipboard write replaces, so the `reversible` tier's
  wording no longer calls the clipboard recoverable unless you asked for the write.
- **A plan's preview now names each step in the app's own words.** Each line is a fixed phrase
  written into the tool ("Reword the text you copied", "Create a Linear issue"). Before, the line
  was the model's own description of the step. Live, that description said "Capture the selected
  text unchanged" over a step that reworded the text. The preview is shown and spoken the same
  way. The console's `[main]` line lists each step's tool beside its phrase. The model is asked
  exactly what it was asked before.

**Two findings carried over from earlier milestones are still open, not fixed in M29:**
- **Steps you didn't ask for.** With a long clipboard, the model sometimes plans a step you
  didn't ask for before a create. The preview now names it ("Summarize the text you copied").
  It also sometimes condenses the text inside the create itself, which shows in full at the
  Linear dialog.
- **A question nothing is waiting on.** With nothing copied, the reply asking for the text is
  the model's prose, and nothing in the app is waiting for an answer.

**3195 tests green across 138 files, 96 skipped, at M29's close.** See `docs/M29-live-checklist.md`
and `spec.md` §9 (M29).

**M28 (refuse unfilled placeholders; the plan-choice eval set) is closed (23 Oct 2026), after a
live run by a person: both live boxes ticked. M27's plan-choice finding stays open, and the live
run found two more, not fixed:** a plan step the preview called "Capture the selected text
unchanged" was the `rewrite` tool, which reworded the copied text and replaced the clipboard with
it (the preview shows the model's own description of each step, not the tool); and with nothing
copied, the reply asking for the text was the model's prose, with nothing in the app waiting for
an answer. M27's finding — with
a long clipboard, "create a linear issue and send to fun" adds a "summarize the clipboard" step
nobody asked for — was reproduced and measured: it comes with length (0 of 6 trials with a
one-line clipboard, 4 of 6 with a long one). Two prompt wordings removed the extra step but each
broke something that works today (an explicit "summarize", and filing an open email when text
is also copied), so both were reverted and the app plans as it did at M27. What shipped: the
planner now refuses a plan whose arguments hold a placeholder nothing fills, like
`{selected_text}`, before anything runs. **3039 tests green across 137 files, 96 skipped** (at
M28's close). See
`docs/M28-live-checklist.md` and `spec.md` §9 (M28).

**M27 (three pill fixes from M26's live findings) is closed (23 Oct 2026), after a live run by a
person, with named gaps.** The label counts every group present ("1 running · 2 done") and the
pill widens to fit; Dismiss and Cancel keep the list open, and "Dismiss all" sits beside the
chime toggle; a click anywhere outside the pill closes its open list. Added along the way: a job
cancelled mid-step says "Cancelling — finishing step N of M"; a Cancel that came too late says
so; a job cancelled after it had done something stays in the pill with what it did. A person
watched 10 of the checklist's 26 boxes; the rest are covered by tests or scripts against real
windows. One finding is **not fixed**, under investigation: with clipboard text selected, "create
a linear issue and send to fun" planned an extra "summarize the clipboard" step nobody asked
for. **3021 tests green across 136 files, 96 skipped** (at M27's close). See `docs/M27-live-checklist.md` and
`spec.md` §9 (M27).

**M26 (a finished background job stays in the pill until seen) is closed (22 Oct 2026), after
a live run by a person, with named gaps.** M25's finding is fixed: a done job sent to the pill
no longer leaves after about 10 seconds; it stays, green, until you've opened the list with it
in it, then a minute more, and Dismiss clears it at once. A person watched all 3 of the
checklist's boxes. Three live findings about the pill, planned for M27: Dismiss on one of
several jobs closes the list; clicking elsewhere doesn't close an open list (it closes 10 s
after the pointer leaves); and with a job running, the label says only "1 running" and hides
the done ones. **2934 tests green across 132 files, 96 skipped.** See
`docs/M26-live-checklist.md` and `spec.md` §9 (M26).

**M25 (three live findings from M24; Escape and an outside click on a running instruction) is
closed (22 Oct 2026), after a live run by a person and a loopback-recorded scripted run, with
named gaps.** "Read the rest" survives a short answer in between and says it is from the earlier
answer; "what's the time" gets one short sentence; Escape cancels an instruction that has not
started yet; an outside click sends a thinking instruction to the status pill; and every detach is
logged with what caused it. A person watched 4 of the checklist's boxes; 3 more are covered by
the scripted run, 12 by tests only. One live finding, investigated: a finished background job
leaves the pill after about 10 seconds (M23's deliberate 8 s fade), and its result can't be read
after that. The fix is decided for M26: a done job stays in the pill until you've seen it. **2922 tests green across 132
files at its close, 96 skipped.** See `docs/M25-live-checklist.md` and `spec.md` §9 (M25).

**M24 (long speech plays to its end) is closed (22 Oct 2026), after a live run by a person and a
loopback-recorded scripted run, with named gaps.** Speech over 15 s is no longer treated as
finished at 15 s; an utterance waiting behind a playing clip is no longer dropped as stale; and a
blocked microphone is now reported instead of looking like a recording. A person heard 3 of the
checklist's boxes; 9 more are machine-verified from what reached the speakers (WASAPI loopback);
2 were not run. Four live findings, none a regression, went into M25. **2870 tests green across
127 files at its close, 96 skipped.** See `docs/M24-live-checklist.md` and `spec.md` §4d and §9 (M24).

**M23 (background jobs, the status pill, the needs-you chime) is closed (22 Oct 2026), after a
live run by a person, with named gaps.** A person watched 12 of the checklist's boxes; 25 more are
covered by a scripted run against the real app or by tests; 5 were not run. One live finding
(a stale "confirmation waiting" line) is fixed; one long-speech timing bug is recorded as an
open limit. **2824 tests green across 124 files at its close, 95 skipped** (the opt-in real-model evals). See
`docs/M23-live-checklist.md` and `spec.md` §9 (M23).

**M22 (Slack bot-token mode) is closed (13 Oct 2026), after a live run by a person.** Messages
go to the channel you name, checked against Slack's own channel list before any dialog; webhook
mode is unchanged. It was 2206 tests across 95 files at M22's close, and 2242 across 98 after
the follow-ups after it.
What was watched, what is covered by script or test only, and what the live run found are in
`docs/m22-live-checklist.md`; the design and its known limits are in `spec.md` §6f.

**M20 (a second connector, GitHub issues) is ticked after a partial live pass (10 Oct 2026).**
A person saw the three tools work, including one real create; the form handoff the server's
source describes did not fire. It is also tested headless, and its read paths were checked
against GitHub's real server, read-only. The Gmail → GitHub → Slack chain has since been run
and works; its declines have not. **Not run live:** the failure wording. The choice between
two trackers is half run: an instruction naming no tracker picked Linear, once. Also not
verified: part of the mutation pass
(nine rules were broken one at a time and each was caught — some of the pinned arguments and
the transport rules were not); and how often a model picks GitHub when asked to (it did in the
live chain runs; the eval has no phrase that names GitHub). The plan eval, re-run once with both
trackers on the menu, matched 27 of 28 against M19's 28 of 28: no call chose a GitHub tool, and
the one miss was the right plan written with a `functions.` prefix the app strips. See
`spec.md` §9 and `docs/M20-live-checklist.md`.

**M19 (MCP + Linear) has been run live and is ticked, with named gaps (1214 tests, 63 files).**
A person saw the Gmail → Linear → Slack chain work end to end, the confirm dialogs for steps 2
and 3 fully visible, and "file this bug in linear and tell the social channel" plan three steps
with the real email — once. (The 3-of-3 figure further down is the eval's, not a person's;
what was on the clipboard for the one live run wasn't recorded.) The pass
found three bugs no test caught, as every milestone from M10 on has. The covered confirm dialog
is fixed. **The plan-choice problem is reduced, not fixed:** with an email open and other text
on the clipboard, the model still sometimes offers to file *the clipboard* — seen live once after
the fix below, and in 1 of 12 eval trials with long clipboard text. The confirm dialog shows the
text in full, which is what caught it. **Since then: wording, a confirm label and a log line
have shipped, and the live re-run passed (2026-10-09).** What "this" means is now decided by the verb —
summarize, rewrite, translate, explain and fix use the clipboard; file, log, reply to and
forward use the open email (since M36, "explain" left that list, and a question about something
named on a screenshot, such as "this chart", is about the screen) — and when an issue *would* be filed from your clipboard while an
email is open, the confirm says "from your clipboard text" in its first line. Measured: the
failing case 10 of 10, "summarize this" unharmed — and, live, with a long bug-related
clipboard and the email open: the bug was filed from the email, "summarize this" summarized the
clipboard, and "reply to this and send it" drafted a reply to the email. That improves plan
choice; it cannot make it
certain, and the confirm dialog is what is relied on — if the description isn't what you
meant, cancel. **Not run live, covered by tests only:** the decline and failure cases, the long-email
dialog, the injected-instruction email, and the `functions.` prefix rule.
`docs/M19-live-checklist.md` has the record, including which boxes are still open.

What's proved headless: the MCP protocol is *not* faked — tests run the official SDK's real
client against its real server over an in-memory link, with Linear's behaviour transcribed from
a recon run against the live server. Covered: argument validation (an `id` on create is refused
and never sent), closed-world config, tier rules, drift, every connector failure as the real
error type, an instruction-shaped email and an instruction-shaped ticket both treated as text,
a declined confirm stopping the chain, a failed middle step meaning Slack never runs, and a
20,000-character description shown whole.

What a script checked against the **real** workspace, read-only: both Linear reads work through
this app's own adapter, and the arguments the code fixes are accepted by the live schema.

What nobody has seen yet: whether the model picks a three-step plan for "file this bug and tell
the team" (the known weak spot — a worked example was added to help, and an opt-in eval measures
it), what title it writes, how the long confirm dialog behaves in a person's hands, and a real
issue being created through the app. **No test or script ever creates a real Linear issue** —
that happens once, by hand, from the checklist.

**The live pass has started, and found its first bug on the first chain (2026-10-09):** step 3's
confirm dialog opened *behind* the instruction bar, with its text and both buttons covered. The
bar is always-on-top and had only ever been kept clear of the dialog by happening to lose
focus — which a chain's step result prevents. Fixed: the dialog is now attached to the bar
window so Windows keeps it on top, and the bar steps out of the way for as long as any confirm
is up. A script measures the result (`npx electron scripts/confirm-zorder-recon.cjs`); a person
re-checking it is still owed, and is in the checklist.

**Two more from the same live pass, both about the plan the model writes.** Asked to "file this
bug in Linear and tell the social channel" with a bug email open, it sometimes skipped reading
the email — once filing an issue with a description it made up, and, with unrelated text on the
clipboard, planning to file *the clipboard*. The planner had no way to know an email was open.
It is now told one thing, and only when it is true: **"An email is open in Gmail."** Never the
subject or the sender — that is someone else's text, and the planning prompt is the one place
text is treated as instruction. Measured with the opt-in eval: 0 of 3 plans read the email
before, 3 of 3 after, and "summarize this" still means the clipboard. The same run surfaced the
model writing a tool name as `functions.linear__create_issue`; that prefix is now forgiven when,
and only when, what is left is exactly a tool on the menu. Both need a live re-run.

**One known gap, deliberately not fixed in M19:** a *standalone* "send these to the team" shows
a short preview and then reformats your notes through the model *after* you approve. Inside a
chain that's fixed — the message is sent exactly as shown. Outside one it's on the follow-up
list (`spec.md` §9).

**M18 is code-complete and has never been run by a human (944 tests, 55 files).** That's stated
first because it's the most important thing to know about it. Every milestone from M10 on
produced at least one live bug no fixture caught, and M18 adds a command to the **same**
PowerShell input host that dictation depends on — so the first item on
`docs/M18-live-checklist.md` isn't a feature check, it's a regression check that dictation still
types.

What *is* proved deterministically: the app catalog refuses every near-miss a fuzzy rule would
have accepted ("spotifyy", "spot", "notepad.exe", "my music player"); `APPS_EXTRA`'s fifteen
rejection classes each produce their exact sentence and leave nothing in the catalog; the six
virtual-key codes are asserted against literals **written independently in the test**, with a
dedicated check that volume up and down can't be transposed; a repeat count is honoured only for
the volume keys, because five presses of `mute` would land back where they started and five of
`next` would skip five tracks; and thirteen encoding cases prove no `searchSpotify` query can
retarget the URL off `open.spotify.com`.

What only a keyboard can tell us: whether a synthetic `VkEvent` actually moves the volume and by
how much (the 2%-per-press figure is from documentation, and the default of 5 was chosen from
it); whether 15 presses at a 40 ms gap leaves a stuck key, since that gap was measured for
`KEYEVENTF_UNICODE` events, which are a different signal to Windows' key-repeat handling; which
app a media key actually reaches; and — as always — **which tool the model picks**, which no
test here can speak to, because every test drives tool choice through `FakeLLM`.

**Chaining — the machinery is proved, the model's judgement is not (M17).** Everything
deterministic is tested: steps run in order; `{step1}` reaches step 2 carrying the earlier step's
real text; a skipped-back `{step1}` from step 3 resolves to step 1 and *not* step 2; the
substitution happens before the gate, so the confirm dialog is asserted to name the real argument;
a fourth step, an unknown tool, and a forward reference are each refused with **nothing run and
nothing announced**; a mid-chain refusal stops the chain and reports 1 of 3 done and 2 and 3 not
run; intermediate results are shown but provably not spoken. A chain of the **real** registry
(`readSchedule → addToPage`, against the fake calendar and fake Notion) is asserted to carry the
actual formatted listing across the step boundary, so the suite isn't only testing purpose-built
tools against itself.

The pending-confirm guard has its own regression test at **step N of N** — the one place a
mistake here would reproduce the M14 near-miss. It uses a confirm that genuinely *blocks*
(`MockShell.holdConfirm`), because a fake that answers instantly can only prove the guard was
consulted, never that it held while the dialog was up.

**What that does not prove:** that a real model chains when it should and doesn't when it
shouldn't. The prompt is deliberately lopsided against chaining, but "does gpt-5 wrap a
single-tool request in a plan?" is a live question, and so is whether it writes `{stepN}` into
sensible argument positions. Unverified until someone runs it.

**One live bug it did find, and this is the one that ran that question for real.** The exact same
instruction, run twice, produced two different outcomes: once the model tried to bundle
everything into a single response with more than one tool call in it, and both provider clients
used to keep only the first and silently drop the rest — the tool that ran spoke normally, then
the run just stopped with nothing on screen and nothing logged. Fixed by refusing out loud the
moment a response contains more than one tool call, instead of guessing which one to run
(`core/llm/toolChoice.ts`). See `spec.md`'s M17 proven-vs-live-only section for the full account.

**A second, on how the plan preview reads.** On a chain whose steps all finished fast, the
preview text was replaced by step 1's result in well under a second — not long enough to read.
The spoken narration was fine both times (audio plays out at its own pace regardless of how fast
the planner runs); this was screen-only. Fixed with a minimum, adaptive read-time hold — 2.5s,
minus however much real time the narration already took — so a chain that's already slow for a
real reason is never delayed further on top of it.

**A third: the 3-step cap couldn't actually be tested live, at first.** Six attempts at a 4-step
chain all failed — safely, never as anything misleading — but before ever reaching the step-cap
refusal itself: the model ran out of reasoning-token budget trying to plan that many steps, the
same failure class the app already catches cleanly as "I ran out of room," just never previously
exercised by a request this size. Raised the token budget (4096 → 8192) so a plan attempt has
enough headroom to actually finish forming and reach the cap that's supposed to catch it.

**Verified deterministically (798 tests across the suite at M17 — history; these among them):** tool routing, the registry guard against hallucinated
tools, memory resolution, version-on-conflict, decay, the correction loop end to end, the confirm
gate (**"no" provably sends nothing** — the fake sender is asserted to have received zero calls),
failure-after-confirm, graceful refusal, and `LLM_PROVIDER` selection/error handling.

**Voice — mechanism verified, speech not.** Every state transition is asserted directly,
including the decided edge cases: typing cancels the recording **silently** (no message, no stray
transcript), the 90 s cap releases the mic without transcribing while `Enter` still runs what you
said, a second `Enter` during transcription never starts a second run, and every failure — blocked
mic, whisper crash, blank transcript, sub-300 ms clip — returns to `idle` with the hotkey still
live. The load-bearing test is that a dictated instruction produces an `action_log` row
**indistinguishable from a typed one**, and that a dictated irreversible action still stops at the
confirm gate.

**One measured bug, found and fixed.** Live use felt slow, and typed input was affected too —
which pointed at the shared path, not at voice. `showInput()` was registering a fresh IPC listener
per call and only removing it on submit or Escape, so clicking the bar away stranded one. Measured:
five abandoned openings left five stranded listeners, and the next single keystroke fired **six
concurrent planner runs — twelve LLM calls, six `action_log` rows, and six executions of the
chosen tool.** (Had it routed to `sendMessage`: six confirm dialogs, six Slack posts.) The resolver
now lives on the shell instance behind one persistent listener, and every way of hiding the bar
ends the capture. Re-measured after the fix: **one run, flat listener count.** Details and the
before/after table are in [`spec.md`](../spec.md).

That fix is now **pinned by a test rather than by care**. Cleanup is bound to the window's own
`hide`/`closed` events instead of to one method, so a future direct `window.hide()` cannot quietly
reintroduce it, and `tests/WindowsShell.capture.test.ts` opens and hides the bar 20 times across
all five hide paths asserting the listener count never moves. Both failure shapes were verified to
actually turn it red.

**A silent failure that no longer is.** `chooseTool` asked for 1024 tokens, but on a reasoning
model the reasoning is spent from the same allowance the tool call must fit in — so a long think
could return no tool call, and the app reported that as *"I don't have a tool for that"* and filed
it in the miss backlog as a missing capability. Both wrong, and invisible. The budget is now 4096,
and truncation is its own outcome (`{ kind: "incomplete" }`) that surfaces the real reason and
stays out of the build-next backlog.

While the planner works, the bar shows **thinking…** with three bouncing dots — a 6–13 s wait that shows work reads
very differently from one that looks frozen. It makes nothing faster; it makes the time legible.

**Baseline latency is the model, not the app.** Measured end-to-end: `chooseTool` 3.4–8.8 s,
`complete` 2.5–6.1 s, whole instruction 6.5–12.7 s — while hotkey → bar visible is 5–40 ms. `gpt-5`
is a reasoning model and dominates every run; if instructions need to feel faster, that is the
lever, not the shell.

**Not verified: anything requiring a real microphone or model** — transcription accuracy and CPU
latency, Windows 11 mic permission, the 48 kHz→16 kHz resample against a real device, and whether
tap-to-toggle *feels* right in practice. The fakes prove the machinery, not the speech.

**Live-verified: OpenAI / `gpt-5`.** A real run surfaced a genuine gap and it's now fixed: a
correction that names its subject ("no, my dashboard is actually `<url>`") always routed to
`remember` correctly, but a *bare* correction ("no I meant this `<url>`") was inconsistent —
`chooseTool` had no memory of the previous instruction, so the model sometimes declined,
sometimes mis-fired `openTarget`. Fixed by giving the planner one turn of state: `ActionLog.getLast()`
is now passed into every `chooseTool` call, scoped strictly to resolving a correction/pronoun in
the current instruction (`src/core/planner.ts`, `src/core/llm/prompt.ts`). Re-verified 3/3
consistent after the fix. Slack send (confirm gate → format → real webhook POST) also confirmed
working live.

**Not yet live-tested: Anthropic / `claude-sonnet-4-6`.** It's implemented against the exact same
`LLMClient` interface and typechecks, but nobody has run it against a real Anthropic key yet — flip
`LLM_PROVIDER=anthropic` in `.env` to try it. Until that happens, treat it as
implemented-but-unverified, not proven.

If correction-routing ever misfires again, the fix belongs in the **`remember` tool's description**
(`src/core/tools/remember.ts`) or the previous-turn framing in `src/core/llm/prompt.ts` — **not**
in the planner's control flow.

**M11, live-verified against a real Notion page.** The mechanism this milestone rests on was
tested directly before being shipped: JS-level `.click()`/`.focus()`/`document.execCommand()`
calls report success on Notion's editor but save nothing — confirmed across several distinct
approaches — while real CDP-level mouse and keyboard input works. A single multi-line
`insertText` call also silently dropped everything after its first newline; a real Enter
keypress between separately-typed lines does not. The **shipped** `ChromeNotion` class (not a
throwaway script) then appended real, verifiable text to the live page end to end, and a live
Gmail regression confirmed the `core/browser/` extraction broke nothing. Not yet proven by
anything short of more live use: behavior on a locked/read-only page (none was available to
test against — `appendToPage` verifies success by reading the page back rather than
pre-checking for one), and whether `Page.bringToFront`'s visible tab-switch is an acceptable
cost in daily use.

**M12 — mechanism verified once, manually; the full state machine proven, real keystrokes
not.** `SendInput` + `KEYEVENTF_UNICODE`'s exact P/Invoke shape (the nested-type array
construction, `Marshal.SizeOf`, the struct layout) was checked by hand outside the test suite
before being shipped — deliberately via a **zero-length** `SendInput` call plus a read-only
foreground-window query, so the verification step itself could never inject a keystroke
anywhere. `DictationSession`'s state machine is pinned the same way `VoiceSession`'s is: the
begin → recording → transcribing → inserting → idle order; a focus change between speaking
and typing refusing outright with the transcript preserved, never guessing it's still safe to
type; a short/blocked write becoming a thrown refusal rather than a silent partial type; the
30 s cap releasing the mic without acting; and — the specific regression this milestone's own
`WindowsShell` change was for — Escape, a direct `window.hide()`, and the window closing all
correctly cancel a dictation session that never called `showInput()` at all, something the
pre-M12 code had no way to do since its only guard was "is a typed-text capture pending".
**Not yet proven, and only a live run can prove it:** that real keystrokes land correctly in
real targets (a terminal, an IDE with its own autocomplete, Word/Excel specifically, since the
hotkey list was chosen around avoiding exactly those apps' own shortcuts), that the
elevated-window refusal fires the way the design assumes, and whether the 30 s cap is the
right length in practice.

**M12.1 — the gesture changed after the first live test, same proof structure as M12.** Live
use surfaced the original same-hotkey toggle as the wrong mental model — people reflexively
reach for Enter, the way the instruction bar already works. `DictationSession` now matches
`VoiceSession`'s own `begin()`/`finish()` shape, with `finish()` firing on a **global** Enter
press (`WindowsShell.armStopKey`/`disarmStopKey`) armed only between `begin()` and the session
returning to idle. Proven deterministically (11 tests): the arm/disarm lifecycle fires exactly
once per session regardless of which path got it back to idle; a stray Enter before any
recording has started is a harmless no-op; firing the REAL "Return" accelerator (against the
actual `WindowsShell`, not just a mock) runs the whole stop → transcribe → type sequence and
then frees Enter for every other app; Escape still cancels independently. The mutual-exclusion
guard was also widened and re-proven: the dictation hotkey now stays blocked for the
instruction bar's whole open lifetime, not just while its own voice capture happens to be
recording — closing a gap that was harmless under the old toggle (which never touched Enter)
but became a real one once Enter became a trigger both flows reach for. **Not yet proven:**
whether capturing Enter system-wide for a recording's duration feels right in daily use, and
whether the global "Return" registration itself ever collides with something else that already
owns it (logged, but never hit).

**M12.2 — four fixes straight from live use, no new tests needed.** Unlike every earlier
dictation milestone, these landed from testing directly rather than being planned first: a
faster `Ctrl+M` hotkey candidate; the cap raised 30s → 90s (30s was cutting off longer
dictated thoughts) plus a 10s pre-cap warning, with the cap-reached message now deriving its
wording from the actual configured length instead of a literal `"30s"` that would otherwise
have silently gone stale; a real double-`finish()` race fixed by claiming the session
(`enter("transcribing")`) before the first `await` — Enter's global callback firing twice for
one physical press had let two concurrent `finish()` calls both pass the guard and race into
typing, producing genuinely interleaved, duplicated-letter text; and `WindowsInputInjector`'s
chunking tightened from 25 chars/8ms to **1 char/40ms** after live testing produced real
OS-level character repetition ("mmmmmm") at the faster pacing — `KEYEVENTF_UNICODE` events
carry no virtual-key code, so a fast enough stream of them can trip Windows' own key-repeat
handling. That last fix has a real, undisputed cost: longer dictations now visibly take longer
to type out. The existing test suite (no new tests) caught one regression from the race-
condition fix before it shipped — a leftover, now-duplicate state transition that double-
emitted "transcribing" and failed an existing ordering assertion — proof the coverage from
M12/M12.1 was still doing its job. **Not yet proven:** whether 1 char/40ms is the right
trade point or something less costly would still fix the repetition, and whether the
double-`finish()` race has any trigger besides Enter's observed double-fire.

**M13 — proven against fakes, not yet live.** The three calendar tools, the argument-dependent
risk tier, and the OAuth refresh logic are all covered deterministically (71 tests): every
refusal, the escalate-never-de-escalate rule, resolve-the-tier-exactly-once, declining a
`dangerous` create provably creating nothing, and — the one that decides every tier —
that Google listing you as an attendee on your own event maps to **zero** guests. Two bugs
surfaced during the build, both from tests rather than live use: a derived end time coming back
in UTC while its start was `+05:30` (same instant, so nothing broke — which is why it was worth
fixing before it hid something), and a refresh token that could reach an error message through
an interpolated network-error string, now redacted.

**Then the first live run found two more, both in the one file that had no tests.** Every
calendar instruction reported the connection as *revoked* while a manual token refresh with the
same credentials returned `200` — so the answer had to come from the actual HTTP responses, not
from the code path that produced the verdict. (1) `calendarTimeZone()` read
`GET /calendars/primary`, the **Calendars** resource, which the `calendar.events` scope doesn't
grant: `403 ACCESS_TOKEN_SCOPE_INSUFFICIENT`. Since that's the first call in almost every path,
*everything* failed on its opening request. The timezone now comes from the events listing's own
envelope — same scope, and usually no extra request at all. (2) Every 403 was being read as a
revocation, which is what made the first bug unreadable: it told you to reconnect, and
reconnecting asks for the *same* permissions, so it could never have worked. 403s are now
classified by reason, and `insufficient-scope` joined the named auth failures.

The lesson is narrower than "test everything". Leaving that file untested was right for request
*shaping* — only a real API can verify that — and wrong for error *classification*, which is
ordinary logic that happened to live in the same file. That logic is tested now; the shaping
still isn't, because it still can't be.

**A third live bug, and it was the one predicted.** "move the test one meeting to 8pm" found
nothing; "move test one to 8pm" worked. Google's `q=` ANDs its search terms, so the two words
added to make an English sentence became two more things the event had to contain — and the
tool description had *told* the model to pass the user's own phrasing, article and all. Now the
description asks for the event's name, and the search tries the exact phrasing first, retrying
without filler words only when that misses. That order matters: an event genuinely called "Team
meeting" matches on the first attempt, so "meeting" is only ever stripped when the alternative
is refusing outright. `FakeCalendar` had hidden it by matching on substrings, which made the
working and failing phrasings behave identically; it now mirrors the real AND-of-terms rule.

**Still not proven:** whether the filler list matches how this user actually speaks, and whether
the model reliably turns "tomorrow at 3" into a correct ISO instant now that the prompt carries
a clock. That change is proven to *render*, not proven to *work*.

**M15 was rejected and rebuilt as M16 — vision proposing coordinates directly was measured wrong,
so grounding moved to Windows' own accessibility layer.** M15's numbers stayed true to what was
tested (they're preserved in git history and in `spec.md`'s M15 write-up as the record of why the
approach was rejected), but the pipeline they describe no longer exists in this tree: no
screenshot, no `VisionLocator`, no `SMALL_TARGET_PX`. What follows is what replaced it.

**The inversion.** UI Automation — the same accessibility layer screen readers use — enumerates
the target window's controls with exact rects, deterministically. Code filters, deduplicates and
numbers them. The model's *entire* output is one integer, picking a candidate off a list this
process built. It can still be the wrong integer — a semantic error — but it can no longer be off
by 208 pixels, which is what M15's model did on real Windows chrome: pointed at the tab one over,
or ~208px onto a neighbouring toolbar icon, confidently.

**Proven deterministically (100+ tests, no PowerShell for most of the build).** Filtering, dedup
and numbering against eight fixtures — six transcribed from real UI Automation dumps, two
synthetic and labelled as such — including a byte-for-byte proof that the narrowing condition
used in production loses zero real candidates against pulling the whole tree. The settle decision
(is this window's control list still loading, or genuinely this small?) as a pure state machine
with no clock. The choose prompt and its parser against every malformed reply shape. Native-pixel
→ DIP geometry with hand-derived literals on the machine's real 1.5×-scaled display, including a
test that asserts the *specific wrong answer* an un-translated origin would produce. The
load-bearing assertion, carried over from M15 unchanged: **`screen.pointed` stays empty on every
refusal path** — an answer the gate doesn't trust must never become a marker.

**Then proven against the real PowerShell host, not just fakes.** All three of M15's failure
cases — the File menu, a specific tab, a toolbar button — re-verified at their exact rects on
live Notepad and Explorer. This step alone found two real bugs no fixture could: PowerShell's
`-Command -` invocation does not reliably deliver commands over stdin (fixed by writing the host
script to a file instead), and enumerating a window's whole control tree costs *seconds*, not
milliseconds, until the query is narrowed at the source — an 11× speedup with a proof that
nothing real was lost by narrowing it.

**Then driven through the actual app — real global hotkey, real keypress, not a script.** All
nine live-verification checks passed by hand, but getting there found two more bugs that only a
human at the keyboard could have caught:

- **The foreground-window snapshot was reading the app's own command bar, every single time.**
  It fired-and-forgot before the bar opened; the read always resolved *after* the bar had already
  taken focus, so the app answered every question about itself. Not a race — it could never have
  worked. Fixed by awaiting the snapshot (pre-warming the reader at startup so that costs ~15ms,
  not ~1s), and having the reader refuse to name one of the app's own windows even if asked.
- **The marker was one call behind.** Its position travelled in a URL hash; a hash-only change is
  a same-document navigation in Chromium, so the overlay's script — which reads its position once
  at load — never re-ran, and the marker kept showing the *previous* answer. Every new question
  wrong, every identical repeat right — more dangerous than "always wrong," because a first
  answer looks authoritative and nothing on screen suggests it's stale. Fixed by moving the
  position into the query string instead (forces a real navigation) plus a nonce.

Live testing also reshaped two refusal messages: a raw COM exception was reaching the UI
verbatim through the `unreadable` path (the host now returns classified codes, never engine
text, and retries once); and a disabled control was being filtered out of the candidate list
entirely, which collapsed "it's there but greyed out" into "I couldn't find it" — disabled
controls are now kept, shown to the model marked as disabled, and refused with their own honest
wording. A five-column Explorer window also showed that naming ambiguous candidates by
left-to-right ordinal ("3rd from the left") technically worked but made the reader count
columns; candidates inside a labelled container are now named by it ("under \"Date modified\"")
instead.

**Still not verified: multi-monitor**, for lack of a second display to test on — the arithmetic
is unit-tested against hand-derived values including the specific wrong answer a buggy version
would produce, but nothing has run against real hardware. **One refusal's live wording was never
provoked**: every attempt to catch a window's accessibility tree in its bare, pre-population
state found the tree had already woken up by the time the hotkey landed — the same "populated an
hour later" behaviour that is *why* the refusal is worded in the present tense rather than as a
permanent claim about an app.

---

## Scope

v0 is deliberately small: one instruction → one plan → one action. **Voice was added in M7**, after
v0 was complete — deliberately in that order, because voice is only a second way to produce the
instruction string, and it was worth building only once the string reliably produced the right
action. It changed nothing in `/core`.

**M10 added acting inside one app** — Gmail in Chrome, via the DevTools Protocol, finding
controls by role and accessible name. Deliberately one app: the writing half
(`src/core/compose.ts`) is app-agnostic and free to reuse, but the finding half needs real
verification per app, and "works everywhere, reliably nowhere" is the failure this project has
been avoiding since day one.

**M11 added a second app — Notion in Chrome, one page, append only** — specifically to test
whether that split was real. It mostly was: the generic browser transport
(`src/core/browser/`) and a genuinely shared writing core (`src/core/composeShared.ts`) both
came out of it clean and reusable. What did NOT transfer: `compose.ts`'s reply-shaped rules
(a note needs no greeting or sign-off), the three-tool draft/revise/send shape (Notion has no
staging area to build the other two around), and — the biggest surprise — the *mechanism*
itself. Gmail's compose box takes ordinary JS calls; Notion's editor silently ignores them and
needs real CDP-level input instead. Even the safety RULE ("resolve every target structurally,
refuse on ambiguity") only partly transferred: Notion exposes no ARIA roles on page content at
all, so the identification strategy had to become `data-block-id` + document order rather than
role + accessible name.

**M13 added a real API integration rather than a fourth thing to drive** — Google Calendar,
over HTTP. Not a reversal of the DOM approach: Gmail and Notion needed a browser because the
deliverable was a live, editable draft you could read before it went anywhere. A calendar event
is structured data, so there's nothing to edit in place and nothing a DOM buys. It also forced
the first real change to the risk model since M10 — a tier that depends on the *arguments* of a
call, because an event with guests emails them the instant it exists and there's no later
"send" left to gate.

**M12 added acting outside any browser at all — system-wide dictation.** Deliberately the
narrowest possible slice of "act on the OS": one operation (insert text at the caret),
triggered by a hotkey the model never sees and never chooses, so none of the tool-choosing
machinery M10/M11 needed even applies. It's the generalization the Gmail/Notion CDP work
always implied — real device-level input beats JS calls a target can silently ignore — played
on the one surface Chrome's DevTools Protocol can't reach: everything that isn't Chrome.

**M15 added the half of screenshot-driven computer-use that doesn't click.** It's the first
capability that acts on a model's *guess* about pixels rather than on something structurally
resolvable — and the first that sends the user's screen off the machine, which is why it's the
only one behind an explicit opt-in rather than behind "did you configure the thing it needs?".
Both of those are only acceptable because of what it doesn't do: it draws a marker and stops, so
a wrong answer costs you a glance rather than a click. The checkability that Gmail and Notion got
free from the DOM had to be manufactured for pixels instead — a set of rules about what a
*certainly wrong* answer looks like, every one of which refuses rather than nudges.

**Still not built:** auto-clicking anything the vision model identifies (deliberately — see
above), scrolling to find something off-screen, open-ended agent loops (M17 chains a *fixed*
plan of up to three existing tools decided in one call — what's still missing is the model
choosing its next move after seeing each result, plus branching and anything that outlives the
instruction),
any MCP connector but Linear and GitHub issues (and only three tools of each — no editing,
closing, comments or labels, and no GitHub search),
local stdio MCP servers, Slack DMs, macOS/Linux, any email app but Gmail-in-Chrome, any page editor
but Notion-in-Chrome (and only the Chrome tab, not the Notion desktop app), search/navigation
within either app, and any dictation cleanup/rewrite pass (raw transcript only — see `spec.md`
§4c for the seam left for a later milestone). Those are architected for (behind `OSShell` /
`VoiceShell` / `InputInjector` / `GmailSurface` / `NotionSurface` and the tool registry) but not
built.
