import type { InstructionInput } from "../core/jobs/JobStore.ts";
import { toSpokenLine } from "../core/speech.ts";
import type { Clock } from "../core/timing.ts";
import { dictationIsBusy, type StateHolder } from "./dictate.ts";

// THE instruction hotkey handler, extracted from main.ts the same way createOnDictateHotkey and
// createRunInstruction were, and for the same reason: importing main.ts boots electron, so
// anything left inside it is untestable by construction.
//
// That is not an abstract concern here. This file exists because the M14 §8 guard below was
// designed, approved, and then never built — and nothing failed, because there was no test that
// could have failed. It was found by a person driving the real app, which is the most expensive
// way to find a missing `if`.

// What a confirm dialog waiting on screen gets answered with. Deliberately not silence: this
// project's stated worst failure is a hotkey that does nothing, because a dead hotkey and a
// broken app look identical from the outside (spec §4a).
export const CONFIRM_WAITING =
  "There's a confirmation waiting — answer it on screen.";

// And what a chain that is still running gets answered with (M17).
//
// Its own sentence, not a reuse of CONFIRM_WAITING, because the two are different situations
// and only one of them has something on screen to act on: a waiting dialog is a question the
// user can answer, a running chain is something to wait for. Telling someone to "answer it on
// screen" when there is nothing to answer would send them looking for a dialog that isn't there.
//
// Same rule as every guard in this file: never silence. A press that does nothing at all is
// indistinguishable from a broken app (spec §4a), and a chain runs for long enough that
// reaching for the hotkey partway through is an ordinary thing to do rather than a mistake.
export const CHAIN_RUNNING =
  "I'm partway through the last instruction — give me a moment.";

// M35. The bar opened with no voice set up: it is a typed bar, and says so once per opening.
// Before M35 that was a console line only, so an installed app's hotkey opened a bar that simply
// never listened, with nothing saying why.
export const VOICE_NOT_SET_UP = "Type your instruction — voice isn't set up yet.";

export interface InstructionHotkeyShell {
  isConfirmPending(): boolean;
  // A question is open in the bar, waiting for a typed answer (`OSShell.askUser`).
  isAskPending(): boolean;
  // Give that question the keyboard back. It stays on screen when the user clicks away — they
  // may be looking up the very thing it asked for — so it can be visible and unfocused.
  focusAsk(): void;
  // M36 fix. The bar's own capture is under way but the bar lost the keyboard (a click
  // elsewhere, a modal dialog taking activation). A recording bar is pinned against blur, so it
  // stays up and keeps listening. Give it the keyboard back WITHOUT resetting anything. True when
  // it did; false when there was nothing to give back (the bar is hidden, or already focused).
  // Never a way to open the bar.
  refocusCapture(): boolean;
  narrate(text: string): void;
  // `prefill` (M39g, "Ask again"): the box opens holding that text, caret at its end.
  // M41 F1: `listening` when the voice starts with it, so the notch opens listening.
  showInput(prefill?: string, options?: { listening?: boolean }): Promise<string>;
  // M15. Take down the pointing marker, if there is one. A no-op on an install with vision off,
  // and on one where nothing has been pointed at.
  clearPointer(): void;
  // M16.9. Remember which window the user is looking at, RIGHT NOW — before showInput() calls
  // window.focus() and this app becomes the foreground.
  //
  // This is the same problem DictationSession solved by capturing getForegroundWindow() before
  // opening the microphone. A no-op when pointing is off.
  //
  // RETURNS A PROMISE, AND THE CALLER MUST AWAIT IT (fixed at M16.11). It was `void` at M16.9,
  // called fire-and-forget — and the read behind it is asynchronous, so it always resolved AFTER
  // showInput() had already given focus to the command bar. Every single press recorded the bar
  // as the target window. Not a race: `showInput()` runs synchronously in the same tick, so the
  // read could never win. Implementations must bound their own wait; the bar must not hang
  // waiting for a window handle.
  snapshotPointTarget(): Promise<void>;
  // M36. Start a picture of the screen for this instruction, and return at once: the capture
  // runs while the bar opens and the user speaks, and the planner awaits it
  // (core/screen/screenshot.ts `ScreenshotSlot`). A no-op when the setting is off — nothing is
  // captured at all then. Never awaited here: the bar must not wait for a picture.
  beginScreenCapture(): void;
  // M41d. Letting go of a held hotkey: ends the bar's capture exactly as Enter on an empty box
  // does, and only while its voice is recording or held at the cap. False otherwise (typed
  // over, dismissed, already sent), and then it does nothing.
  submitSpoken(): boolean;
}

export interface VoiceLike {
  begin(): Promise<void>;
  finish(): Promise<string>;
  // M32. "idle" unless the bar's own capture is under way: "recording", "stopped" (held at the
  // length cap) or "transcribing". `VoiceSession.getState()`.
  getState(): string;
}

export interface SpeakerLike {
  speak(text: string): void;
  stop(): void;
}

// Just enough of core/chainState.ts's ChainState to guard on (M17). A narrow structural type
// rather than the interface itself, matching how `StateHolder` and `VoiceLike` are declared
// here: this file states what it needs, not where it comes from.
//
// SINCE M23 THE THING BEHIND IT IS A JOB, NOT A CHAIN. main.ts answers `isRunning()` from the
// job manager: true while the ATTACHED job is doing something that must not be walked away
// from — a step that acts on the screen, or the stretch in which its confirm dialog is being
// prepared. A job that is merely working, and every job already running in the background,
// answers false, and the press goes through (and detaches it, below).
export interface ChainLike {
  isRunning(): boolean;
}

export interface InstructionHotkeyDeps {
  shell: InstructionHotkeyShell;
  dictation: StateHolder | null;
  voice: VoiceLike | null;
  speech: SpeakerLike | null;
  // M17. Null on any install — it is only ever the planner's own chain state, and a planner
  // that never chains simply never sets it.
  chain: ChainLike | null;
  // M23. The press was NOT blocked, so the user is starting something else: whatever job was
  // attached to the bar carries on in the background from here. Called once per accepted
  // press, after every guard and before the bar is touched. Absent before M23 and in any
  // install without jobs. Told it was THIS hotkey (M25), for the detach log line.
  detach?: (trigger: "hotkey" | "island") => void;
  // M45 F18. The job holding the foreground is a task: it pauses once its step is over, and `press` is made again then
  // (JobManager.pauseAfterStep). Absent, or "no": the press is refused, as before.
  pauseAfterStep?: (press: () => void) => "taken" | "already" | "no";
  // M34. Told which path the instruction took — the typed text or the transcript — so the job's
  // record can say so. That is for a person reading the log (M33's missing "#": the log could
  // not say whether the bar was typed into or spoken to); nothing passes it to the planner.
  //
  // M37a. And, when this handler has a clock, how long Enter took to become a transcript
  // (`heardMs`, spoken only) — an empty object for typed text (core/timing.ts).
  //
  // M37b. And the press's OpenAI Realtime session, when there is one: the instruction plans on it
  // and closes it when it is done.
  runInstruction: (
    instruction: string,
    input: InstructionInput,
    timing?: { heardMs?: number },
    press?: PressLike | null,
  ) => Promise<void>;
  // M37a. The clock, and where Enter is marked for the speech queue's "first audio after Enter".
  // Both absent: nothing is measured, as before.
  now?: Clock;
  submitted?: { set(now: number): void };
  // M37b. Where the press's Realtime session is started and handed over
  // (core/llm/realtime/press.ts, `RealtimeSlot`). Absent, or starting nothing: local voice.
  realtime?: { begin(): void; take(): PressLike | null };
  // M41d. Hold-to-talk (core/holdToTalk.ts HoldBinding.press): a spoken press is tracked, and
  // letting go after a hold sends (`spokenRelease`). Absent: Enter only, as before.
  hold?: { press(onRelease: (() => boolean) | null): void };
  // M42d. The monthly limit (overLimit.ts): true when it is reached, and then it has said so. Absent:
  // no limit.
  overLimit?: (who: string) => boolean;
}

// M41d. What letting go of the bar's held hotkey does: Enter on an empty box, only while the
// voice is still recording (or held at the cap). Typing over the recording abandoned it, so a
// later release does nothing.
export function spokenRelease(voice: VoiceLike, shell: Pick<InstructionHotkeyShell, "submitSpoken">): () => boolean {
  return () => {
    const state = voice.getState();
    if (state !== "recording" && state !== "stopped") return false;
    return shell.submitSpoken();
  };
}

// What the handler does with a press: hand it on, or close it.
export interface PressLike {
  close(): void;
}

// THE GUARDS, ONE COPY (M38 F3). Both ways a typed instruction can start, the hotkey and a line
// typed into the open island, are refused by the same checks in the same order: a confirm on
// screen, a question waiting, a job that holds the foreground. Written once so they cannot drift
// apart: a guard added to one path and not the other is the M14 §8 failure again, one path over.
// True when nothing blocked; when something did, it has already said so (or refocused) and
// logged why, naming `who`.
function passesGuards(
  deps: Pick<InstructionHotkeyDeps, "shell" | "dictation" | "voice" | "speech" | "chain" | "pauseAfterStep" | "overLimit">,
  who: "instruction hotkey" | "island instruction" | "ask again",
  // Make this press again, once a task's step is over.
  again?: () => void,
): boolean {
  const { shell, dictation, voice, speech, chain } = deps;
  // 1. Dictation and the instruction bar share one microphone AND, while dictation is
  //    running, the same window (shown via showInactive() so it never steals focus from
  //    whatever is being dictated into) — showInput() calling window.focus() mid-dictation
  //    would defeat the entire point. See dictate.ts for the reverse guard.
  if (dictationIsBusy(dictation)) {
    console.log(`[main] ${who} ignored - dictation is in progress`);
    return false;
  }

  // 1a. (M32) The bar's OWN voice capture is under way — recording, held at the cap, or
  //     transcribing. Without this a second press got through every guard below: it detached
  //     the attached job, and showInput() resolved the first bar's promise with "", so the first
  //     capture was cut off and whatever had been said so far ran as the instruction; the new
  //     bar's begin() then did nothing (the session was not idle), so it was deaf. Ignored and
  //     logged, nothing else: no narration, no detach. A bar open for typing, with the
  //     microphone idle, keeps its old meaning — a press starts over.
  //
  //     (M36 fix) Except the keyboard. A recording bar that lost focus stays on screen and keeps
  //     listening, and with every press refused the only ways out were Escape or a click: live,
  //     Notepad's modal dialog took activation back and the hotkey was dead for the 90 s cap and
  //     after it. So a press now gives an UNFOCUSED capturing bar the keyboard back — the
  //     capture itself untouched — and is ignored, as before, while the bar already has it.
  const capturing = voice?.getState() ?? "idle";
  if (capturing !== "idle") {
    if (shell.refocusCapture()) {
      console.log(`[main] ${who} refocused the ${capturing} bar`);
    } else {
      console.log(`[main] ${who} ignored - voice is ${capturing}`);
    }
    return false;
  }

  // 2. A `dangerous` action is on screen waiting for a yes or no (M14 §8).
  //
  //    Without this, the press starts a SECOND concurrent planner run while the first is
  //    still parked at the confirm gate — and it does real damage on the way: showInput()
  //    calls window.focus(), taking focus off the dialog, and window.show() re-registers the
  //    global Escape that confirm() deliberately released so the dialog's own cancel would
  //    work. Confirmed live: a createEvent invite sat unanswered while a whole second
  //    instruction ran, was spoken, and was displayed over it.
  //
  //    Answering a confirm BY VOICE is deliberately not the fix. That would put speech
  //    recognition on the one gate that must never be bypassed, and a mishearing there is a
  //    worse trade than an incomplete conversational loop — it gets its own milestone with a
  //    real fail-closed design, or it does not happen.
  if (shell.isConfirmPending()) {
    console.log(`[main] ${who} ignored - a confirmation is waiting`);
    shell.narrate(CONFIRM_WAITING);
    // Through the same cleaner every other utterance goes through, so this line cannot be
    // the one that sends an em dash to the engine.
    speech?.speak(toSpokenLine(CONFIRM_WAITING));
    return false;
  }

  // 3. A question is open in the bar, waiting for a typed answer (`shell.askUser`).
  //
  //    Without this the press opens a COMPETING capture in the same window: showInput() resets
  //    the bar and the microphone opens, so the question vanishes and whatever is typed next
  //    is run as a new instruction instead of being the answer.
  //
  //    Unlike its two neighbours it does not say "wait" — there is something more useful to
  //    do. The question stays up when the user clicks away, so it can be on screen without the
  //    keyboard; reaching for the hotkey then means "back to that", and it gets focus back.
  //    Nothing else: no barge-in (the question may still be being read out), no marker
  //    cleared, no target moved. A press that started nothing changes nothing.
  //
  //    AFTER the confirm, because a dialog is modal and is the thing to answer first. BEFORE
  //    the chain, for the reason the confirm is: a chain parked on a question makes both true,
  //    and telling someone to wait for a chain that is waiting for THEM is the wrong answer.
  if (shell.isAskPending()) {
    console.log(`[main] ${who} refocused the waiting question`);
    shell.focusAsk();
    return false;
  }

  // 4. A chain is partway through (M17).
  //
  //    DELIBERATELY AFTER THE CONFIRM CHECK, and the ordering is the load-bearing part. Inside
  //    a chain, a step parked at its confirm gate makes BOTH conditions true at once — and of
  //    the two messages, only CONFIRM_WAITING points at something the user can act on. Swap
  //    these two and the app tells someone to wait for a chain that is, in fact, waiting for
  //    them.
  //
  //    Without this guard the press would start a second concurrent planner run over the top
  //    of a sequence that is still acting inside Chrome — the same failure M14 §8 found, with
  //    a much wider window to hit, because a chain is on screen for three steps rather than
  //    one. Blocking it (rather than queueing it) is the conservative reading: the plan the
  //    user already approved of finishes, and they repeat themselves once.
  if (chain?.isRunning() === true) {
    const kept = again === undefined ? "no" : (deps.pauseAfterStep?.(again) ?? "no");
    if (kept === "taken") console.log(`[main] ${who} kept: the task pauses after this step`);
    if (kept !== "no") return false;
    console.log(`[main] ${who} ignored - a chain is still running`);
    shell.narrate(CHAIN_RUNNING);
    speech?.speak(toSpokenLine(CHAIN_RUNNING));
    return false;
  }

  // 5. (M42d) The monthly limit is reached. Last: everything above is about something already on
  //    screen or under way, which the limit never stops. Here, rather than when the plan is made, so
  //    nobody speaks a whole instruction first and no recording or screenshot is sent.
  if (deps.overLimit?.(who) === true) return false;
  return true;
}

// `prefill` (M39g): the History page's "Ask again". Everything the hotkey does, by the same
// guards, except the two things that belong to SPEAKING: the microphone is not opened and no
// Realtime session starts, because the instruction is already written. It runs only when Enter is
// pressed, as typed, and never as a transcript (an emptied box sends nothing to the microphone it
// never opened). The window snapshot is taken as for the hotkey: the window the person was
// looking at is the Voice Agent window, and that is what a pointing question would read.
export function createOnInstructionHotkey(deps: InstructionHotkeyDeps): (options?: { prefill?: string }) => void {
  const { shell, voice, speech, detach, runInstruction, now, submitted, realtime, hold } = deps;

  return function press(options?: { prefill?: string }): void {
    const prefill = options?.prefill;
    const asking = prefill !== undefined;
    if (!passesGuards(deps, asking ? "ask again" : "instruction hotkey", () => press(options))) return;

    // 4a. (M23) Nothing blocked the press. The job that had the bar — if one is still working —
    //     is detached HERE, before the bar is reset for the new instruction: from this line on
    //     its narration, results and speech go to its own record and the status pill, and it
    //     will wait rather than open a dialog on someone who is typing. Deliberately after all
    //     four guards: a press that was ignored must not send anything to the background.
    //
    //     (M25) And said in the log, so a job found in the pill can be traced to the press that
    //     put it there. Only here — an ignored press already logs why it was ignored.
    console.log(asking ? "[main] ask again accepted" : "[main] instruction hotkey accepted");
    // M41d. A spoken press is tracked from this moment, the hotkey's own. "Ask again" opens a
    // typed box and records nothing, so it has no hold.
    // M42 F8: with voice off too, with nothing to send on letting go, so the press's repeats are dropped.
    if (!asking) hold?.press(voice !== null ? spokenRelease(voice, shell) : null);
    detach?.("hotkey");

    // 5. Barge-in. Here as well as in startRecording() on purpose: this fires the instant the
    //    key is pressed, while the microphone takes 160-680ms to warm up, so the app goes
    //    quiet when you reach for it rather than when the mic is ready.
    speech?.stop();

    // 6. And the marker goes with it (M15). A pointing overlay answers a question asked at a
    //    moment; reaching for the hotkey is the clearest possible signal that the moment has
    //    passed. Deliberately AFTER all four guards above: a press that was ignored changed
    //    nothing, and should not silently clear the answer to the question still on screen.
    shell.clearPointer();

    // 7a. The screenshot (M36), started here: after every guard (an ignored press must not
    //     replace the picture a waiting instruction will use) and before the bar opens. The bar,
    //     pill and overlay are content-protected, so they never appear in it even once shown.
    shell.beginScreenCapture();

    // 7b. (M37b) And the Realtime session, connecting while the bar opens and you speak. It carries
    //     only its own settings until Enter: an Escape, a click away or nothing said sends nothing.
    if (!asking) realtime?.begin();

    void (async () => {
      // 7. Snapshot the target window BEFORE the bar takes focus (M16.9, fixed at M16.11).
      //
      //    AWAITED, and that is the whole fix. This was fire-and-forget, which meant the
      //    foreground was read a tick (or, on the first press, ~918ms) after showInput() had
      //    already focused the command bar — so the app recorded ITSELF as the target every
      //    time. M16.11 found it by hand: asked about Notepad's File menu, it answered that it
      //    could not read the controls in "Voice-Action Agent".
      //
      //    Deliberately after the guards above — a press that was ignored must not move the
      //    target — and deliberately before showInput(), which is the call that steals focus.
      //    The implementation bounds its own wait, so a slow or dead reader delays the bar by a
      //    known small amount rather than hanging it.
      await shell.snapshotPointTarget();

      const spoken = !asking && voice !== null;
      const typed = shell.showInput(prefill, { listening: spoken }); // resolves on Enter/Escape with whatever was typed
      if (!asking) {
        void voice?.begin(); // ...and it is already listening
        // M35: no voice at all — say so in the bar, after it opened (showInput resets the line).
        if (voice === null) shell.narrate(VOICE_NOT_SET_UP);
      }

      const text = await typed;
      // M37a. The moment Enter was pressed, before the transcript is asked for.
      const enteredAt = now?.();
      // Nothing typed means you dictated, and Enter was the "stop talking" gesture. If you
      // typed (or dismissed the bar), the session was already abandoned and answers "".
      // (M34) The same test decides the marker: one condition, so the two cannot disagree.
      const wasTyped = asking || text.trim().length > 0;
      const instruction = wasTyped ? text : ((await voice?.finish()) ?? "");
      const input: InstructionInput = wasTyped ? "typed" : "spoken";
      // (M37b) The press's session goes with the instruction, which closes it when done. Nothing
      // to run (dismissed, nothing heard): closed here.
      const taken = realtime?.take() ?? null;
      if (instruction.trim().length === 0) taken?.close();
      const press = instruction.trim().length === 0 ? null : taken;

      if (now === undefined || enteredAt === undefined) {
        await runInstruction(instruction, input, undefined, press);
        return;
      }
      // Marked only for something that will run: a dismissed bar must not have its Escape
      // charged to the next thing the app says.
      if (instruction.trim().length > 0) submitted?.set(enteredAt);
      await runInstruction(instruction, input, wasTyped ? {} : { heardMs: now() - enteredAt }, press);
    })();
  };
}

// A LINE TYPED INTO THE OPEN ISLAND (M38 F3, live box 3.4). The hotkey opened the island and its
// one capture has been used; the user types the next instruction and presses Enter. WindowsShell
// hands that line here (`onIslandSubmit`) instead of dropping it, as it did since M0.
//
// The same guards as the hotkey, by the same function. Then the hotkey's own steps, less three
// that belong only to OPENING the bar:
//   - no `snapshotPointTarget()`: the island has the keyboard now, so a snapshot would record the
//     app itself as the window to point into (the M16.11 bug, on a new path). The target taken
//     when the island opened is kept: it is still the window the user was looking at.
//   - no `showInput()`: it resets the page. The thread and the new run are shown in place.
//   - no `voice.begin()`: typing never opens the microphone. Speaking again is a hotkey press.
export function createOnIslandInstruction(deps: InstructionHotkeyDeps): (text: string) => void {
  const { shell, speech, detach, runInstruction, now, submitted, realtime } = deps;

  return (text: string): void => {
    if (text.trim().length === 0) return;
    if (!passesGuards(deps, "island instruction")) return;

    console.log("[main] island instruction accepted");
    detach?.("island");
    speech?.stop();
    shell.clearPointer();
    shell.beginScreenCapture();
    realtime?.begin();
    const press = realtime?.take() ?? null;
    if (now !== undefined) submitted?.set(now());
    void runInstruction(text, "typed", now === undefined ? undefined : {}, press);
  };
}
