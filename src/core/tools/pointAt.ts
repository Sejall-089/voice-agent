import { toScreenRect } from "../screen/geometry.ts";
import { hugRect } from "../screen/hug.ts";
import { asShown, isOpenTab } from "../screen/openTabs.ts";
import { readSettledWindow } from "../screen/pointing.ts";
import { resolveChoice } from "../screen/resolve.ts";
import { sameButtonStill, taskbarCandidates, taskbarShortName } from "../screen/taskbar.ts";
import { ElementNotFoundError, type PointingRefusal } from "../errors.ts";
import type { Candidate, DisplayBounds, Tool, ToolDeps, ToolInput, WindowElements } from "../types.ts";

// M16: show the user where something is on their screen, so THEY can click it.
//
// The one tool in the registry that acts on any application at all rather than on a specific
// one, and the reason it is allowed to is that it does not act on them — it draws a marker over
// them. The guess drives a suggestion and a person is the executor, so the app can be wrong the
// way a colleague pointing at your screen can be wrong.
//
// WHAT M16 CHANGED, AND WHY IT IS THE WHOLE POINT. M15 shipped this on vision: a screenshot went
// to a model and the model returned a bounding box. Live testing found it localizing the WRONG
// CONTROL on real Windows chrome — one tab over on a tab label, ~208px onto a neighbouring
// toolbar icon — which is not imprecision, it is the wrong answer given confidently. That made
// this the single place in the codebase where "the LLM proposes, the planner disposes" was
// broken: vision both proposed (which control) and disposed (where it is).
//
// Now UI Automation enumerates the window's controls with exact rects, code numbers them, and
// the model's entire output surface is one integer. An integer cannot be off by 208 pixels. It
// can be the WRONG integer — a semantic error, which is the error class models are good at, and
// one the user can see in the label drawn beside the marker.
//
// M16 stated: NO SCREENSHOT IS TAKEN AND NOTHING IS SENT ANYWHERE EXCEPT A LIST OF CONTROL NAMES.
// M36 REVERSED THE FIRST HALF, on purpose (spec §2, approved 2026-12-04): with "Let it see my
// screen when I ask" on, the instruction's screenshot goes to the planner and to the chooser, so
// "where do I change the font?" can be explained as well as pointed at (`say`). What M16 was FOR
// is unchanged: the model still answers with a NUMBER from the list, and the marker's rectangle
// still comes from UI Automation. The picture helps it choose; it never measures.
//
// `risk: "caution"`, and the tier is about READING ANOTHER WINDOW, not about the marker.
//   * Not `safe`: it reads the contents of whatever the user was last looking at, and it draws.
//   * Not `reversible`: `risk.ts` reserves that for things recoverable by mechanisms this app
//     owns. The overlay qualifies — `clearPointer()` un-draws it — but the control names have
//     already gone to a model by then, and the tier has to describe the worst half.
//   * Not `dangerous`: nothing reaches another person, nothing is written anywhere, and a
//     confirm dialog in front of every "where's the send button?" would make the capability
//     unusable for the one thing it is for.
export const pointAtTool: Tool = {
  name: "pointAt",
  description:
    "Show the user where something is on their screen by drawing a marker over it. Use this " +
    "when the user asks where something is, or asks to be shown, pointed at, or helped to find " +
    "a button, menu, field, link, or any other on-screen control — for example 'where's the " +
    "send button', 'point at the settings menu', 'show me how to attach a file'. Pass `target` " +
    "as the thing they are looking for, in their own words. This only POINTS: it never clicks " +
    "anything and never types anything, so the user still has to act on it themselves. Do not " +
    "use it to open a website (that is openTarget) or to act inside Gmail or Notion, which " +
    "have their own tools.",
  inputSchema: {
    type: "object",
    properties: {
      target: {
        type: "string",
        description:
          "What to point at, in the user's own words — e.g. \"the send button\", \"the " +
          'settings menu", "the attach file icon".',
      },
      // M36. What to tell them, written from the screenshot when there is one.
      say: {
        type: "string",
        // M36 fix: used ONLY when the window's controls cannot be read. Written before the window
        // is read, so wherever the controls CAN be read, the chooser (which sees them) explains.
        description:
          "Optional. One or two short sentences about what to do, from the screenshot, used only " +
          "if this window's controls cannot be read (a game, a canvas, a remote desktop). Never " +
          "say where it is in pixels or coordinates.",
      },
    },
    required: ["target"],
  },
  risk: "caution",
  background: "foreground-only",
  planPhrase: "point at something on screen",
  // `target` is a literal description of something visible, not a reference to look up. Memory
  // resolution exists to turn "my dashboard" into a URL, and letting it near this argument would
  // rewrite "my inbox" into `https://mail.google.com/...` and then hunt the screen for a URL.
  resolvesReferences: false,
  // Announced BEFORE the window is read. It no longer says "looking at your screen", because
  // that would now be false in a specific and important way: nothing is photographed. What
  // happens is that the controls of one window are read and their NAMES are sent. The narration
  // says the true thing. SAFE — it reads nothing and enumerates nothing.
  //
  // IT NO LONGER NAMES THE TARGET (M37 finding 2, taskbar finding 1.1). `target` is the planner's
  // guess, written before any control was read, and it was spoken before every answer: "the Font
  // or Format menu in the Notepad ribbon or toolbar" (Notepad has no Format menu), and in 1.1 a
  // whole clause about where volume controls usually are. The answer names what was found.
  narrate: (): string => "Checking the controls on screen…",
  // M39i (live finding F4): drawn as the pointer icon in the notch, not shown or spoken.
  narrateAs: "pointing",
  handler: async (input: ToolInput, deps: ToolDeps): Promise<string> => {
    const target = asTarget(input);
    // M36. What the planner wrote to tell the user, from the screenshot. Null when absent.
    // M36 FIX: written before the window was read, so it is used only where the window CANNOT be
    // read (step 1). Live, in Windows 11 Notepad, it said "Click the Format menu" — a menu that
    // Notepad does not have. Once there is a list, the chooser explains instead (step 2).
    const say = asSay(input);

    // 1. Read the window, waiting for its control list to stop moving first. Refuses on its own
    //    terms when the tree is bare (`unreadable`) or still in motion (`unsettled`) — see
    //    core/screen/pointing.ts.
    //
    //    M36: with something to SAY, those two refusals become the answer plus one sentence about
    //    the pointer. A canvas app (a game, a design tool, a remote desktop) exposes no controls,
    //    and the explanation is still worth hearing; nothing is drawn, so nothing can be wrong.
    //
    //    TASKBAR POINTING: an unreadable or unsettled window no longer ends the call on its own.
    //    The taskbar is read next, and if it has buttons the list is the taskbar alone. That is
    //    the live case it was built for: on the desktop, "point out the Bluetooth icon" answered
    //    "I can't point inside this window yet". Without taskbar buttons, or if the chooser finds
    //    nothing among them, the refusal below is exactly the one before.
    let read: Awaited<ReturnType<typeof readSettledWindow>> | null = null;
    let windowRefusal: unknown = null;
    try {
      read = await readSettledWindow({ elements: deps.elements, sleep: deps.sleep });
    } catch (error) {
      if (!isRefusal(error, "unreadable", "unsettled")) throw error;
      windowRefusal = error;
    }
    // 1b. The taskbar (taskbar pointing). One read, no settle loop: the recon measured its count
    //     stable from the first touch. Numbered on from the window's controls. A taskbar that
    //     cannot be read never breaks pointing at the window: it is simply left out.
    //
    //     FINDING 3.2: a taskbar that is THERE but reads EMPTY is not "no taskbar". Opening Start
    //     or Search empties its whole UI Automation tree, from 5 s to 241 s (scripts/taskbar-watch.ps1).
    //     The reader now reads it again through its content window first (WindowsElements.ts,
    //     readTaskbarThrough); "empty" arrives here only when that is empty too.
    //     Taken as "no taskbar", a taskbar question got the window's controls alone and an answer
    //     that never said the taskbar was unreadable. Now the chooser is told, and so is the user.
    const windowCandidates = read?.candidates ?? [];
    const taskbarRead = await readTaskbarCandidates(deps, windowCandidates.length + 1);
    const bar = taskbarRead?.kind === "read" ? taskbarRead : null;
    const taskbarUnreadable = taskbarRead?.kind === "empty";

    const refuseAsBefore = (): string => {
      if (say !== null) return `${say} ${CANNOT_POINT_HERE}`;
      if (taskbarUnreadable && windowRefusal instanceof ElementNotFoundError) {
        throw new ElementNotFoundError(windowRefusal.refusal, `${windowRefusal.message} ${TASKBAR_UNREADABLE}`);
      }
      throw windowRefusal;
    };
    if (read === null && bar === null) return refuseAsBefore();
    const candidates: Candidate[] = [...windowCandidates, ...(bar?.candidates ?? [])];
    const windowTitle = read?.window.windowTitle ?? "the window in front";

    // 2. Ask which one. The model sees names, control types and code-computed position phrases —
    //    never a coordinate. Since M36 it may also see the screenshot, to tell similar entries
    //    apart; its answer is still a number from the list. The M36 fix adds the user's own words
    //    (`target` is the planner's paraphrase, written before the window was read) and lets it
    //    add one SAY line, about the control it actually picked.
    // M45 F13: in a browser, its open tabs are said to be that.
    const frame = read?.window.windowRect;
    const tabs = frame !== undefined && windowCandidates.some((candidate) => isOpenTab(candidate, frame));
    const inBrowser = tabs && (await deps.elements.frontKind().catch(() => "other" as const)) === "browser";
    const choice = await deps.chooser.choose(
      inBrowser && frame !== undefined ? [...windowCandidates.map((candidate) => asShown(candidate, frame)), ...(bar?.candidates ?? [])] : candidates,
      target,
      windowTitle,
      deps.context.screen ?? null,
      deps.instruction ?? null,
      taskbarUnreadable,
    );

    // 3. The deterministic gate. Out of range, "none of these", and two candidates the model
    //    could not have told apart all refuse here rather than becoming a marker. Every refusal
    //    is the pre-M36 one: the planner's `say` is about a window it had not read.
    if (read === null && choice.kind === "none") return refuseAsBefore();
    let chosen: Candidate;
    try {
      chosen = resolveChoice(candidates, choice, target, windowTitle);
    } catch (error) {
      // Finding 3.2: "not found" was said only of the window; say why the taskbar was not looked at.
      if (taskbarUnreadable && isRefusal(error, "not-found")) {
        throw new ElementNotFoundError("not-found", `${(error as Error).message} ${TASKBAR_UNREADABLE}`);
      }
      throw error;
    }
    const explained = choice.kind === "picked" && choice.say !== undefined && choice.say.trim().length > 0
      ? choice.say.trim()
      : null;

    // 4 (taskbar). A taskbar button: no "still in front" check, because the taskbar stays where
    //    it is when the user switches apps, and a marker on it is right whatever is in front. What
    //    CAN change is the taskbar itself (an app opening shifts the buttons after it; an
    //    auto-hidden one slides away), so it is read again and the button must be where it was.
    if (chosen.surface === "taskbar" && bar !== null) {
      const again = await deps.elements.readTaskbar().catch(() => null);
      // Finding 3.2: an empty re-read is Windows hiding the taskbar for a while (Start or
      // Search opened), not the taskbar changing. Still a refusal; the sentence says what to do.
      if (again !== null && again.elements.length === 0) {
        throw new ElementNotFoundError("unreadable", TASKBAR_UNREADABLE);
      }
      if (!sameButtonStill(chosen, bar.taskbar, again)) {
        throw new ElementNotFoundError(
          "stale",
          "The taskbar changed while I was looking — ask me again and I'll read it fresh.",
        );
      }
      // Said and drawn without the button's live value (finding 1.1): "Volume Speakers", not
      // "Volume Speakers (Realtek(R) Audio): 88%". One name for both, so the label and the
      // sentence still agree with each other.
      const name = taskbarShortName(chosen.name);
      await deps.screen.point({ rect: toScreenRect(chosen.rect, bar.display), label: name, surface: "taskbar" });
      const pointing = `Pointing at "${name}" — ${chosen.position} of the taskbar.`;
      return explained === null ? pointing : `${explained} ${pointing}`;
    }
    // Only a window's controls are left, and those exist only when the window was read.
    if (read === null) return refuseAsBefore();
    const { window } = read;

    // 4. IS THIS STILL ABOUT THE RIGHT WINDOW?
    //
    //    A DECISION, NOT AN ACCIDENT. Between the snapshot and this line the app has read a
    //    window, waited out a settle, and made a model call — measured at ~1.9s on a real
    //    Chromium window (M16.8). A user alt-tabbing, or a notification stealing focus, is
    //    comfortably inside that. So: DETECT AND REFUSE, rather than draw anyway.
    //
    //    The tempting alternative is "the rect is still geometrically correct for the window it
    //    came from, so draw it". That reasoning does not survive the overlay being ALWAYS ON
    //    TOP: if the user has switched to another app, the marker is drawn over THAT app, at
    //    coordinates that meant something in a window now hidden behind it. A confident marker
    //    labelled "File" sitting on a browser's tab bar is M15's exact failure mode let back in
    //    through a different door — and M15's asymmetry settles it. A refusal costs a rephrase;
    //    a marker on the wrong application costs a click the user did not intend.
    //
    //    Re-snapshotting instead was rejected too: it would answer a question about a window the
    //    user never asked about.
    //
    //    The window's own bounds are re-read at the same time, because a window DRAGGED since
    //    the enumerate invalidates every rect that came out of it just as thoroughly.
    const check = await deps.elements.verifyTarget();
    if (!check.stillCurrent) {
      throw new ElementNotFoundError(
        "stale",
        `You've switched away from ${window.windowTitle} — ask me again and I'll look at ` +
          `whatever's in front now.`,
      );
    }
    if (
      check.rect.x !== window.windowRect.x ||
      check.rect.y !== window.windowRect.y ||
      check.rect.width !== window.windowRect.width ||
      check.rect.height !== window.windowRect.height
    ) {
      throw new ElementNotFoundError(
        "stale",
        `${window.windowTitle} moved while I was looking — ask me again and I'll re-read it.`,
      );
    }

    // 5. Native screen pixels → DIP. Exact, not estimated: the rect came from the OS. This is
    //    still the one step that fails silently rather than loudly if it is wrong, which is why
    //    `ScreenRect` is branded so nothing else can reach the overlay.
    const display = await deps.screen.displayForNative(window.windowRect);
    //    M39i (live finding F6): the box hugs the word or the icon, not the padded control
    //    (core/screen/hug.ts). What is inside is read for this one control; a failed read is
    //    the same as nothing inside, never a refusal: the control's own box is still right.
    const inner = await deps.elements
      .readInner({ name: chosen.name, controlType: chosen.controlType, rect: chosen.rect })
      .catch(() => null);
    const hugged = hugRect(chosen.rect, inner, chosen.controlType, display.nativeWidth / display.width);
    const rect = toScreenRect(hugged.rect, display);
    await deps.screen.point({ rect, label: chosen.name });

    // The sentence stands on its own, because the marker is the disposable channel and the text
    // is the durable one (§4d). Spoken aloud, or read after the overlay has timed out, this
    // still tells the user where to look — and it names what the app THINKS it found, so a
    // marker sitting on "Discard" while the label says "Send" is visible as a disagreement
    // rather than trusted as an answer.
    //
    // M36: the explanation first, when there is one, then that sentence unchanged. The
    // explanation is the CHOOSER's, about the control it picked (M36 fix), never the planner's.
    const pointing = `Pointing at "${chosen.name}" — ${chosen.position} of ${window.windowTitle}.`;
    return explained === null ? pointing : `${explained} ${pointing}`;
  },
};

// The taskbar's buttons, numbered from `firstNumber`, with the taskbar read and its display;
// "empty" when the taskbar is there but has no elements at all (finding 3.2: Windows empties it
// for a while after Start or Search opens); null when there is no taskbar, it could not be
// read, or none of its buttons is wholly on screen (auto-hidden: nothing is wrong, it is away).
type TaskbarRead =
  | { kind: "read"; taskbar: WindowElements; display: DisplayBounds; candidates: Candidate[] }
  | { kind: "empty" };

async function readTaskbarCandidates(deps: ToolDeps, firstNumber: number): Promise<TaskbarRead | null> {
  let taskbar: WindowElements | null;
  try {
    taskbar = await deps.elements.readTaskbar();
  } catch {
    // The reader says why on its own console line; the window is still worth pointing in.
    return null;
  }
  if (taskbar === null) return null;
  if (taskbar.elements.length === 0) return { kind: "empty" };
  const display = await deps.screen.displayForNative(taskbar.windowRect);
  const candidates = taskbarCandidates(taskbar, display, firstNumber);
  return candidates.length === 0 ? null : { kind: "read", taskbar, display, candidates };
}

// M36. Said after the explanation when nothing could be drawn. Fixed, from code.
export const CANNOT_POINT_HERE = "I can't point inside this window yet, so look for it there.";

// Finding 3.2. Said when the taskbar is there but reads empty. Fixed, from code.
export const TASKBAR_UNREADABLE =
  "I couldn't read the taskbar just now — Windows sometimes hides its buttons after Start or " +
  "Search opens. Ask me again in a little while.";

function isRefusal(error: unknown, ...kinds: PointingRefusal[]): boolean {
  return error instanceof ElementNotFoundError && kinds.includes(error.refusal);
}

// Optional, so anything that is not a non-empty string is simply no explanation: a malformed
// `say` must not stop the pointer from being drawn.
function asSay(input: ToolInput): string | null {
  const value = input["say"];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

// The model is told to pass the user's own words; this is the guard for when it passes nothing.
// Thrown as a plain Error, not a UserFixableError: an empty required argument is a malfunction
// of the call, not a state of the world the user can fix.
function asTarget(input: ToolInput): string {
  const value = input["target"];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error("Tell me what to look for, and I'll point at it.");
  }
  return value.trim();
}
