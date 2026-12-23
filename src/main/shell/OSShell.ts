// Type-only, so this file stays a pure contract with no runtime dependency on /core - the
// names and press limits are core's to own (M18), the keycodes are the shell's.
import type { MediaKey } from "../../core/media.ts";
import type { Screenshot } from "../../core/screen/screenshot.ts";
import type { ResultLook } from "../../core/notch/look.ts";
import type { StepsView } from "../../core/notch/steps.ts";

// The portability contract (spec.md §4). The core NEVER calls OS APIs directly —
// it only calls these methods. Porting to another OS = reimplementing this interface.

export interface CapturedContext {
  selectedText: string | null; // v0: current clipboard contents
  activeApp: string | null; // optional (active-win); may be null
  activeWindowTitle: string | null;
  // M19. True when Gmail reports a message open that this app could read. NOT captured by the
  // shell — the planner adds it from the Gmail surface (core/contextHints.ts) — and absent
  // means "not known to be open", never "known to be closed". A bare fact on purpose: no
  // subject, no sender, nothing the email's author wrote ever reaches the planning prompt.
  emailOpen?: boolean;
  // M36 fix. True when the clipboard text is exactly what it was at the previous request the
  // planner decided, AND that request is being sent as the previous turn. NOT captured by the
  // shell: the planner sets it in `decide()`, on the context it sends to the model only — a tool
  // never sees it. Absent means "not known to be unchanged" (core/llm/prompt.ts labels it).
  clipboardUnchanged?: boolean;
  // M36. The screen as it was when the hotkey was pressed, for the model to look at. NOT
  // captured by `getContext()`: the hotkey starts it before the bar opens and the planner's
  // `captureContext` adds it (core/screen/screenshot.ts). Absent when the setting is off, the
  // capture failed, or the instruction did not come from the hotkey. Never persisted or logged.
  screen?: Screenshot;
  // M36 fix (Sejal's live H5). True when the "Let it see my screen when I ask" setting was OFF
  // when this instruction's context was taken. Set by `captureContext`, never by the shell.
  // Absent: the setting was on, or not asked — a capture that failed is NOT this.
  screenOff?: boolean;
}

export type LocalAction =
  | { kind: "openUrl"; payload: string }
  | { kind: "copyToClipboard"; payload: string }
  // M39i: `icon: "pointing"` draws the narration as the pointer icon in the notch instead of
  // showing its words (core/types.ts `narrateAs`). The words still travel, for a background
  // job's record and for a shell that has no notch.
  | { kind: "notify"; payload: string; icon?: "pointing" }
  // M14. Say this out loud. An ACTION rather than a method on this interface, for the same
  // reason narration is one: the core asks the shell to do a thing, and whether this install
  // can actually speak is the shell's business, not the planner's. A shell with no synthesizer
  // accepts it and does nothing — exactly as `notify` did for every milestone before M10 had
  // anything to narrate. The payload is already speakable (core/speech.ts); nothing downstream
  // rewrites it.
  //
  // `shown` (M37 finding 3) is the written text the payload was derived from. It is never
  // spoken: it only lets the bar caption each spoken sentence as written (core/speech.ts
  // captionsFor). Absent when there is no written twin, and the caption is the spoken sentence.
  | { kind: "speak"; payload: string; shown?: string }
  // M18. Start an installed application. THE PAYLOAD IS THE NAME THE USER SAID — not a path,
  // not a command, not a protocol URI. The shell owns the catalog (`core/apps.ts` for the
  // names, `appLaunch.ts` for the commands) and resolves the name against it, so the only
  // thing crossing this boundary from the model's side is a string a person uttered.
  //
  // That asymmetry with `openUrl` is deliberate. `openUrl` carries a resolved URL because a
  // URL is a value the model can legitimately know and the shell can validate on sight; a
  // command line is neither — there is no check that distinguishes a reasonable one from a
  // harmful one, so the model never gets to write one. Same rule as `pointAt`'s coordinates,
  // which come from the OS and never from a model (§6d).
  | { kind: "openApp"; payload: string }
  // M18. Press a media key - system volume, or whatever owns the Windows media session. The
  // same shape of contract as `openApp` above: the payload is ONE OF SIX NAMES
  // (`core/media.ts`), and the virtual-key code it becomes lives in
  // `src/main/shell/mediaKeys.ts`, where the model cannot reach it.
  //
  // `count` is a REQUEST, not an instruction. The shell resolves it through
  // `pressesFor(key, count)`, which clamps it to 1-15 and forces 1 for every key where a
  // repeat is meaningless or harmful - `mute` and `playPause` are toggles that would land back
  // where they started, and five `next` presses skip five tracks, which is not "next" by any
  // reading of the word. See core/media.ts.
  | { kind: "mediaKey"; payload: MediaKey; count?: number };

// How a confirm is presented, beyond what it asks.
export interface ConfirmOptions {
  // The word on the APPROVE button: "Create issue", "Send reply". Omitted → "Send", which is
  // what every confirm said before a tool could say otherwise (shell/confirmLabel.ts).
  //
  // It changes the word and nothing else. Whatever it says, the approve button is the first
  // one, and Cancel remains the second, the default, and what Escape means.
  //
  // A FIXED STRING FROM A TOOL'S OWN CODE, by contract. It is the one part of the dialog that
  // reads as a command rather than a description, so the planner passes `tool.confirmLabel`
  // and never anything a model, an argument, an email or a server wrote.
  approveLabel?: string;
  // M23. This confirm belongs to a job the user has walked away from, opened by their click
  // in the jobs notch. It is the same dialog with the same buttons; what differs is what it
  // may disturb — nothing. It does not change what the island shows, does not end a capture or
  // a question that is open in it, and does not stop the app speaking.
  // Set by the job's shell from where the job stands, never by a tool or a model.
  detached?: boolean;
  // M45 F2. A detached confirm whose own question is being read aloud: a task's, which is under way in front of her while
  // the island has stepped aside. Once it is answered the reading stops, as an attached one's does. A background job
  // says nothing, so what is being spoken then belongs to something else and is left alone. Set by the job's shell.
  readAloud?: boolean;
  // M39e. The registered name of the tool asking, so the confirm window can show its service's
  // icon (core/notch/confirm.ts). The planner passes `tool.name`, the name the registry holds:
  // it picks an icon and nothing else, and it is never shown as text.
  tool?: string;
}

export interface OSShell {
  // Returns false when the OS refused the combo — another app already owns it. The caller
  // decides what to do about it; silently doing nothing is not an option, because a dead
  // hotkey is indistinguishable from a broken app.
  registerHotkey(combo: string, onTrigger: () => void): boolean;
  getContext(): Promise<CapturedContext>;
  executeAction(action: LocalAction): Promise<{ ok: boolean; error?: string }>;
  showInput(): Promise<string>; // opens command bar, resolves with typed text
  // The result, shown in the bar. `look` (M39b) says what kind of result it is, decided by the
  // app's code where the result is made (core/notch/look.ts): an error is drawn red, a refusal
  // grey, a feature that is not set up with its logo and a button. Absent: a plain answer.
  showResult(text: string, look?: ResultLook): void;
  // M39b. A chain's steps as the notch lists them: the plan when it is previewed, then which step
  // is running and which have finished. Optional: a shell with nowhere to draw it leaves it out,
  // and the plan's preview still arrives as narration (`notify`).
  showSteps?(view: StepsView | null): void;
  // yes/no dialog for `dangerous` actions (core/risk.ts)
  confirm(message: string, options?: ConfirmOptions): Promise<boolean>;
  // Put one question to the user and wait for one typed line.
  //
  // THE TWO "NOTHING"S ARE DIFFERENT, and the return type is what keeps them apart: `""` is an
  // answer — the user pressed Enter on an empty line — and `null` is no answer at all: they
  // pressed Escape, the question timed out, or it could not be asked because something else
  // already had the user's attention. A caller must treat null as "do not proceed", never as
  // an empty answer.
  //
  // Not a gate. `confirm()` is the only thing that approves a `dangerous` action; this collects
  // a missing piece of information and decides nothing.
  askUser(question: string): Promise<string | null>;
}
