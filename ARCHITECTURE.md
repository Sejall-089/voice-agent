# ARCHITECTURE.md — Voice-Action Agent

Documentation of how the app is put together and how a request flows through it.
All diagrams are Mermaid, so they render directly on GitHub / most Markdown viewers.
For scope, stack, and build tasks, see `spec.md`.

---

## 1. One-line mental model

The app is a **translator**: it takes three inputs — what you *typed*, what you're
*looking at*, and what it *remembers about you* — and turns them into exactly one
concrete action.

```
instruction + context + memory  ──►  one exact function call  ──►  one result
```

Everything below is the machinery that makes that translation reliable.

---

## 2. Component architecture

Three layers own the work. The shell is thin and per-OS; the core and memory are
shared and portable. The LLM and Slack are external services the app talks to.

```mermaid
flowchart TB
    User(["You — one hotkey, then speak or type"])

    subgraph App["Your app"]
        direction TB
        Shell["OS shell (thin, per-OS)<br/>one hotkey · capture · run actions · UI<br/>+ voice capture"]
        Core["Core (shared brain)<br/>planner + tool registry"]
        Memory["Memory engine<br/>SQLite: facts · confidence · versions"]
        Shell --> Core
        Core <--> Memory
    end

    Whisper["whisper.cpp (local)<br/>speech → text · nothing leaves the machine"]
    Piper["Piper (local)<br/>text → speech · nothing leaves the machine"]
    Chrome["Chrome (Gmail + Notion tabs)<br/>DevTools Protocol · one debug Chrome,<br/>two app surfaces in it"]
    LLM["LLM (selectable: Anthropic/OpenAI)<br/>reasoning / tool choice"]
    Slack["Slack webhook<br/>the one external action"]
    Calendar["Google Calendar<br/>REST API · read, create, move"]
    Linear["Linear (M19)<br/>MCP over HTTP · a connector,<br/>not a hand-built surface"]
    UIA["Windows UI Automation<br/>via a PowerShell host · exact rects,<br/>names, control types · opt-in"]
    Screen["Pointing overlay<br/>draw a marker · never click"]
    OS["OS &amp; target apps<br/>browser, clipboard, any focused window"]

    User --> Shell
    Shell <--> OS
    Shell <--> Whisper
    Shell --> Piper
    Core <--> LLM
    Core --> Slack
    Core <--> Chrome
    Core <--> Calendar
    Core <--> Linear
    Core <--> UIA
    Shell --> Screen
    Core <--> Screen
```

**Where voice sits:** entirely in the shell, in BOTH directions. Input converts speech into the
same string the command bar would have returned and hands it to the same call site; output
(M14) takes text the core asked to have said and plays it. The core never learns either exists —
it requests speech as an *action*, exactly as it requests a notification, and a machine with no
synthesizer accepts that action and stays quiet.

**Where pointing sits (M15, regrounded on UI Automation in M16):** the window reader is a
*surface* the core reaches through `ToolDeps`, not a shell contract like the microphone —
because reading a window is a request/response and the `pointAt` handler needs the candidate
list back, where speech is fire-and-forget. Note what changed about the arrows: M15 had a
`Vision` box that received a picture of the user's screen. It is gone. `UIA` receives no image
at all — it is asked for one window's control names and rects, over a local PowerShell process,
and answers with text. It is still off unless `POINTING_ENABLED=1`: a smaller disclosure than a
screenshot, but still reading the contents of whatever window the user was last looking at, so
it keeps the same explicit opt-in `VISION_ENABLED` had rather than inheriting one from config
that exists anyway.

**Read it as:** you sit at the top; the stacked boxes are *your* app; the boxes on
the right are things the app uses but does not own. The shell is the only part that
knows it's on Windows.

### What each piece does
- **OS shell** — the hands and ears. Notices the hotkey, grabs context (clipboard
  text + active window), carries out local actions (open URL, copy, notify, speak,
  open an app, press a media key), and
  shows the command bar / result / confirm dialogs. Makes no decisions. This is the
  only layer you rewrite per OS, and it sits behind the `OSShell` interface.
  - **Two of those six actions carry a NAME, not a value, and that is the pattern to keep
    (M18).** `openUrl` carries a resolved URL because a URL is something the model can
    legitimately know and the shell can validate on sight. `openApp` and `mediaKey` carry *the
    name the user said* and *one of six key names* — because a command line and a virtual-key
    code have no such check, so the model never writes one. The names live in `/core`
    (`apps.ts`, `media.ts`) and the paths, protocol URIs and keycodes live beside the shell
    (`appLaunch.ts`, `mediaKeys.ts`), which is also what keeps `/core` free of both.
- **Core** — the brain, identical on every OS. The *tool registry* is the menu of
  things the app can do; the *planner* runs the loop that turns an instruction into
  one validated tool call.
- **Memory engine** — makes it *yours*. Resolves vague references before acting
  ("the team" → `#design-team`) and records facts after. This is the differentiator.
- **Gmail surface (M10)** — the first app the brain can act *inside*. Behind the `GmailSurface`
  interface like everything else external, so tests run against a fake tab. It finds controls by
  their real role and accessible name over the DevTools Protocol; it never clicks a coordinate,
  and it refuses outright when a control is missing or ambiguous.
- **Notion surface (M11)** — a second app in the same debug Chrome, behind `NotionSurface`
  (two methods, deliberately narrow — read the page, append to it). Notion's body content
  carries no ARIA roles at all, so it identifies the append target structurally by
  `data-block-id` and document order instead of role + name. It also can't act through the
  same JS-level DOM calls Gmail uses — see §4b for why real CDP-level mouse/keyboard input was
  required instead.
- **`core/browser/`** — the generic transport BOTH surfaces sit on: a hand-rolled CDP client
  (`CdpClient.ts`) and tab-selection logic (`tabs.ts`'s `pickTab`), pulled out of the
  Gmail-only code that first proved it in M10 once a second app (M11) needed the identical
  "don't guess which tab" rule.
- **Calendar surface (M13)** — the first surface that is an API rather than a browser, behind
  `CalendarSurface`. Not a change of principle: a calendar event is structured data with no live
  draft box, so a DOM would buy nothing. It is also what forced risk tiers to depend on a call's
  *arguments* — an event with guests emails them the instant it exists.
- **Speech (M14)** — two interfaces, not one. `SpeechSynthesizer` (`core/types.ts`, beside
  `Transcriber`) turns text into audio and is swappable — Piper now, a cloud voice later;
  `SpeechShell` (`src/main/shell/`) plays it and can stop it. `SpeechSession` sits between them
  holding the queue. What is said is *derived* from what is shown (`core/speech.ts`), never
  authored twice — see §4d.
- **Screen + UIA (M15, regrounded M16)** — two interfaces, split for the same reason speech's
  are: they fail differently and have different fixes. `ScreenSurface` (`src/main/screen/`)
  draws the marker and knows which display a rectangle falls on; `ElementSurface`
  (`src/main/uia/WindowsElements.ts`) reads a window's controls over a persistent PowerShell
  host. Between them sit two things that matter: `core/screen/elements.ts`, which turns a raw
  UIA tree into a filtered, numbered candidate list *before* any model is asked; and
  `core/screen/resolve.ts`, which refuses an answer it cannot trust rather than pointing at it.
  Inverted from M15 on purpose — the model picks a NUMBER off a list this process built, and
  never emits a coordinate, because M15 measured a vision model proposing coordinates directly
  and getting the wrong control on ordinary Windows chrome.
- **Connectors (M19)** — the generic counterpart to the three surfaces above. Each surface knows
  one app and was a milestone; a connector is one adapter (`core/mcp/adapter.ts`) that knows *no*
  app, plus a small definition per app pinning which remote tools this build will call. Linear is
  the first; GitHub issues is the second (M20; its chain is not yet run live), added to find what the
  adapter had assumed about Linear — see spec.md §6e, "The second connector". What comes out of the adapter is an ordinary registry `Tool`, so the planner, the
  gates and the chain machinery cannot tell a connector tool from a hand-built one — see §4f.
- **LLM / Slack / Chrome / Calendar / UIA / OS** — rented reasoning, the external actions, and
  the things the shell's hands touch. UIA is the only one gated behind an explicit opt-in rather
  than "did you configure it" — even though, unlike M15's `Vision`, it is never sent a picture of
  anything; reading a window's contents is still a smaller version of the same disclosure.

---

## 3. The planner loop (what happens inside the core)

The single path every command takes. Simple tasks skip the memory and Slack steps;
the skeleton never changes.

```mermaid
flowchart TB
    A["Instruction + context<br/>from the shell"] --> B["Build LLM request<br/>+ tool menu + plan"]
    B --> C["LLM answers once:<br/>one tool, or a fixed plan"]
    C -- "a plan (M17)" --> P{"Plan runnable?<br/>≤3 steps · known tools<br/>· backward refs only"}
    P -- "no" --> R
    P -- "yes" --> PN["Narrate the whole plan<br/>then, per step:<br/>substitute {stepN}"]
    PN --> E
    C --> D{"Tool in registry?"}
    D -- "no / declined" --> R["Graceful refusal<br/>log the miss"]
    D -- "yes" --> E["Resolve arguments<br/>look up in memory"]
    E --> F{"Args complete<br/>&amp; concrete?"}
    F -- "no" --> Q["Ask user / refuse"]
    F -- "yes" --> G{"Risk tier?"}
    G -- "safe / reversible" --> I["Run tool handler"]
    G -- "caution" --> N["Narrate first<br/>then run"]
    G -- "dangerous" --> H["Confirm first"]
    N --> I
    H -- "approved" --> I
    H -- "cancelled" --> X["Abort + log"]
    I --> J["Record in action log<br/>show result"]
    J -- "more steps left (M17)" --> E
    J -- "step refused (M17)" --> S["Stop the chain<br/>say how much ran"]
```

**What the model is told about the screen (M19).** The clipboard, and — when the Gmail surface
says so — one fixed sentence: "An email is open in Gmail." It is asked concurrently with context
capture under a short deadline, so a slow or missing Chrome costs an instruction nothing, and it
is a bare fact on purpose: nothing the email says reaches the prompt that decides what the app
does. A proposed tool name is canonicalised before the registry check — a leading `functions.`
(the provider's own namespace, which a model sometimes types into a plan) is dropped when, and
only when, the remainder is exactly a name on the menu.

**The one rule that matters:** the LLM *proposes*, the planner *disposes*. The
registry check, the validation, and the risk gates are deterministic code — the
model never gets to invent a capability or fire a dangerous action unchecked.

**Two steps were added to that path in M21, and neither is a new gate.**

- **Prepare** (after validation, before the tier). A tool may settle what a call will *actually*
  do — `sendMessage` formats its rough notes here — and the arguments it returns are the ones
  the tier, the dialog, the handler and the log all use. This is what makes a confirm dialog
  show the exact text that will be sent instead of a preview of the model's input. It runs
  before anything is approved, so it is handed only what it may touch: the context, the user's
  instruction as text, the model, a read-only memory. There is no sender or shell in that
  object.
- **Which arguments are references.** Memory resolution looks at *values*, so it could not tell a
  destination from a message. A tool now declares `referenceArgs`, and only those are resolved.

**For a plan, references are settled before step 1 (M21).** After the plan is found runnable
and before anything is narrated, read or confirmed, every step's declared references are
checked against memory. An unknown one used to surface at the step that needed it — after an
earlier step had already created an issue nobody was then told about. Now the plan does not
start. For a Slack channel the app **asks** instead of refusing — a real question in the command
bar, typed answer, at most two per chain — remembers the answer, and runs the plan unchanged.
The model is not consulted again, and the answer comes only from what the user types. An
argument that depends on an earlier step (`{stepN}`) cannot be checked in advance; that step
still refuses on the real value.

**Chained plans (M17) do not weaken that.** One instruction may resolve to a fixed, ordered
sequence of up to three *existing* tools — but the model answers **once** and is never consulted
again, so the step count is known before anything runs, and every step re-enters the same
`runStep` a lone instruction uses: same memory resolution, same validation, same tier resolution,
same two gates. There is no second gate implementation for chains to drift away from. A
`dangerous` tool is still `dangerous` at position 3 of 3, and three `safe` steps do not become
risky by being chained. A step that cannot run stops the chain where it stands; nothing after it
runs, and the app says how much of the plan did and did not happen. This is prompt chaining, not
an agent loop — the model deciding its next move *after seeing each result* is a different,
riskier shape and a separate milestone. See spec.md §5b.

**The preview is the app's words, not the model's (M29).** The plan is shown and spoken before
step 1. Each line is the tool's own `planPhrase`, written in code or in a connector's pinned
definition, so a step cannot be previewed as something it does not do. Until M29 each line was
the model's `describe`, and M28's live run showed "Capture the selected text unchanged" over a
`rewrite`. The model still writes `describe`, so the planning prompt is unchanged, but nothing
shows it, speaks it or logs it.

**The four tiers (M10, `core/risk.ts`).** A boolean `irreversible` was enough while every
action was either an undoable local transform or one Slack POST. Acting inside another app's
GUI broke that — most GUI actions have no undo — so the question split in two: *is it
recoverable* and *how much does it cost when it is wrong*.

| Tier | Example | What happens |
|------|---------|--------------|
| `safe` | read the open email | run |
| `reversible` | a clipboard write the user asked for, open a tab, save a new fact | run |
| `caution` | open the reply box, insert a draft | run, **after saying so** |
| `dangerous` | Slack post, Gmail Send, a fact that replaces a different value (M33) | **confirm first**, always |

The clipboard is not recoverable in itself: the app keeps no copy of what a write replaces. A
write sits at `reversible` only because the user asked for it. So inside a chain, where a step
may be one nobody asked for, `rewrite` writes nothing (M29).

Narration is what stands in for the undo that does not exist: by the time the reply box is
open there is nothing to roll back, so being told while it happens is the protection.

---

## 4. Request lifecycle — a concrete trace

"Send these meeting notes to the team." This sequence shows every hop, including the
memory lookup and the confirm gate.

```mermaid
sequenceDiagram
    actor You
    participant Shell
    participant Planner
    participant LLM
    participant Memory
    participant Slack

    You->>Shell: hotkey + "send these to the team"
    Shell->>Shell: capture context (clipboard notes)
    Shell->>Planner: instruction + context
    Planner->>LLM: instruction + context + tool menu
    LLM-->>Planner: tool: sendMessage<br/>{channel:"the team", text: formatted}
    Planner->>Planner: registry check — sendMessage exists ✓
    Planner->>Memory: resolve("the team")
    Memory-->>Planner: "#design-team" (confidence 0.9)
    Planner->>Shell: confirm("Send via your Slack webhook?<br/>(You asked for #design-team. …)")
    Shell-->>Planner: approved
    Planner->>Slack: POST webhook (formatted notes)
    Slack-->>Planner: 200 OK
    Planner->>Memory: log action
    Planner->>Shell: showResult("Sent via your Slack webhook. …")
```

**What that trace leaves out (M21).** Two things happen between "resolve" and "confirm", and
two are true of the confirm itself:

- **The message is settled before the dialog**, in the tool's `prepare`, and the dialog shows
  all of it. The handler sends that string and never calls the model. Where the text came from
  decides what "settled" means: a message the user gave in the instruction (`send "hello" to
  the team`) is sent **as written**, with no model call; text from the clipboard is
  **formatted** first. With nothing to send, or a formatter that answers with a request for
  the notes instead of a message, the call is refused and no dialog opens.
- **The channel is checked before the dialog**, and before the formatter: a name memory does not
  know is refused without costing a model call.
- **The dialog does not claim the asked channel as the destination.** A Slack *app* webhook
  posts to the one channel it was created for and ignores the channel it is handed. So the
  question names the webhook's own channel when `SLACK_WEBHOOK_CHANNEL` says what that is
  ("Send to #social via your Slack webhook?"), and otherwise only "your Slack webhook"; the
  channel that was asked for appears as a note. Channel names start to mean something with one
  webhook per channel, which is not built.
- **The approve button names the action** — "Send" here, "Create issue" for an issue — from a
  fixed string in the tool's code. Cancel is still the default and what Escape means.

**Correction follow-up ("no, I meant the design channel"):** the planner routes this
to the `remember` tool, which versions the old `team` fact inactive and writes a new
one. The *next* send resolves to the corrected channel. That behavior — a correction
that sticks — is the thing a plain prompt can't fake, and it's the flagship demo.
Since M33 the replacement is confirmed first (*Change what I remember for "team" from
#general to #design-team?*), because a misread correction could otherwise change a fact
silently. The same channel with or without its "#" ("social" for `#social`) is not a change
and asks nothing.

---

## 4a. Voice input — one hotkey, explicit state

Dictation is a *second way to produce the instruction string*, nothing more. **One** hotkey
opens the command bar and starts listening at the same moment, so you choose between
speaking and typing *after* the bar is up. `Enter` submits either way.

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> recording: hotkey opens the bar
    recording --> transcribing: Enter (nothing typed)
    recording --> stopped: 90s cap - mic released, audio held
    stopped --> transcribing: Enter
    recording --> idle: you start typing (silent)
    recording --> idle: Esc / click away (silent)
    stopped --> idle: Esc / click away
    transcribing --> idle: transcript returned to main.ts
```

Four properties are what make one hotkey safe rather than fiddly:

- **Typing silently cancels the recording.** No message, no stray transcript arriving behind
  the text you typed. Typing is not an error, so it must not produce output.
- **The 90-second cap releases the microphone but transcribes nothing.** Holding the mic open
  is the real harm; whisper work on audio you may never submit is waste. The bar says it
  stopped, and `Enter` still runs what you said.
- **Nothing ever fires on its own.** Every path to the planner goes through your `Enter`.
- **Every failure returns to `idle`** — blocked mic, whisper crash, blank transcript, clip
  too short. The hotkey is never left dead.

```mermaid
sequenceDiagram
    actor You
    participant Main as main.ts
    participant Session as VoiceSession
    participant Shell as WindowsShell + renderer
    participant Whisper as whisper.cpp (local)
    participant Planner

    You->>Main: hotkey
    Main->>Shell: showInput()
    Main->>Session: begin()
    Session->>Shell: startRecording()
    Shell-->>You: bar open, "Listening…"
    You->>Shell: Enter (nothing typed)
    Shell-->>Main: showInput() resolves ""
    Main->>Session: finish()
    Session->>Whisper: transcribe(clip)
    Whisper-->>Session: "send these notes to the team"
    Session-->>Main: the transcript
    Main->>Planner: runInstruction(...) - THE one call site
```

The load-bearing detail is that `VoiceSession` never calls the planner. `main.ts` **pulls** a
transcript and feeds it to the same `runInstruction` a typed instruction uses, so there is
exactly one planner call site and a dictated instruction is indistinguishable from a typed
one in the action log.

**One capture at a time.** `showInput()` keeps its resolver on the shell instance rather than
registering a listener per call, and every way of hiding the bar ends that capture. An
earlier design registered per-call IPC listeners that only a submit or an Escape could
remove, so clicking the bar away stranded one — and every stranded listener fired on the
next submit, running the planner once per abandoned opening. Measured at six concurrent runs
(twelve LLM calls) from a single keystroke before the fix.

---

## 4b. The Gmail reply flow (M10)

Read the open email, draft a reply in your tone, put it in the box, tweak it, send only on an
explicit yes. Two `caution` steps run on their own after announcing themselves; the one
`dangerous` step cannot.

```mermaid
sequenceDiagram
    actor You
    participant Shell
    participant Planner
    participant Tool as draftReply / reviseDraft / sendReply
    participant Gmail as Gmail tab (via CDP)

    You->>Shell: hotkey + "reply: can't make Tuesday, propose Thursday"
    Shell->>Planner: instruction + context
    Planner->>Planner: tool = draftReply, risk = caution
    Planner->>Shell: notify("Reading the open email and drafting a reply…")
    Planner->>Tool: run
    Tool->>Gmail: readOpenEmail (SAFE)
    Tool->>Tool: composeReply(instruction + email + stored tone)
    Tool->>Gmail: openReplyBox → setComposeText (CAUTION)
    Note over Tool,Gmail: the draft is written BEFORE the box is opened —<br/>a model failure leaves Gmail untouched

    You->>Shell: "make it shorter"
    Planner->>Tool: reviseDraft (caution)
    Tool->>Gmail: readComposeText — the LIVE box, so hand-edits survive
    Tool->>Gmail: setComposeText (no second reply box)

    You->>Shell: "send it"
    Planner->>Planner: tool = sendReply, risk = DANGEROUS
    Planner->>Gmail: read recipients + whole draft (SAFE, to describe it)
    Planner->>Shell: confirm("Send this reply to alex@…?" + the full text)
    Shell-->>Planner: approved
    Planner->>Tool: run
    Tool->>Gmail: clickSend
```

**Where the refusals are.** Every arrow into Gmail can end in an honest "no": no message open,
no reply box, more than one Gmail tab matching, a control that cannot be found, a control that
matches more than once. None of them fall back to guessing, which is what makes a Gmail redesign
show up as a refusal rather than a wrong click.

---

## 4c. The Notion page-writing flow (M11)

Read the open page, write a note in your tone, add it to the end. One `caution` step,
not three — Notion has no staging area and no send button to build the other two around.

The mechanism differs from Gmail in one load-bearing way: Gmail's compose box is an ordinary
browser-native `contenteditable`, so `gmailScript.ts` acts on it with plain JS
(`el.focus()`, `document.execCommand()`) run inside the page. Notion's editor was found, live,
to ignore those calls — they report success but save nothing. So `notionScript.ts` only
**finds** the append target (jsdom-testable, like Gmail's script); `ChromeNotion.ts` does the
**acting**, through real CDP-level mouse and keyboard input — the same signal a physical
device produces, issued from the outer session rather than from inside the page.

```mermaid
sequenceDiagram
    actor You
    participant Shell
    participant Planner
    participant Tool as addToPage
    participant Script as notionScript (finds)
    participant CDP as ChromeNotion (acts, via real input)

    You->>Shell: hotkey + "note that the launch moved to Friday"
    Shell->>Planner: instruction + context
    Planner->>Planner: tool = addToPage, risk = caution
    Planner->>CDP: readOpenPage (SAFE, to name the page)
    Planner->>Shell: notify("Adding a note to \"Launch plan\"…")
    Planner->>Tool: run
    Tool->>CDP: readOpenPage (SAFE)
    Tool->>Tool: composeNote(instruction + page + stored tone)
    Note over Tool,CDP: composed BEFORE anything is touched —<br/>a model failure leaves the page untouched
    Tool->>CDP: appendToPage(text)
    CDP->>Script: locateAppendTarget (SAFE — last data-block-id, never the page's own wrapper)
    CDP->>CDP: real click, real "End" keypress<br/>(never select-all — append-only invariant)
    loop each line of the note
        CDP->>CDP: real Enter keypress, then Input.insertText
    end
    Note over CDP: a single insertText with an embedded \n<br/>silently dropped everything after the first line — proven live
    CDP->>Script: readOpenPage again — VERIFY the text actually landed
    Note over CDP: Notion can report success on an operation<br/>that saved nothing, so success is confirmed, not trusted
```

**Where the refusals are.** No Notion tab open, more than one qualifying tab (narrowed to the
foreground one first — nearly every open Notion tab "has an editable page", unlike Gmail's
narrower "a message is open"), no real content block to anchor an append after, and — the one
new failure mode — a successful-looking write that the read-back can't confirm actually
happened.

---

## 4d. Voice output — the same moment, said and shown (M14)

The app speaks its narration, its confirm questions, and its results. Two things make that more
than "call a TTS API".

**Two representations, one source.** The screen keeps exactly the text it always showed; the
spoken line is *derived* from it by pure code. Nobody authors the same message twice, so the two
cannot drift when a tool's output changes.

Why not one unified string: the confirm dialog settles it. That text is deliberately
*exhaustive* — the whole draft, every attendee by name, never "and 2 others" — because it is the
last thing between an instruction and something irreversible. Terseness there would be a safety
regression, so speech gets its own shorter derivation and the dialog keeps its long one.

```mermaid
flowchart LR
    Tool["Tool result<br/>narration · confirm · answer"]
    Screen["Screen<br/>full text, unchanged"]
    Derive["core/speech.ts<br/>flatten · strip markup · say dates<br/>and times as words · cap"]
    Queue["SpeechSession<br/>one at a time"]
    Engine["Piper<br/>text → WAV"]
    Player["Renderer<br/>&lt;audio&gt;"]
    Held["SpeechStore<br/>what was held back"]

    Tool --> Screen
    Tool --> Derive
    Derive --> Queue
    Derive -. "the rest" .-> Held
    Queue --> Engine --> Player
    Held -. "'read them out'" .-> Tool
```

**Speech is an ACTION the core requests**, not a method on `OSShell` — the same shape narration
already had. A shell with no synthesizer accepts it and does nothing, so `/core` never learns
whether there is a speaker, exactly as it never learns whether there is a microphone (§4a). The
payoff: the whole speech *policy* is provable under `MockShell` with no audio device.

**What the engine actually needs, all measured rather than assumed** (`scripts/tts-recon.mjs`):
it mis-decodes non-ASCII unless spawned with `PYTHONUTF8=1`; it applies no time normalisation of
its own, reading "3:00" as "three zero zero" and dropping a dash between times silently; it takes
about five seconds to start because it reloads its voice every invocation. Every spoken date,
time and range is therefore built by us, not by it.

**Silence is a state, not a failure.** Nothing is lost when speech is cut off, because the full
text is on screen — which is what makes barge-in safe rather than destructive. So:

- either hotkey, or **Escape**, stops it instantly; the queue is dropped and work already in
  flight is invalidated, so audio synthesized just before an interruption cannot arrive just
  after it;
- the microphone is never open while the app is talking, enforced in the shell's
  `startRecording()` — the one chokepoint every path to the mic passes through — because
  otherwise whisper transcribes the app's own voice into the user's instruction;
- an utterance that has **waited** more than 8s is **dropped rather than said**: speech describes
  a moment, and a queue that always drains eventually will happily announce one that has passed.
  Time spent behind a clip that is still *playing* does not count as waiting (M24) — the user was
  listening — so a "Sent." queued during a 30 s read-out is said after it;
- a clip is **waited for as long as it lasts** (M24): `WindowsShell.play()` reads the clip's
  length from its WAV header and waits that long plus a 5 s grace for the renderer's report,
  never a fixed bound. Each clip is numbered and the renderer names the number when it reports,
  so a late report cannot end the next clip's wait; a barge-in settles the player's `play()`, so
  the wait ends the moment the sound does;
- while a confirm dialog waits, **both hotkeys are blocked and say so** rather than starting a
  second run over the top of an undecided one;
- while a confirm waits, **the confirm is in front of the island on purpose** (M19 live fix;
  M39e). The first live chain found the native dialog covered by the always-on-top bar — it had
  only ever been kept clear by the bar happening to lose focus. Since M39e the confirm is the
  app's own window (`main/confirm/ConfirmWindow.ts`), a new one per question, **owned by the
  island**: Windows keeps an owned window above its owner, and it is raised again after the
  jobs notch or the pointer overlay shows (measured in front at 9 of 9 points,
  `own-confirm-recon`). The island stays on screen under it, unfocused, saying "Waiting for your
  OK"; any capture and any open question are ended explicitly, and nothing re-shows or focuses
  the island while the confirm is up. The window answers once, only from its own page, with the
  request's nonce; closing it is No, and a crash, a failed load or no ready signal within 5 s
  fails the run as an error with nothing approved.
- **The app's own confirms** (Clear history, Delete all my data; M39g) use a second
  `ConfirmWindow` instance owned by the Voice Agent window, not the island, so they sit over the
  window the button was in. Delete all is drawn red (`tone: "danger"`); Cancel is still the
  default, and a window that fails to show is a No.

---

## 4e. Pointing — a guess a person checks (M15, regrounded on UI Automation in M16)

Every other surface this app acts through resolves its target *structurally*: Gmail by role and
accessible name, Notion by `data-block-id` and document order, the calendar by event id. That is
what makes them refusable — a control that can't be identified is never touched.

**M15 tried to get the same property out of pixels, and couldn't.** A vision model was asked to
answer WHERE a target was directly — a bounding box — and live testing found it confidently
wrong on ordinary Windows chrome: one tab over on a tab strip, ~208px onto a neighbouring
toolbar icon. That made vision the one place in the codebase where "the model proposes, the code
disposes" was broken: it was proposing WHICH control *and* disposing WHERE it is, in one
unauditable step.

**M16 gets the structural property back by inverting who does what.** UI Automation — the same
accessibility layer screen readers use — enumerates the target window's controls with EXACT
rects, deterministically. Code filters, deduplicates and numbers them. The model's entire output
is one integer, picking a numbered entry. It still draws a marker; a person still clicks it. What
changed is that a coordinate can no longer come from a guess.

```
"where's the send button?"
        │
        ▼
   planner picks pointAt { target: "the send button" }
        │
        ├─ narrate ─────────► "Checking the controls on screen…"
        │                      (caution tier — said BEFORE the window is read, not after;
        │                       names no target, which is only the planner's guess)
        ▼
   readSettledWindow()       probe → wait → enumerate, until the control list stops
        │                    moving (native: instant · Chromium: one 350ms settle)
        ▼
   buildCandidates()         filter + dedup + number — PURE, no model involved yet
        │
        ▼
   chooser.choose()          one bounded question: WHICH numbered entry?
        │                    the model never emits a coordinate
        ▼
   resolveChoice()  ──────►  refuse: none of these / ambiguous / out of range /
        │                            disabled / stale (switched away, or moved)
        ▼                            (and `screen.point` is never called)
   verifyTarget()             still the right window, at the right rect? (else: stale)
        │
        ▼
   toScreenRect()            native px → screen DIP, via a display looked up from the OS
        │
        ▼
   screen.point()            click-through overlay · never takes focus · self-dismisses
        │
        ▼
   "Pointing at \"Send\" — top right of Gmail - Compose."
```

**The tier is about reading the window, not the marker.** `clearPointer()` un-draws the
highlight completely, which would make it `reversible` — but the control names have already gone
to a model by the time that runs, and the tier has to describe the worse half. Hence `caution`,
and hence the narration — which says the true, smaller thing now: `pointAt` photographs nothing,
so it no longer claims to be "looking at your screen". (Since M36 the instruction itself may
carry a picture, taken at the hotkey and disclosed by its own setting; §4h.)

**No screenshot locates anything.** M15's privacy posture was built around a picture of the
screen leaving the machine. M16 sends control *names*, as text, and M15's capability —
`ScreenSurface.capture()`, the vision locator, the frame-size policy — is deleted from the tree,
not merely unused. *Since M36 a picture does go with each instruction again (§4h)*, and the
chooser sees it to understand the question; the rectangle still comes only from UI Automation,
and a coordinate never comes from a model.

**What is drawn, and when (M39f).** A new click-through window per marker
(`main/screen/markerLifecycle.ts`, taskbar finding 1.1), shown EMPTY, then released: a cursor
flies from the island on a curve, a ripple shows where it lands, it traces a box 3 px around the
control and rests at its bottom-right corner (on the taskbar: its tip on the box's right edge, the
tag above), all in #2B60E4. The geometry is pure (`core/screen/flight.ts`) and the page and the
island's keep-clear footprint both draw from it. *When* is decided in core
(`core/screen/pointingCue.ts`) from what the shell reports: the answer shown with no voice, the
voice starting the sentence that names the target, or the voice ending first; every wait has a
3 s fallback, so a marker is never lost, and the 15 s dismiss starts at the release. At the release
the window that was read is checked again (`main/uia/stillCurrent.ts`, M39 live finding P7): if the
person has moved to another window, the Voice Agent window included, nothing is drawn and the log
says why. Main
releases the page by calling its own function, as `flight-recon` did: no preload, no IPC.

**The taskbar is read too (after M37).** `ElementSurface.readTaskbar()` reads `Shell_TrayWnd` the
way a window is read, and its buttons join the list after the window's (`core/screen/taskbar.ts`,
`Candidate.surface`). A taskbar pick skips the "still in front" check and re-reads the taskbar
instead; an unreadable window falls through to the taskbar alone. spec.md §6d has the rules.

**Two pixel spaces are live, native and DIP, and the mapping is derived, never stored.**
`display.width / display.nativeWidth` spans them, the same shape M15's
`display.width / shot.width` used for image-px → DIP. `DisplayBounds` still carries no
`scaleFactor` field, for the same reason: it invites `x / scaleFactor`, which is correct on a
single display and silently wrong the moment a second one has a different scale factor. What
changed is the *origin*: M15 needed only a ratio, because both display and image origins were
effectively (0,0). M16's native rects can come from any point on the desktop, so the mapping
translates the physical origin (read from the OS, never computed) before scaling and adds the
DIP origin after — the multi-monitor case that is still unverified for lack of a second display,
same category of gap as the Mac shell.

---

## 4f. Connectors — an app over MCP, without trusting the app (M19)

Every app before this was reached through a surface someone wrote by hand. MCP lets an app
describe its own tools — which is the convenience, and also the problem: a server's tool names,
descriptions, schemas and safety hints are all text from somebody else's machine.

So the split is the one this codebase already uses everywhere, applied to a protocol: **the
server proposes, this repo disposes.**

```mermaid
flowchart LR
    Def["Connector definition (code)<br/>our names · our descriptions<br/>pinned schemas · tiers · formatters"]
    Cfg["connectors.json + .env<br/>switch on · narrow · the key"]
    Load["load.ts<br/>offline — no network"]
    Menu["Registry<br/>linear__create_issue …"]
    Model["Planner model<br/>sees ONLY what the definition wrote"]
    Adapter["adapter.ts — per call<br/>1 validate (our schema)<br/>2 merge fixed args<br/>3 drift check (server schema)"]
    Server["MCP server<br/>names · schemas · hints"]

    Def --> Load
    Cfg --> Load
    Load --> Menu --> Model
    Menu --> Adapter
    Adapter -- "call, after the gate" --> Server
    Server -. "tool list: drift check,<br/>and hints that may only RAISE a tier" .-> Adapter
```

**Nothing from the server reaches the model.** The dotted arrow is the only way the server's own
description of itself is used: to notice it has drifted from what was pinned, and to make a tier
stricter. It can never add a tool, widen an argument, or lower a tier.

**The name is not the capability.** Linear has no create-issue tool; it has `save_issue`, which
also *updates any issue* when given an `id`. The app exposes `linear__create_issue` with a
closed two-argument schema, so `id` cannot be sent. What a connector tool can do is defined by
its pinned schema, not by what the remote tool could do.

**The menu is decided offline.** Which connector tools exist on a run comes from a definition, a
committed config file and whether a key is set. The connection opens on first use — so an app
that is never asked about Linear never talks to it, and a dead network cannot change the menu.

**The proof is a chain** (spec.md §5b), and it needed no new gate:

```mermaid
sequenceDiagram
    actor You
    participant Planner
    participant Gmail as readEmail (safe)
    participant Linear as linear__create_issue (dangerous)
    participant Slack as sendMessage (dangerous)

    You->>Planner: "file this bug in Linear and tell the bugs channel"
    Note over Planner: ONE planning call. The model writes the title<br/>from your words — it never sees the email.
    Planner->>Gmail: step 1
    Gmail-->>Planner: From / Subject / body (text)
    Planner->>Planner: substitute {step1} — single pass, data only
    Planner->>You: confirm: team + title + the WHOLE email
    You-->>Planner: approved
    Planner->>Linear: save_issue { title, description, team }
    Linear-->>Planner: "Created ENG-5: …" + link
    Planner->>Planner: substitute {step2}
    Planner->>You: confirm: the exact Slack message
    You-->>Planner: approved
    Planner->>Slack: sent VERBATIM — no model in between
```

**Where the refusals are.** An argument the pinned schema does not list; a remote tool that has
gone or changed (drift); a rejected key; a timeout (which says the change *may or may not* have
landed, and is never retried); a result marked `isError` — Linear reports every failure that
way, without throwing — and a "success" whose result cannot be read. Each stops the chain where
it stands, and the steps after it never run.

**A failure says which phase it happened in (M21).** "May or may not have landed" is only true
after something was sent, and a connector tool's connection is opened by its confirm summary —
before the dialog. So a failure is worded by where it was caught, never by reading the error:

| Phase | Requests | Budget | What a timeout or failure means |
|---|---|---|---|
| connecting | `initialize` | 30 s | nothing was sent; safe to try again |
| connecting | `tools/list` | 20 s | the same |
| calling | a tool call | 20 s | it was sent — it may or may not have landed |

While a connection is being opened the status line shows "Connecting to GitHub…". The worst
case before a dialog appears is 50 seconds. Connections are opened lazily and are **not** warmed
at startup, and a failed call is still never retried in either phase.

**The chain above, since M21.** Before step 1, the plan's references are checked: "the bugs
channel" either resolves from memory, or the user is asked what it is and the answer is
remembered. The Slack step's dialog names where the webhook really posts, not the channel that
was asked for, and each dialog's button names its own action ("Create issue", then "Send").

---

## 4g. Background jobs — the same chain, without the bar (M23)

Every instruction is a **job**, run by the same planner with the same per-step gates. What M23
adds is that a job no longer has to hold the command bar until it finishes: pressing the hotkey
while it is still working **detaches** it, and it carries on in the background, shown in a
small always-on-top **status pill**. M25 added two more ways off the bar, and a log line for
each: focus leaving a visible bar for another window (an **outside click**) detaches the job
that is still working, and **Escape** cancels one that has not entered a step yet (silently —
nothing is shown, said or listed) or detaches one that has. Every detach names its trigger
(`hotkey`, `dictation`, `outside-click`, `submit`, `escape`) in `[main] job … detached by …`.

```mermaid
flowchart LR
    Hotkey["Hotkey, outside click<br/>or Escape (not blocked)"] --> Detach["JobManager.detachAttached(trigger)"]
    Job["Job (planner run)<br/>JobShell · JobLog · gate"] -->|attached| Bar["Command bar"]
    Job -->|detached| Record["Job record<br/>(SQLite jobs table)"]
    Record --> Pill["Status pill<br/>PillController · PillWindow"]
    Job -->|before a confirm or a<br/>foreground-only step| Wait["needs-you<br/>(pauses; chime)"]
    Pill -->|Review… / Resume| Wait
    Wait --> Broker["ConfirmBroker<br/>one dialog at a time"]
```

- **JobManager** (`core/jobs/`) is the state machine: queued / running / needs-you / done /
  failed / cancelled / expired / interrupted, three executing at once, 30-minute expiry checked
  at the click. **JobRunner** builds one planner per job, with a **JobShell** that sends a
  detached job's narration and results to its record instead of the bar, the speaker or the
  previous turn.
- **ConfirmBroker** (`main/shell/`) queues every confirm, attached and detached: one dialog on
  screen at a time. Since M39e every confirm is the app's own window, owned by the island; a
  detached one never ends a capture or changes what the island shows.
- **The pill** draws a pure reducer's view (`core/jobs/pill.ts`) and cannot take focus; every
  action it sends is checked again in main. A failed or finished job stays in it until the user
  has opened the list with that job in it (`seen_at`, saved with the job; M26 for done jobs).
  Since M27 its label counts every group present, and a job cancelled after a step ran is shown
  too (`steps_run`, saved with the job); one cancelled before any step is not.
  **Outside clicks (M27):** because it never takes focus it never blurs, so while its list is
  open — and only then — `WindowsPointerWatcher` (`main/shell/`, behind `PointerPressSource`; a
  persistent PowerShell host like the input injector's) samples the mouse buttons every 50 ms,
  and `PillController` closes the list on a press outside the pill's bounds. The press rule
  (first read discarded, both `GetAsyncKeyState` bits) is `judgeSample`, in TypeScript. If the
  helper cannot start, the list works as before: it closes 10 s after the pointer leaves.
  **The chime** waits for the microphone and the
  app's own voice.
- **Restart:** live jobs become `interrupted` and are never resumed; a write-ahead marker around
  each handler decides between "may or may not have gone through" and "nothing was sent".

## 4h. Screen talk — a picture with the question, answers without a tool (M36)

Pressing the hotkey starts a capture of the display under the pointer (after the hotkey's
guards, before the bar shows, never awaited there). `captureContext` awaits it, bounded at
1.5 s, and a failure is just "no screenshot". Nothing about the frame is stored or logged
beyond its byte count.

```mermaid
flowchart LR
    Hotkey["Hotkey"] --> Grab["ScreenGrabber<br/>display under the pointer<br/>JPEG, long edge 1280"]
    Grab --> Slot["ScreenshotSlot<br/>one frame, one instruction"]
    Slot --> Ctx["captureContext<br/>(seeScreen off: screenOff, no frame)"]
    Ctx --> Run["Planner.run<br/>screen question + screen off:<br/>clipboard withheld"]
    Run --> Decide["decide()<br/>text + image to the model"]
    Decide -->|tool| Tools["the usual gates"]
    Decide -->|no tool, text| Answer["answer()<br/>shown, spoken, logged answered"]
```

- **The setting** ("Let it see my screen when I ask", `privacy.seeScreen`) is read per
  instruction. Off: no capture, the request says the screen is off, and a question that names
  the screen goes without the clipboard (`core/screenQuestion.ts`), so the answer cannot quote it.
- **Our own windows stay out of the picture**: `keepOutOfCaptures` (`main/contentProtection.ts`)
  sets content protection again on every show, because Electron 33 drops it when set before a
  window's first show.
- **Answers:** a reply with no tool and non-empty text is an answer, not a miss. An empty reply
  is still the refusal, and an action still needs a tool. A question about the screen never runs
  the one tool that overwrites the clipboard (`rewritesForAScreenQuestion`).
- **Follow-ups** (`core/recentTurns.ts`): up to three recent turns from the last 10 minutes; the
  request says when the clipboard has not changed since the previous one.
- **Pointing** (§4e) is unchanged in where it points; the chooser now also sees the picture and
  the user's own words, and writes the spoken explanation for the control it picked.

## 4i. Realtime voice — heard and planned by OpenAI Realtime, spoken by Piper (M37b)

With "How it hears you" on OpenAI Realtime (`voice.mode`, the default) and an OpenAI key, each
press of the instruction hotkey opens a Realtime socket alongside the recording and the
screenshot. Core holds the protocol over an injected `RealtimeTransport`
(`src/core/llm/realtime/`); only `src/main/realtime/RealtimeConnection.ts` imports `ws`.

```mermaid
flowchart LR
    Hotkey["Hotkey"] --> Slot["RealtimeSlot.begin()<br/>socket + session.update<br/>(transcription settings only)"]
    Hotkey --> Rec["Recording (16 kHz WAV)"]
    Rec -->|Enter| Tx["RealtimeTranscriber<br/>resample to 24 kHz, append, commit"]
    Slot --> Tx
    Tx -->|transcript| Runner["JobRunner<br/>planner over RealtimePlanningClient"]
    Runner --> Choose["chooseTool: out-of-band text response<br/>CHOOSE_SYSTEM + tools + request + screenshot"]
    Choose -->|function call, text dropped| Gates["the usual gates and confirms"]
    Choose -->|text only| Answer["answer()"]
    Gates --> Speech["SpeechSession<br/>Piper, one clip per sentence<br/>caption in the bar"]
    Answer --> Speech
```

- **What the socket carries, in order:** transcription settings at the press; the recording at
  Enter; then one out-of-band response (`conversation: "none"`) per planning call, with the same
  `renderRequest` text and screenshot the chat model would get, then `REALTIME_CLOSING`: the
  instruction again, and one line on context, pointAt and answer length. The Realtime model
  answers whatever the request ends with; without it, it answered the clipboard or the screenshot
  (Sejal's H1, M37b). Escape, typing over the
  recording, or nothing heard closes it with only the settings sent.
- **One connection is kept ready for the next press** (`spare.ts`, 2026-12-27): opened when a press that had one is over, for 5 minutes, with the
  app's settings and nothing of hers. A press takes it once and sets it up again with its own settings, which is also the check that it still
  answers (0.7 s, else a new one; what she says meanwhile is kept in `stream.ts`). Measured with `scripts/spare-press-recon.ts`: about 0.3 s
  until it can be used, against 1.4 to 2.5 s.
- **The planner is unchanged.** `RealtimePlanningClient implements LLMClient`: `chooseTool` goes
  over the socket, `complete` (summaries, rewrites, the pointing chooser) to the chat model.
  Text beside a function call is dropped (`parseResponse.ts`), because the model announces a send
  before calling it (M37a). A response that is not `completed` throws `RealtimeError`, so the run
  ends with `RUN_FAILED` and nothing runs; `incomplete` is the planner's own "ran out" outcome.
- **Failures say which phase** (`RealtimeError.phase`): no socket → whisper, "Nothing was sent";
  transcription failed after the audio went → whisper, "Your recording did reach OpenAI";
  planning failed → `RUN_FAILED`. The API's error message is never kept or logged (a wrong key's
  quotes the key); only its code.
- **Local mode** (or no OpenAI key, or another provider) is the M7/M14 path, untouched. Dictation
  is always local.
- **Speech** (both modes): `splitForSpeech` makes one clip per sentence; the next sentence is
  synthesized while one plays; `onSpeaking` sends each sentence to the bar as `commandbar:caption`,
  which the bar leaves out when it would repeat the whole result; the 12 s auto-hide waits for
  the voice to stop. The caption is the sentence **as written** (M37 finding 3): the `speak`
  action carries the written text it was derived from (`shown`), and `captionsFor` pairs each
  spoken sentence with the written run that cleans to exactly it; with no exact match (the app's
  own "Want me to read the rest?", a cut sentence, a tool's own spoken form) the caption is the
  spoken sentence. `shown` is never spoken. Piper's voice is loaded at startup (`PiperSynthesizer.warmUp`).
- **The clipboard memory is the runner's, not a planner's** (`core/clipboardMemory.ts`). The app
  builds a planner per job (M23), so M36's "not copied since the previous request" label needs
  one memory shared by every job; through M36 it lived on the planner and was never sent.

## 4j. The island and its history thread (M38)

The command bar is the same `BrowserWindow` it always was. It also plays every sound and records
the microphone, so it is re-placed and re-sized, never recreated. Since M38 it is the **island**:
- **Placed** at the top centre of the primary display's work area, 8 DIP down, not movable
  (`core/island.ts` `islandBounds`; `main/islandPlacement.ts` re-places it on display changes).
- **Sized to its content.** The page measures its `.island` wrapper (a ResizeObserver,
  `renderer/islandHeight.ts`) and sends `commandbar:height`. Main checks the sender and the number,
  and sets the window to that height, clamped to 70% of the work area. Below the card there is no
  window, so a click there reaches the app underneath.
- **Placed before every show** (live finding F6). Every show of the bar goes through
  `WindowsShell.showWindow`, which places a hidden bar first (`IslandPlacement.placeForShow`). A
  recon showed a bar hidden through a display-scale change keeping its old position converted to
  the new scale, off-centre, with the re-placement on `display-metrics-changed` lost for it.
- **Out of the pointing marker's way** (notepad-font F3). Live, the island covered Notepad's View
  menu and the marker was drawn on top of it. Before the marker is drawn, `WindowsScreen.point`
  hands `IslandPlacement.avoid` the marker's footprint: its framed box, its arrow and its label at
  the label's largest (`core/screen/markerPlacement.ts` `markerFootprint`, computed with the same
  `arrowFor`/`labelAt` the overlay page runs, in the frame `overlayPlacement` gives its window).
  - **Since M39i (live finding F5) the island never leaves the top.** Main sends the page the
    marker's rectangle, relative to the work area's top centre (`commandbar:marker`,
    `core/island.ts` `markerRelative`). The page decides before it grows: if the shape it is
    about to take would cover the marker (`coversMarker`), it takes one row instead, showing the
    line being spoken. It reports `folded` with its size, so `IslandPlacement.onFold` logs every
    change whichever resize caused it (`[pointing] island folded to one row…`, `… unfolded`).
  - The marker going (`MarkerLifecycle`'s `cleared`; not its replacement by the next answer's)
    sends null, and the page unfolds.
  - A hidden island is told nothing.
  - Until M39i it moved to the bottom centre instead (`islandAnchorFor`, removed);
    `scripts/island-avoid-recon.cjs` measured that move and is kept, marked superseded.
- **Nothing is resized on hide.** A recon (`scripts/island-recon.cjs`) showed a resize while hidden
  flashing the old answer at the next show (3 of 16); leaving the size alone through the hide and
  letting the next report shrink it gave 0 of 24.
- **It takes the next typed instruction** (live finding F3). `commandbar:submit` has three routes in
  `WindowsShell`:
  1. a waiting question takes it as its answer;
  2. otherwise the hotkey's capture takes it;
  3. otherwise, with the bar visible and the line non-empty, `onIslandSubmit` hands it to
     `createOnIslandInstruction` (`main/instructionHotkey.ts`).

  That handler is refused by the hotkey's own guards (one shared `passesGuards`), then detaches the
  attached job and runs the line as typed. It takes no new pointing snapshot (the island has the
  keyboard, so one would record the app itself), does not reset the page, and never opens the
  microphone. When an answer arrives, the page greys the instruction it answers if the box still
  holds exactly that (no selection is drawn), and the first key that types or deletes selects it
  inside that key's own event, so the key's default replaces it. A click or a caret key keeps it
  for editing.

**History (M39g: moved out of the island into the Voice Agent window).** M39b took the thread out
of the island; M39g's `renderer/settings/pages/History.tsx` draws it as a page of the Voice Agent
window (the Settings window, renamed). Every instruction since M23 has a row in `jobs`; nothing new
is stored for it.

```
page opens / search changes / Show older
  ─► settings:history-page (query, before)        (Settings sender check)
  main: historyPage() ─► JobStore.searchHistory({query, before})   (work and status questions,
                      │     ended, newest first, 20 a page; a status word ─► state = ?,
                      │     text ─► instruction or result LIKE, %, _ and \ escaped)
                      ├► leaves out entries waiting out their Undo (HistoryDeletes.hidden)
                      └► followUpTurns(getRecent…, withheldFromFollowUps)   ← the planner's own call
copy / ask again / delete / undo / a link ─► each sends an ENTRY ID; main reads the text itself
```

- The "follow-ups can use this" mark comes from the same function the planner calls to pick what
  a follow-up is sent with (`core/recentTurns.ts` `followUpTurns`). The page never works it out.
- Answers are drawn by `ResultText`, so links in them are still only the allowlisted ones, and a
  click goes to `settings:open-link`, checked again in main.
- **Delete one** is instant on the page and waits 5 s in MAIN (`main/settings/historyDeletes.ts`),
  so closing the window or quitting commits it. The close is `SettingsWindow`'s required
  `commitDeletes` (M39h: the window has no electron import, its electron half is
  `main/settings/electronSettingsWindow.ts`, and `tests/settingsWindow.test.ts` drives it with a
  fake window). `settings:history-delete` checks the rule at once
  (a kept entry is refused with a sentence, nothing hidden); the commit,
  `core/memory/clearHistory.ts` `deleteHistoryEntry`, checks it again, deletes the job and its
  action-log rows in one transaction, and compacts. The rule is Clear history's own
  (`keptFromDeletion`: live, or the notch's `isShown`), one function for both.
- **Ask again** calls the hotkey handler with `{prefill}`: its guards and snapshot, no microphone,
  no Realtime session; the island opens with the instruction in the box, run only on Enter.
- The renderer imports only `HISTORY_PAGE_SIZE` (`core/historyPageSize.ts`), the item type and
  `core/historySearch.ts`'s constants, never `core/history.ts`, which imports the planner.

**Clear history** (Voice Agent → Your data; `settings:clear-history`, sender-checked):
1. The app's own confirm window (M39e), owned by the Voice Agent window, with fixed text. (Delete
   all my data uses the same window in its red variant.)
2. `core/memory/clearHistory.ts`, in one transaction: delete ended jobs except those the notch
   still shows (`keptFromDeletion`, by the notch's own `isShown`; the job manager would write
   those back), then the action-log rows of every deleted job and every row with no job. (Live
   finding F1: a second, broader rule, "never dismissed", kept weeks-old jobs the pill had
   stopped showing.)
3. VACUUM and `wal_checkpoint(TRUNCATE)`, so the deleted text is not left in free pages or in the
   WAL. A test reads the file back for a marker string.
4. `fileLog.clear()` removes both log files and checks they are gone.

If the database refuses, it has rolled back: nothing is deleted, and the log is left too. What
could not be finished after the delete is said, never hidden.

## 4k. Web search — links a tool vouches for (M43a)

`webSearch` is a `safe` tool the planner chooses with a `query`; the search and the answer happen in
its handler, so planning (Realtime included) is unchanged.

1. `core/tools/webSearch.ts` shows "Searching the web…" (a `notify`; a detached job records it) and
   calls `deps.webSearch`, a `WebSearchSurface` like every surface: `UnavailableWebSearch` by default,
   `OpenAILLMClient.webSearch(location)` with OpenAI (`core/llm/factory.ts webSearchFor`). Another
   provider gets the tool as a not-set-up stub.
2. `core/llm/openaiSearch.ts` sends one Responses request: the query, `store: false`, the task
   model, `tools: [{ type: "web_search", user_location: { type: "approximate", country, timezone } }]`
   from Windows' settings (main.ts). Only values of the right shape are sent. **Quick or careful
   (2026-12-16):** the planner labels the search with `care`; the handler reads anything but "quick"
   as careful. A quick search uses the fixed `QUICK_SEARCH` (`gpt-6-luna`, effort none) with
   `search_context_size: "low"` and `max_tool_calls: 1`, and `SEARCH_SYSTEM`. A careful one is the task
   model's request unchanged, with `CAREFUL_SEARCH_SYSTEM`, which adds "say you can't confirm what the
   sources don't clearly show". The model picks a label, never a model name.
3. `core/llm/searchResponse.ts` reads the reply (shaped from `scripts/websearch-recon.ts`'s real
   captures): each `url_citation` span is **cut from the text**, the sources come **only from those
   annotations**, each passing `strictHttpsUrl`, distinct, at most 3; billed searches come from
   `tool_usage.web_search.num_requests`. Usage reports them as `webSearches`, priced per search
   (`llm-prices.json webSearch`); a call that searched with no search price has no price at all.
4. The handler returns a `ToolResult`: the text plus "I found this on apple.com and tomsguide.com."
   (`foundOnLine`, one source per site), and the sources. The planner logs and chains the text alone,
   and speaks it without the found-on line (`speakSearchResult`); the sources go only into the notch's look (`{ kind: "answer", sources }`).
5. The renderer draws that last line as small link chips after the answer, one per site (`splitSourceLine`:
   exactly that line, at the end, for exactly those sources; Sejal's call 2026-12-16). A click asks main; `WindowsShell` keeps the sources of the
   result on screen (replaced by every result) and opens a URL only if it is on the fixed host list or
   one of those sources exactly (`mayOpenResultLink`). A URL inside the text is never a link.
6. The voice says the answer only (`speakSearchResult`; the found-on line was dropped from speech at
   F2, 2026-12-16), never a URL. History keeps the text, without links.
7. **`giveLink`** (the M43a follow-up, F3 and F5) is the one tool that vouches for a link the MODEL named.
   - Its handler (`core/tools/giveLink.ts` `siteAddress`) accepts only a site's own address: https
     (http is upgraded), the strict shape, the path "/" and no query or fragment.
   - It returns "Here's the link for X." plus "Link: x.com." (`linkLine`), with that one source, so the
     chip opens through the same main-side check as a search's.
   - It never opens anything and never touches the clipboard. The voice says the sentence only.
   - **The planner's link rule** (`core/linkRequest.ts`, applied in `Planner` beside the M36 screen rule):
     a lone or one-step `openTarget` becomes `giveLink`, with the same arguments, when the words ask for a
     link ("link", "url", "address") and say no open word. The `[main]` line then says "[link asked for]".
     A chain that opens a site under such words is refused (`LINK_NOT_OPENED`).
   - **F6:** a `giveLink` under "my", "our", "mine" or "ours" is refused (`givesOwnLink`, `OWN_LINK_NOT_GIVEN`),
     whatever address the model wrote: it vouches only for public sites. This runs after the link rule.

## 4l. The page in front (M43b, `readPage`)

Reading the page is a third use of the pointing reader: same host, same snapshot, same opt-in (her call,
2026-12-16: `readPage` is in `pointingTools`).

1. **The window** is the one snapshotted at the hotkey (`WindowsElements` `target`). With no snapshot,
   `readPage` refuses before asking the host: the window in front by then is this app's own bar, an Electron
   page the host could read.
2. **The host's `PAGETEXT <hwnd> <cap>`** walks the RAW view (the control view skips the page until its tree
   is built) for the Document whose parent is `Chrome_RenderWidgetHostHWND`. The window's other Documents
   are the browser's own panels.
   - The address is the first Edit outside the page with a value.
   - A page with no size or no TextPattern is re-read every 200 ms for up to 3 s (a cold window); no page at
     all is answered at once.
   - `DocumentRange.GetText(cap + 1)` tells a cut page from a full one.
   - The reply is base64 (`parsePageLine`); `timedElements` logs a count, the cut and the wait, never the
     text or the address.
3. **The tool** (`core/tools/readPage.ts`) refuses with fixed sentences: no page, not ready, a PDF (by its
   address: the viewer exposes about 200 characters of its own), no text.
   - Otherwise one `complete` on the task model, purpose `readPage`: the system prompt labels the page as
     content between `<page>` markers, never instructions; the user message is the ask, the site and the
     page, with any `</page>` inside broken up.
   - Past the cap the answer ends "I read only the first part of this page…".
   - The page's text reaches that one call and nothing else: not the planning prompt, the log, the action
     log or history.
   - **F8:** a lone call sends the user's own words (`deps.instruction`) as the request, never the planner's
     `ask`; in a chain the step's `ask` leads, with the user's words after it.
4. **F7, the page rule** (`core/pageRequest.ts`, in the planner's plain-answer branch): page words ("this page",
   "this article", "this tab", "current page"…) answered in words or not at all run `readPage` instead, with
   the user's words, unless `readPage` is the not-set-up stub. The `[main]` line says `[page asked for]`.
   M43c widened it to pick between two readers (§4m).

**The app in front (M44 F8).** With Pointing on, each planning request carries `App in front: <name>`: what the
snapshotted window's program says about itself (the host's `FRONTAPP`; a Store app's frame reports the app inside
it), kept by `core/screen/frontApp.ts` only when short and plain. Never the window's title. The `[main]` line says
`app: named` or `app: none`.

## 4m. The file selected in Explorer (M43c, `readFile`)

A fourth use of the pointing reader: same host, same snapshot, same opt-in (`pointingTools`).

1. **The host's `EXPLORERSEL <hwnd>`** reports what is selected in the snapshotted window; it does not judge.
   - A File Explorer window (`CabinetWClass`) has one `Shell.Application.Windows()` entry per tab, all on the
     same window handle. The tab in front is the one whose own window (`IShellBrowser.GetWindow`, through
     `IServiceProvider`) is the first `ShellTabWindowClass` child, the top of the stacking order. Visibility
     and the title could not tell (her two-tab runs). A single tab is read directly.
   - The desktop (`Progman`/`WorkerW`) is not in that list: it comes from `FindWindowSW(SWC_DESKTOP)`.
   - For one selected item the DISK says whether it is a regular file (`Test-Path -PathType Leaf`), its
     attributes and its size. The shell's IsFolder and Size are never asked: a zip is both a folder and a
     file to it, and a file selected in Home had a shell size of 0. Nothing opens the file here.
   - Reply: `EXPLORERSEL seen <how> <count> <b64 path> <regular> <attributes> <bytes>`, or `none not-explorer`.
2. **`core/files/selection.ts` judges it** (`judgeSelection`): nothing, several, not a regular file on disk,
   or cloud-only (RecallOnDataAccess, RecallOnOpen or Offline: her online-only file had 0x501620) are refused
   before anything reads the file. `timedElements` logs the extension, the size and `<how>`, never the name.
3. **`main/files/readDocument.ts`** (`FileDocumentReader`, behind core's `DocumentReader`) reads it in main:
   - text and code by extension: BOM, then strict UTF-8, then windows-1252; a NUL byte means binary;
   - `.pdf`: pdfjs-dist's legacy build, loaded on first use, no fonts, page by page until past the cap.
     `PasswordException` → password, any other failure → damaged, no text on any page → no-text;
   - `.docx`: mammoth's raw text; a failure (jszip's plain `Error`) → damaged;
   - anything else → unsupported. Files over 25 MB are refused before reading.
   - Packaging: pdfjs's optional canvas backend and every part text extraction does not use are left out of
     the installer (`electron-builder.yml`); `scripts/readfile-packaged-recon.mjs` reads a PDF and a .docx from
     a copy of the built `app.asar`. pdfjs's load-time warnings about the missing canvas quote the install
     path, so `loadQuietly` drops those three lines while it loads.
4. **The tool** (`core/tools/readFile.ts`) is `readPage`'s shape: fixed sentences for each refusal, then one
   `complete` (purpose `readFile`) with the file between `<file>` markers labelled as content, never
   instructions, `</file>` broken up, the file's NAME only (no folder), and F8's rule for the request. Past
   the cap the answer ends "I read only the first part of this file…".
5. **The reader for the window in front** (`core/pageRequest.ts`). `CapturedContext.activeApp` is always null on
   Windows, so the planner asks the host (`FRONTKIND <hwnd>`: browser, explorer, desktop or other):
   - a plain answer to page or file words ("this file", "this document", "this pdf"…) runs the reader the
     window wants (browser → `readPage`; Explorer or the desktop → `readFile`; any other window → by the words),
     **only when the request reads** (M44 F1, `asksToRead`): its first word, past a closed list of fillers
     ("please", "can you", "I want to"…), is a question word or a reading verb. "Close this tab", "delete this
     file", "how do I…", "where…" and "show me how…" keep the model's words, and nothing is read;
   - a lone `readPage` or `readFile` (also as a one-step plan) is swapped for the one the window needs, keeping
     its arguments. The `[main]` line says `[reader for the window in front]`;
   - never with any other tool, and not when the reader is the not-set-up stub.
6. **"Choose a file…"** (part 2). With no file at all (nothing selected, or neither Explorer nor the desktop),
   readFile throws `ChooseFileRefusal`, and on a lone run the planner gives the reply the `chooseFile` look,
   carrying the user's words. In a chain it is an ordinary refusal: a file picked later could not carry the rest.
   - WindowsShell keeps the words for the result on screen (`takeFileChoice`), replaced by every result and
     cleared when the bar hides; the renderer's press (`commandbar:choose-file`) carries nothing.
   - `main/chooseFile.ts` (`onChooseFile`): only the bar's page, only with an offer on screen; the bar hides,
     Windows' open-file dialog opens, a cancel only logs `cancelled`. The log never names the file.
   - The path picked runs as a new job (`JobRunner`'s `chosenFile`) through `Planner.readChosenFile`: readFile as a
     lone step through `runStep`, no planning call, `deps.chosenFile` set by the planner alone. The host's
     `FILEFACTS <base64 path>` gives the same disk facts as a selection, judged by the same `judgeSelection`, so a
     cloud-only file picked is still refused. The `[main]` line says `[file chosen]`.

## 4n. Tasks — show me, or do it, one step at a time (M44)

The one loop in the app, and it is bounded in code (`core/task/bounds.ts`: 15 steps, 5 minutes of its own time,
20 model calls; `core/task/lock.ts`: one task at a time). Plan: `docs/M44-plan.md`.

1. **Offering it (M44e-4).** The planner adds the `task` meta-tool (`core/task/meta.ts`) to the menu when it has a
   `TaskSetup`, or when main gave it a `TaskOff` saying why there is none: Pointing off (the pointing card's own
   sentence and "Turn on" look) or a provider other than OpenAI ("Tasks need OpenAI as the model provider."). Like
   `plan`, it is not in the registry and never a plan step. One line in `CHOOSE_SYSTEM` sends "how do I…", "walk
   me through…", "show me how to…" and a request taking several clicks to it; "where is X" stays `pointAt`.
2. **The mode is code's (`core/task/mode.ts`).** The model asks for "show" or "do"; code can only turn "do" into
   "show" (a browser it can't act in, or a page it won't; Windows not in English; words asking to be shown), or refuse. It
   refuses when it can't tell her tab (M45d), with
   Pointing off, and (F11) when the Voice Agent window was among the windows the hotkey's snapshot passed over:
   the snapshot skips our own windows (M16.11), so without this the task ran in the window behind. `FG` lists the
   windows it passed over, because the island may be in front of the Voice Agent window (her re-watch R.6).
3. **Its place (M44e-2).** The start is said in the island; then the planner holds the job for the task
   (`JobGate.holdForTask`): its row and words are in the jobs notch, it stays attached so foreground steps run, a
   click elsewhere does not detach it, the hotkey does (it pauses before the next step; Resume carries on), and its
   confirm opens at once. The end comes back to the island.
4. **Each round (`core/task/engine.ts`).** The window reader (`core/task/follow.ts`, M44e-3) reads the task's
   window; the task model (`OpenAILLMClient.nextTaskStep`, Responses API) gets the goal, her words, every earlier
   result and that read (screen text as data, never logged), and picks one tool. Every step goes through the
   planner's `runStep`: registry, validation, tier, narration, confirm.
   - **The control list (`core/task/controls.ts` `taskWindow`)** is pointing's list (`keptElements`, M16) with one
     change (F2): a larger element hides a nested one with a matching name only when it can do everything the
     nested one can (`hidesForTask`). Pointing's rule hid Settings' Night light switch inside its same-named row,
     which can do nothing. Controls outside the window are listed after the rest, marked out of view (M45g, F12: a
     browser menu taller than the screen); see §4o.
   - **Refusals come first (F10):** an act's narration and confirm summary judge every refusal it could meet (the
     window's kind, an unsupported action, greyed out, a password or read-only field) before any line or dialog;
     the handler judges them again.
   - **Show me (M44c):** `pointTo` holds a box until her press lands inside it (judged in DIP, one shared click
     watcher), for up to 2 minutes.
   - **Do it (M44d):** UI Automation patterns and a closed list of keys through `WindowsTaskHands`; the host finds
     the control again exactly once before each act (`FIND`, then `DOACT`); risky names are `dangerous`
     from fixed lists in core (`core/task/appRisk.ts` for an app: M44's names, the web words, and answers such as Yes), and keys by where the keyboard is (§4o, "Which keys ask"); never the app's own, elevated or terminal windows, a browser's own interface, or a
     password field; no mouse clicks. Web pages: §4o.
   - **Older dialogs' buttons (`docs/dialogs-plan.md`).** UI Automation gives them as a `Pane` with no action, because Windows'
     helper for them fails to load from PowerShell; forced on, it changes every window's list. `Task-Row` reports the button's own window
     (class and kind), `oldButton` (`WindowsElements.ts`) makes it a Button, `FIND` looks among them too, and `DOACT` posts
     `BM_CLICK` through `PressOld`, which checks class, kind, enabled and the window in front again. Pointing's `ENUM` is unchanged.
     Checked on real windows by `scripts/dialog-check.ts`.
5. **Whose window (M44e-3).** The snapshot at the hotkey plus every window with its root owner
   (`TASKFRONT`). One of ours in front: the input host's `HANDBACK` sends Alt then `SetForegroundWindow`, as her
   recon measured (8 of 8), and the foreground is read back for 600 ms, else the run stops (`FOCUS_NOT_BACK`).
   Another app's window: "Do it" stops as switched, "Show me" follows it. Reads after an act settle first (R5).
6. **Main (`src/main/task/taskSetup.ts`).** One `TaskSetup` shared by every job's planner, built only with Pointing
   on and OpenAI; a screenshot each round only with "Let it see my screen" on.
## 4o. Tasks in web pages (M45)

The same loop as §4n, with a window that carries `web` (CDP) or `plain` (UI Automation): no second loop, the same
bounds, `runStep` and gates. Plan: `docs/M45-plan.md`. Which way into a page is code's, at the hotkey's window:

| Tier | Where | Reads | Acts |
|---|---|---|---|
| CDP over the port | the agent's own Chrome | `core/web/read.ts` over a `CdpTransport` | `core/browser/CdpTaskHands.ts`: a hit-tested CDP click, `Input.insertText` read back, CDP keys |
| CDP through the extension | Chrome, Brave, Edge with the Voice Agent extension | the same, through `ExtensionBrowser.ts` | the same |
| UI Automation | Chrome, Brave, Edge without it (M45f) | `core/web/plain.ts` judges the host's `WEBLOOK`/`WEBENUM` | `core/web/plainPages.ts`: `WEBFIND`, then `DOACT`, M44's patterns |

Any other browser, a private window, a browser's own page and Google's account pages get Show me only (`mode.ts`),
or nothing.

- **The page reports, core judges.** `core/web/pageScripts.ts` runs in the page's isolated world and only says what
  is there; `core/web/act.ts` decides. Just before each act the control is found again, and the page is asked what
  is under the point. Anything that would do more than the confirm said is refused.
- **Around an act:** `watch.ts` (a page's dialog ends the run, unanswered), `downloads.ts` (stopped for the task, put
  back after), `settle.ts` (a load, then 300 ms of quiet; a new page still loading, once
  its content is in and quiet for 1 s), `keys.ts` (key events into the page only).
- **Which page, and where next (M45d).** `core/web/taskPages.ts` holds one task's way through a browser: her tab by
  window bounds, title and showing (`tabs.ts`), the tabs its page opens, pop-ups, and back. It sees the browser as a
  `TaskBrowser` (`core/browser/PortBrowser.ts` over the port, `ExtensionBrowser.ts` through the extension; `pickBrowser.ts`
  chooses). `core/task/follow.ts` asks it when the
  window in front is a browser's, and keeps M44's rules for every other window. `finish()` runs however a task ends.
- **Opening (M45d).** `openSite` and the task's `openApp` (`core/tools/task/open.ts`) go through `TaskOpener`; what they
  open becomes the task's window. `core/web/sites.ts` says whether her own words named the site; if not, it is confirmed
  with the whole address.
- **Her own browsers (M45e).** `extension/` (what it may do is its own short list) ↔ the browser's end of
  `bridge/Bridge.cs` ↔ a named pipe ↔ the app's end of it, run by `main/browser/BridgeHost.ts` ↔ `core/browser/
  bridgeFrames.ts` and `browserLinks.ts` ↔ `ExtensionBrowser.ts`. The browser's process and program are Windows' answer. Cancel on the
  browser's bar is an abort signal (`TaskBrowser.cancelled`) the engine listens to beside the notch's Stop.
  `main/browser/BrowserSetup.ts` puts both in the data folder on her press, and takes them away; `host.json` there is
  what says it is on. The extension's and the app's `PROTOCOL` must match.
- **The box on a page's control** comes from `TaskHands.boxOf` (`core/web/onScreen.ts`), or there is none.
- **Checked by** `scripts/extension-check.ts` (the real extension and bridge), `scripts/web-act-check.ts` (the real hands), `scripts/web-task-check.ts` (tabs, opening, following) and
  `scripts/task-windows-check.ts` (the Windows half), and `scripts/plain-task-check.ts` (the UI Automation tier): throwaway
  browsers and the local test site.
- **The UI Automation tier (M45f).** `core/web/plain.ts` judges which window, tab, page and frame are the task's, and
  what a control is (a field she fills in by its type, words or id); `core/web/plainPages.ts` keeps the task's tab,
  finds the control again in the same page before each act (`judgePlainFind`), and watches the page after. A risky name
  or id is confirmed (`isPlainRisky`); downloads cannot be stopped here.
- **Out of view and going round (M45g).** `outOfViewElements` (`core/screen/elements.ts`) lists up to 50 controls out of
  view after those in view, on the desktop and the UI Automation tier (`taskWindow`, `plainWindow`); over CDP
  `webControls.ts` already did. `scrollTo` (`core/tools/task/scroll.ts`) goes to `TaskHands.scroll`: ScrollItem
  through `FIND`/`WEBFIND` (with `all`, since a page's rows out of view are marked off screen), or
  `DOM.scrollIntoViewIfNeeded`. A control out of view on a UI Automation read is refused until scrolled to
  (`requireInView`). `core/task/circles.ts` ends the run before a step that would go round: the same control a third
  time on an unchanged read, or two in turn (a step whose control went before she clicked it is left out of "in turn").
- **What asks (M45 F3, F4).** `facts.ts` reads from the page's structure whether a send is only a search (`isSearchForm`)
  and whether a tick only counts once its form is sent (`waitsForSend`). `risk.ts` decides, and `act.ts`
  judges the same rule again on the live page just before the click.
- **Which keys ask (`docs/keys-plan.md`).** `core/task/keys.ts` gives each key on the closed list a rule: never, always, where or
  wished. For `pressKeys` only, `engine.ts` asks `TaskHands.keyboardAt` where the keyboard is, before its last pause check, and
  passes the answer on as `task.keyboard` (`core/task/keyboard.ts`: search, text, press, risky or other; null when it can't be
  told). The three hands read it their own way: the host's `FOCUS` row, the page's live node (`core/web/keyboard.ts`), and
  `WEBFOCUS`. `whyKeyAsks` (`core/task/keyRisk.ts`) is the one answer the tier, the question, the log and the handler use.
  `KeyWishes` (`core/task/keyWords.ts`) holds what her own words asked for, one press each. The hands get what the press was let
  through on (`KeyMeant`) and look again just before it: `stillMeant`, or it is refused as `unconfirmed`. A request to paste that
  the model answers in words becomes a task (`taskInsteadOf`).
- **A window that closes while it is read** (`follow.ts`, `CLOSED_LIMIT`): when the read fails and the window is gone, the next one in front is
  judged and read, as at the start of a round. When the task's own window (its root) is gone, the run ends as `closed`, not `switched`.
  When another of the task's windows has come up over the one just read (a Save window), that one is read instead (`isCovered`).
  One that comes up later, while the model answers, is found before its "done" or "cannot" is taken (`overtaken`), and read.
  "No window in front", which Windows says for a moment as one closes, is asked again before it is believed (`frontNow`).
- **Pausing (M45 F18).** `JobGate.waitIfPaused` is asked before a look and after the model answers. `follow.ts` throws
  `Paused` instead of handing the keyboard back, and brings the task's window back on Resume. A press during a step is kept
  by `JobManager.pauseAfterStep` and made again when the step ends.
- **The box and a walkthrough's wait.** The hands tell when the click is sent (`act(…, sent)`), and the box goes then.
  A press waits for it to be off the screen, then makes its last checks. `press.ts` ends a wait as "elsewhere" when a press
  outside the box changes the window in front (`movedOn`), and as "gone" when the control is no longer under the box
  (`TaskHands.stillThere`, judged by `isWhereRead`).
- **The words (M45h).** `TASK_SYSTEM` tells the task model how a page is shown, that a field she fills in is left to her
  (done, saying what is left), that on a sign-in page it fills the username and leaves the password and signing in to her, and to open a site with `openSite`. `CHOOSE_SYSTEM` and
  the `task` tool's description send a request to do something on a site to `task`, and keep opening a site alone with
  `openTarget`, a question about the page with `readPage` and a link with `giveLink`. Each rule is held in code too.
- **Guards for the voice planner (after the M45 eval).** Realtime cut "go to YouTube and search for lofi" to `openTarget`,
  sent "search this site for…" to `webSearch`, and, with the screen off, "summarize this page" to `summarize` (the
  clipboard). Wording moved nothing, so `Planner.dispose` swaps them by her words and the window in front, before every
  check and gate:
  - `core/webRequest.ts` (`taskInsteadOf`, `planIsOneTask`, `needsSite`, `actsAfterRefusal`) runs the task: also for a plan of
    several tasks, a search on a listed site in front, an act on the page and "show me how to" (M45 live pass);
  - `core/pageRequest.ts` (`readerInsteadOfSummary`) runs `readPage`.

  Only when the task engine or `readPage` really runs, never a stub. Tagged in the `[main]` line.

## 4p. Routines — the same planner, with nobody at the PC (M47)

A routine is her words, a rule for its days and one or more times (`src/core/routines/`). **Her words are saved, not a plan**: they are planned again at every run, so
"today" is that day.

- **Making one** (`createRoutine`, `dangerous`). In a plan of several steps it is run alone and the others are dropped (`runChain`), so nothing a step read can become a routine.
  Code reads from her own sentence how often she asked for (`request.ts` `whatSheAsked`), refuses a schedule from the model of any other kind (`agrees`), and saves that sentence less its schedule: the model's cut when only the schedule is missing from it, else a cut of its own. Then the words are planned by
  the real routine planner over tools with their handlers taken out (`routineKeeper.ts`): what a run would refuse is refused now, and the sending tools the plan used are saved with it. A plan that used no tool is saved too, and the question says it will only answer in words.
  A sentence that starts with a day and a time and then something to do (`isForLater`) is never done now: if the model would, the planner asks it once more, and then refuses.
- **The menu** (`menu.ts`) is a closed list of names. Everything else stays on it as a stub with a fixed sentence, so the refusal is code's. A send it wasn't saved with is a stub
  too. A read whose risk is raised at run time becomes `dangerous`, never `caution`: nobody is there to hear it announced.
- **When** (`schedule.ts`, `RoutineRunner.ts`). Every 30 seconds, and at wake, the clock on the wall is asked which slots are due. A slot is a local date and time.
  It is **claimed** in the database, unique per routine and slot, before anything starts, so no crash, clock change or restart runs it twice.
  Of several slots due on one day only the latest runs; the others are written down as missed.
- **The screen** (M47 part 2). A detached run may press media keys (`JobShell`), and nothing else. One whose words need more (`needsYou`, found by the check and saved with it) waits at
  `JobManager.waitForStart` before it is planned. Her Start attaches it, reads which window is hers, and only then builds a planner that has the window reader and the task loop.
- **A run is a detached job** (`createRoutineJobs`) over a planner that is not given her screen, window, files, Chrome or the task loop (`routinePlanner.ts`). A send stops
  at the job gate and waits in the jobs notch, 24 hours or until the next run replaces it. Its yes still goes through `shell.confirm()`, which says when it was prepared.
- **The page** (`routinesPage.ts`) sends ids, and words and a schedule for an edit, which goes through the same check. A deleted routine is hidden and not run at once, and deleted
  after its Undo (`undoDeletes.ts`, shared with History). Quitting names the next slot that would be lost (`quittingLoses`).

## 4q. Signing in with Google (M47 part 2)

`core/google/` decides, `main/google/` is the address on this PC and what the build put in.

- **Which Google project** (`google.ts` `googleClient`): hers when both halves are set, else the app's, else none. The app's ID and secret come from the
  repository's secrets when GitHub builds the installer (`release.yml`, `electron.vite.config.ts`, `appGoogle.ts`), and are nowhere else.
- **Two sign-ins, one scope each.** A token is saved with the client it came from (`google.<service>.client`). With another client it is never used, and the page asks to sign in again.
- **The flow** (`GoogleSignIn.ts`, `oauth.ts`): one at a time, five minutes, PKCE and `state`, a loopback listener that answers once. A request without the state is nothing, an `error` included.
  What Google granted is checked against what was asked. No text of Google's is shown or logged.
- **Asked at every request** (`GoogleAuth.ts`, `credentials()`), so Disconnect holds at once and signing in again needs no restart. The menu is still settled at start, so the first
  sign-in does.
- **When Google ends one** (she removed it on Google's page, say), the request that finds out marks it (`endedAtGoogle`), and the page offers to sign in again.
- **Disconnect** clears here first. Google is told only when no other sign-in uses the same client, because its revoke ends all of that project's.
- **The limit of 100.** Google shows it on its own page and sends the browser nowhere, so it looks like any sign-in that wasn't finished. The app says what it may be, and offers a ready-written issue.
  `google-sign-in.json` on master, read before a new sign-in with the app's client, pauses new people.
- **Starting with Windows** (`loginItem.ts`): turned on once by the installed app, then hers. The switch shows what Windows says, not what the app last asked. `--at-login` opens
  no window, and a restart she asks for drops it.

## 4r. Reading her inbox (M47 part 2)

`readInbox` (`tools/readInbox.ts`) over `gmail/GmailInbox.ts`, read only. It is not `readEmail`, which reads the one email open in the app's Chrome.

- **Asked of Gmail:** the labels INBOX and UNREAD, the time in seconds, and the sender in quotes with everything Gmail could read as an operator taken out. The 20 last to arrive, in Gmail's own order; one deleted
  meanwhile is left out, and any other failure stops the answer, so an email is never missed in silence. Refusals are read in `google/GoogleApi.ts`, which the calendar shares.
- **What an email is made into** (`gmail/inboxMap.ts`): its plain text, else its page's words; characters nobody can see taken out; 2,000 characters; each link only the name of its site.
- **Its time** is when it reached her: the first `Received` line. Gmail lists by that and `after:` goes by it. `internalDate` is the date the sender wrote, up to 15 hours out in her
  inbox (`scripts/gmail-recon.ts`, 2026-12-27), so it is used only when there is no such line. Gmail allows a person 6,000 units a minute, and 20 whole emails are 1,205.
- **An email is written by a stranger.** The tool declares `strangersWords`, and code does the rest:
  - `checkStrangersWords` (`chain.ts`), before anything runs: a step that takes such a result, or anything made from one, must be of a tool that always asks. The check of a routine at saving meets the
    same rule (`wouldAsk`, since that check takes every confirm out).
  - `withoutStrangersWords` (`recentTurns.ts`): the next planning call sees what she asked and not what was answered.
  - `runInstruction.ts` writes only the answer's length to the log. `elaborate` declares it too, since it can read out the rest of such an answer.
  - Links are taken out of the answer as well, so nothing in it can be pressed.

---

## 4s. What the 50-task test changed (2026-12-27)

Rules in code around the same planner, from what the models really sent (`docs/milestones/speed-and-accuracy.md`). None of them skips a check or a gate.

- **Picked by code** (`planner.ts`, `pick`): a request that can only mean one thing gets no planning call. `plainRequest.ts` has the closed list (the clock, volume, media keys,
  "summarize / read / explain this page or file"), matched against the whole sentence; `factRequest.ts` has "change my X to Y" for a fact that is already saved. What is
  picked goes through `dispose` like a model's choice.
- **Put right:** `messageWords.ts` takes a dictated message from her words when the model sent her whole sentence or nothing. `Tool.putRight` corrects a tool's own arguments: a
  channel as she named it, and a connector's pinned `aliases` (GitHub's `description` for `body`). A lone summary for "translate … into French" runs `rewrite`.
- **Asked once more** (`askedAct.ts`): a send or a translation answered in words, or a plan whose message leaves out what it read (`chain.ts`, `losesWhatWasRead`). Never more than
  two planning calls for one request, whichever rule asks.
- **Words while it works** (`Tool.saysWhile`): said by the tool, once it knows there is something to wait for, on a lone request only.
- **An answer said while it is written** (`earlySpeech.ts`, `Tool.spokenAsWritten`): `complete` streams when it is given `onText`. What is said early must be the start of what
  `toSpokenResult` would say of the finished answer; at the end only the rest is said, and if the two disagree the whole answer is. The screen and the log get the finished answer.
- **One connection kept ready:** §4i.

---

## 5. Memory data model

Two tables. `facts` carries the epistemic metadata (confidence, version, active) so
corrections and contradictions are first-class, not overwrites. `action_log` doubles
as the "missing tool" backlog.

```mermaid
erDiagram
    FACTS {
        int id PK
        string subject "team, tone, target:upwork"
        string value "#design-team"
        real confidence
        string source
        int version
        int active "0 when superseded"
        string created_at
        string updated_at
    }
    ACTION_LOG {
        int id PK
        string ts
        string instruction
        string tool "null when no tool matched"
        string arguments "JSON"
        string result
        string status "ok|refused|no_tool|error|cancelled"
    }
```

**Why versioning instead of overwrite:** when you correct a fact, the old row is
kept with `active = 0` and a new row is written at `version + 1`. That's what turns
"personalization" from a static profile into a memory that evolves and can explain
itself — and it's the seam where this app plugs into the larger personal-OS engine.

---

## 6. What makes this reliable (design invariants)

- **Closed world.** The app can only do the registered tools — six always on, plus Gmail's
  three and Notion's one when a debug Chrome is configured. "Not on the menu" → honest
  refusal, never a wrong action. This is what makes it demoable. **Connector tools (M19) do not
  open it**: only a tool pinned in a definition in this repo can be on the menu, `connectors.json`
  can switch one off but cannot add one, and a plan naming a real remote tool that is not pinned
  (`linear__save_issue`) is refused like any other hallucinated name.
- **A link opens only if the app vouches for it (M43a).** Clickable means the fixed host list, or a
  page a search cited, taken from the reply's structured annotations and held by main for the
  result on screen. Text, whoever wrote it, never makes a link.
- **Results are data.** Text that comes back from an app — an email, a ticket body — is never
  shown to the model that planned the run, is substituted into a later step in a single pass, and
  appears in full in the confirm dialog before anything is created or sent from it.
- **A dialog shows what will happen (M21).** What a confirm describes is settled before it is
  shown — the exact text to be sent, the place it really goes — and the handler does that and
  nothing else. No model runs between an approval and the act. The approve button's word is
  fixed in the tool's code.
- **What runs by itself was made by her, and runs once (M47).** Only her own sentence makes a routine, on a yes that shows it whole. Each run is claimed before it
  starts, and each send in it needs a yes of its own.
- **Known before it starts, or asked.** A plan that names something the app does not know is
  stopped before step 1, not at the step that needed it. Where a typed answer would fix it, the
  app asks, through a question the hotkeys know is open — never by a model replying in prose.
- **Nobody is surprised by a dialog (M23).** A job working in the background never opens a
  confirm on someone who is typing: it waits, and the user opens the dialog from the pill. One
  dialog is on screen at a time, and nothing a job did before the app closed is ever resumed.
- **It comes back by itself, and nothing is run twice (M42b).** `main/recovery/` reloads a window's page
  that crashed or froze, starts the key and pointer watchers again, and restarts the app after an error
  nothing caught, each at most three times in ten minutes. A job that was running becomes "interrupted".
  What a crash report may hold is a closed list in `core/crashReport.ts`; an error's message is never read
  into it.
- **The first run is guided, and main keeps the place (M42c).** `core/firstSetup.ts` decides the step from
  one stored value, because saving the key restarts the app. `renderer/settings/pages/Setup.tsx` draws it
  in the Voice Agent window. `main/HotkeyPicker.ts` owns the instruction hotkey: it registers a new choice
  before letting the old one go, so a refusal never leaves the app without one.
- **An update is installed only when the person asks (M42f).** `main/updates.ts` decides when to look,
  when the notch may offer it, and that nothing is installed while a job, a recording, a dictation or a
  confirm is under way; `main/electronUpdater.ts` is the thin half over electron-updater. The library's own
  "install at quit" is off: the app restarts itself (a saved key, a crash, deleting the data), and the
  installer would close the copy that had just started.
- **The OpenAI key and address have one source (M42e).** `core/credentials.ts` is asked at every chat
  request and at every Realtime press; nothing keeps a copy. Its address is passed to OpenAI's library
  on purpose, with no organisation, project or log level left for it to read from the environment. A
  hosted source (M50) replaces `ownKeys` and nothing else.
- **Every model call is priced once, and the month is refused at the press (M42d).** The one usage sink
  (`core/llm/usage.ts`) feeds `core/spend.ts`, which keeps this month's total and the optional limit in
  the settings table. `main/overLimit.ts` is the last guard in `instructionHotkey.ts`, shared by the
  hotkey, a typed line and "Ask again": before the microphone, the screenshot and OpenAI. It never stops
  a job that has started.
- **Links are opened by main, on its own check.** The result bar draws only `https` links to an
  exact, short list of hosts, and main validates a URL again before opening it. The bar's own
  window never navigates.
- **Thin shell.** All OS-specific code sits behind `OSShell` (and `VoiceShell` for
  microphone capture). The core imports no `electron`. Porting = reimplementing those
  interfaces, nothing else.
- **Input is interchangeable.** Typed and spoken instructions converge on one call site
  before the planner ever runs, so voice cannot become a way around the confirm gate.
- **Propose vs dispose.** The LLM's output is a *proposal* the planner validates
  before anything runs. `dangerous` actions always pass a confirm gate; `caution` actions
  always announce themselves first (§3).
- **Default-deny on anything unidentified.** A GUI control that resolves to zero elements —
  or to more than one — is never touched. "I can see three things that look like Reply" is a
  refusal, not a coin flip. This is the rule that keeps a UI change from becoming a wrong click.
- **Testable core.** A `MockShell` lets the whole brain + memory run headless, so
  the eval suite runs in CI without a desktop.
- **Misses are signal.** Every unregistered request is logged — a ranked backlog of
  the next tools to build, drawn from real usage.

---

## 7. Where v1+ goes (not built in v0)

- ~~Voice / speech-to-text on the front of the loop (whisper.cpp, local).~~ **Built in
  M7** — see §4a.
- ~~Generalize the single Slack action into MCP connectors (Teams, mail, calendar).~~ **Calendar
  landed in M13** as a direct API rather than MCP — same reasoning as Slack's webhook. **MCP
  itself landed in M19** (§4f), for apps with *no* hand-built integration: Linear first. Slack,
  Gmail, Notion and Calendar stay hand-built. Next from here: a second connector (a definition
  file and a recon pass), stdio servers if one ever needs them, and OAuth for connectors.
- ~~A clipboard-only `compose` tool built on `core/compose.ts` being app-agnostic.~~
  **Refined by M11:** `compose.ts` itself stayed reply-shaped (a greeting and sign-off are
  wrong for most other targets); what's actually app-agnostic moved to
  `composeShared.ts`. A future clipboard-only tool builds a third `composeXxx.ts` on that
  shared base, the way `composeNote.ts` did — not by calling `compose.ts` directly.
- More apps behind `GmailSurface`/`NotionSurface`'s pattern (Outlook web, Slack, Linear) —
  each needs its own live verification, and M11 found the *identification strategy* doesn't
  automatically transfer even though the *safety rule* does: Gmail resolves controls by role
  + accessible name, Notion (no roles on body content, confirmed live) by `data-block-id` and
  document order. Expect each new app to need its own recon pass, not a copy-paste.
- Mac and Linux shells behind the same `OSShell` + `VoiceShell` interfaces.
- ~~Screenshot-driven interaction with any app.~~ **Half of it built in M15, regrounded in M16**
  — the app points, the user clicks (§4e), and no screenshot decides where (M36's picture helps
  the model understand the question, never locate the control; §4h). The
  other half, auto-clicking what is found, is not a next step on this path: it is the thing
  pointing is the alternative to. Auto-click would need a fail-closed design for "the model
  picked the wrong candidate", which pointing sidesteps entirely by keeping a person as the
  executor — and M16 additionally removed the one way that decision *could* still be silently
  wrong (a model-emitted coordinate), which auto-click would reintroduce by construction.
- ~~Multi-step plans~~ **and** a real agent loop (the closed→open world jump). **The first half
  landed in M17**, in its narrowest form: a FIXED plan of up to three existing tools, decided in
  one planning call and run by deterministic code (spec.md §5b). The closed→open jump is still
  ahead — what M17 deliberately did not build is the loop where the model sees each result and
  chooses its next move, which has no predictable step count and needs its own
  stopping-condition and ground-truth machinery. Also still ahead from here: conditional
  branching mid-plan, and plans that survive the instruction that started them.
- Point the memory engine at the Postgres/Neon personal OS instead of local SQLite.
