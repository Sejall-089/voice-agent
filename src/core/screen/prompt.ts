import { chooserError } from "../errors.ts";
import type { Candidate, ChoiceResult } from "../types.ts";

// What the model is asked, and the only shapes of answer it may give (M16).
//
// THE PROMPT AND ITS PARSER LIVE IN ONE FILE, exactly as M15's core/vision/prompt.ts did, and
// for the same reason: they are two halves of one contract, and the way this goes wrong is one
// being edited without the other. A form added to the prompt but not the parser reads as "the
// model answered off-contract" on every single call.
//
// WHAT CHANGED FROM M15, AND WHY IT IS THE WHOLE MILESTONE. The vision prompt asked for a
// bounding box — a measurement. This one asks for a NUMBER FROM A LIST WE WROTE. The model is
// doing semantic matching ("which of these is 'the New button'"), which is what models are good
// at, instead of spatial localization, which is what M15 measured them failing at. There is no
// coordinate anywhere in this contract, so there is no coordinate to get wrong.
//
// A NOTE ON WHAT THE TESTS FOR THIS FILE DO AND DO NOT PROVE. They prove the parser handles a
// given reply correctly. They cannot prove the model reliably produces good replies — that the
// semantic match is actually reliable is the hypothesis this redesign rests on, and only live
// verification can speak to it. A green suite here is a proven parser, not a proven premise.

// The answer forms. Deliberately terse rather than JSON: the reply is a few tokens, this rides
// on `LLMClient.complete()` (which both providers already implement and both are already tested
// on), and a one-line grammar is far easier to state unambiguously in a prompt than a schema.
export const CHOOSE_CONTROL_SYSTEM = [
  "You are helping someone find a control in a window on their screen.",
  "You will be given the exact list of controls that window contains, numbered.",
  "Your ONLY job is to say which numbered entry the person means.",
  "You never say where anything is on screen — the positions in the list are already exact,",
  "and a marker is drawn from them. You are choosing, not measuring.",
  "",
  "Answer with EXACTLY ONE LINE, in one of these three forms and nothing else:",
  "  PICK <number>          - one entry clearly matches",
  "  NONE                   - nothing in the list is what they asked for",
  "  AMBIGUOUS <n>,<n>      - several entries match and you cannot tell which was meant",
  "",
  "No punctuation and no other text on that line.",
  "",
  // M36 fix. The explanation comes from here, the one call that has seen the real controls,
  // rather than from the planner, which wrote it before the window was read.
  // M36 fix. "They asked" is the person's own words; "They are looking for" was written by
  // another model BEFORE this window was read, and live it named a menu this window does not have.
  "You may also be told what they asked, in their own words. That decides what they want: the",
  "'looking for' description was written before anyone read this window and can name a control",
  "that is not here. If a control in the list is where what they asked for is done, PICK it.",
  "",
  // M37 finding 1. Asked for the font in Windows 11 Notepad, the chooser picked "View" (live,
  // M37) and "Writing tools" (eval, 2026-12-07) by how the names sounded, and said the font was
  // there; it is under Settings. Nothing in the list says where an option lives.
  "For an option of the app itself (its font, theme, text size or another setting): if the list",
  "has a Settings, Options or Preferences entry, PICK it, because that is where Windows apps",
  "usually keep them, and SAY so with 'usually'. Never pick a menu or button only because its",
  "name sounds related (View, Edit, Tools, Writing tools): its name must say that is where the",
  "thing is (a Font or Format menu for a font). Otherwise answer NONE.",
  "",
  "After a PICK line only, you may add ONE more line:",
  "  SAY <one or two short sentences>   - what that control is and what to do with it, e.g.",
  "                                       SAY That is the Attach button - click it, then choose a file.",
  "Base it only on the list and the screenshot. Never say where it is on screen; the marker shows",
  "that. Never add a line after NONE or AMBIGUOUS.",
  "",
  // Taskbar pointing (after M37). The list may carry the taskbar as a second block.
  "The list may also include the Windows taskbar, as a second block after the window's controls.",
  "Pick a taskbar entry only when they asked about the taskbar or something on it (an app's",
  "taskbar button, Start, Search, the clock, Wi-Fi or the network, the volume, the battery, the",
  "hidden icons), or for something the window does not have and the taskbar does.",
  "Some things sit inside a taskbar popup that is not open now: Bluetooth, Wi-Fi networks and",
  "airplane mode are usually in Quick Settings, behind the Network, Volume or Battery button;",
  "small app icons are behind Show Hidden Icons. For one of those, PICK the button that opens",
  "the popup and SAY what to click after it, saying 'usually', because it differs between PCs.",
  // Finding 3.2: given only the window's controls for a taskbar question, the chooser once picked
  // a Claude control. This rule is a request, not a guarantee; nothing in code can tell a taskbar
  // question from a window one.
  "If the taskbar could not be read just now and they asked about the taskbar or something on",
  "it, answer NONE: never pick a window control in its place.",
  "",
  "Some entries are marked `disabled`. Prefer an enabled entry when one matches. If the only",
  "thing that matches is disabled, still pick it — the app will tell them it is greyed out,",
  "which is a better answer than pretending it is not there.",
  "Answer NONE rather than offering the closest thing you can see — a confident wrong answer",
  "sends someone to the wrong part of their own screen, which is worse in every case than",
  "saying it is not here.",
].join("\n");

// Finding 3.2: shown in place of the taskbar block when the taskbar was there but read empty.
export const TASKBAR_UNREADABLE_LINE = "Taskbar: could not be read just now.";

// The list, plus what they asked for.
//
// Each line carries the three things the model can choose on: the visible NAME, the CONTROL TYPE
// (context only — it is never used to filter), and a POSITION PHRASE that code computed from the
// exact rect. The position is what lets "the button next to the address bar" or "the one on the
// far right" work at all, and note the direction of travel: the model READS position and never
// REPORTS it. M15 had that backwards and paid for it.
export function renderChooseRequest(
  candidates: readonly Candidate[],
  target: string,
  windowTitle: string,
  asked?: string | null,
  taskbarUnreadable?: boolean,
): string {
  // Disabled controls are LISTED, marked. They are still the answer to "where is X" — the app
  // just will not point at one, and it needs to know which entry the person meant in order to
  // say so. See core/screen/elements.ts for the live finding behind this.
  const line = (c: Candidate): string =>
    `${c.number}. "${c.name}" (${c.controlType}, ${c.position}${c.enabled ? "" : ", disabled"})`;
  // Taskbar pointing: the window's controls, then the taskbar's, numbered on. A list with no
  // window entries means the window could not be read (pointAt carries on with the taskbar alone
  // only then), and the request says so rather than showing an empty block.
  const own = candidates.filter((c) => c.surface !== "taskbar");
  const taskbar = candidates.filter((c) => c.surface === "taskbar");
  const windowBlock =
    own.length > 0 || taskbar.length === 0
      ? ["Controls:", ...own.map(line)]
      : ["Its controls could not be read just now."];
  const taskbarBlock =
    taskbar.length > 0
      ? ["", "Taskbar (at the bottom of the screen, not part of the window):", ...taskbar.map(line)]
      : taskbarUnreadable === true
        ? ["", TASKBAR_UNREADABLE_LINE]
        : [];
  return [
    `Window: ${windowTitle}`,
    "",
    ...windowBlock,
    ...taskbarBlock,
    "",
    `They are looking for: ${target.trim()}`,
    // M36 fix. Their own words, when known: `target` is the planner's paraphrase.
    ...(asked && asked.trim().length > 0 ? [`They asked: "${asked.trim()}"`] : []),
  ].join("\n");
}

// Turn the reply into a `ChoiceResult`, or refuse.
//
// STRICTLY SYNTAX ONLY. Whether a picked number actually EXISTS is not this function's business
// — it does not know how many candidates there were, and range checking lives in the
// deterministic gate beside the list it can check against (core/screen/resolve.ts). Same split
// M15 drew between prompt.ts and locate.ts: shape here, meaning there.
//
// Tolerant of whitespace and of a trailing full stop, because those are formatting noise rather
// than a different answer. NOT tolerant of prose around the answer: a model that explains itself
// has not followed the contract, and quietly digging a number out of a sentence would mean
// accepting an answer whose form we cannot verify.
// The longest SAY kept, so a runaway line cannot fill the bar or a minute of speech.
export const CHOOSER_SAY_MAX = 300;

export function parseChoice(reply: string): ChoiceResult {
  const text = reply.trim();
  if (text.length === 0) throw chooserError("empty");

  // One line, or (M36 fix) a PICK line and one SAY line. Anything else is prose, whatever else it
  // contains.
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length < 1 || lines.length > 2) throw chooserError("unparseable");
  let say: string | undefined;
  if (lines.length === 2) {
    const second = /^SAY\s+(.+)$/i.exec(lines[1]!.trim());
    if (!second) throw chooserError("unparseable");
    say = second[1]!.trim().slice(0, CHOOSER_SAY_MAX);
  }

  const line = lines[0]!.trim().replace(/[.\s]+$/, "");

  if (/^NONE$/i.test(line)) {
    if (say !== undefined) throw chooserError("unparseable");
    return { kind: "none" };
  }

  const pick = /^PICK\s+(\d+)$/i.exec(line);
  if (pick) {
    const number = Number(pick[1]);
    // A syntactically fine but nonsensical index. Zero and negatives cannot come out of the
    // regex; this catches the overflow case rather than trusting Number().
    if (!Number.isSafeInteger(number) || number < 1) throw chooserError("unparseable");
    return say === undefined ? { kind: "picked", number } : { kind: "picked", number, say };
  }

  const ambiguous = /^AMBIGUOUS\s+([\d\s,]+)$/i.exec(line);
  if (ambiguous) {
    if (say !== undefined) throw chooserError("unparseable");
    const numbers = ambiguous[1]!
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
      .map(Number);
    if (numbers.length === 0 || !numbers.every((n) => Number.isSafeInteger(n) && n >= 1)) {
      throw chooserError("unparseable");
    }
    // "AMBIGUOUS 4" is a contradiction in terms — one candidate is a PICK. Treated as
    // off-contract rather than silently promoted, because guessing which one the model meant is
    // exactly the kind of helpfulness this whole design removes.
    if (numbers.length < 2) throw chooserError("unparseable");
    return { kind: "ambiguous", numbers };
  }

  throw chooserError("unparseable");
}
