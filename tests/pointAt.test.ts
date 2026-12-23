import { describe, expect, it } from "vitest";
import { Planner } from "../src/core/planner.ts";
import { buildRegistry } from "../src/core/registry.ts";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { NoopMemoryResolver } from "../src/core/memory/NoopMemoryResolver.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import { FakeLLM } from "./FakeLLM.ts";
import { FakeScreen } from "./FakeScreen.ts";
import { FakeElements, TREES } from "./FakeElements.ts";
import { FakeChooser } from "./FakeChooser.ts";
import { chooserError } from "../src/core/errors.ts";
import type {
  CapturedContext,
  ElementChooser,
  WindowElements,
} from "../src/core/types.ts";
import type { Screenshot } from "../src/core/screen/screenshot.ts";
import { CANNOT_POINT_HERE } from "../src/core/tools/pointAt.ts";

const NO_CONTEXT: CapturedContext = {
  selectedText: null,
  activeApp: null,
  activeWindowTitle: null,
};

// THE WHOLE PIPELINE, END TO END, against fakes (M16.7).
//
// Every layer below has its own unit tests — enumeration and filtering (elements.test.ts), the
// settle decision (settle.test.ts), the choose contract (choosePrompt.test.ts), the geometry
// (screenGeometry.test.ts). This file exists because a wiring bug BETWEEN correctly-tested
// layers is exactly what those miss: a refusal thrown in one and swallowed in another, a rect
// converted with the wrong display, a step skipped entirely.
//
// So the assertions here are deliberately about the SEAMS. The three regression targets are
// checked as final DIP rectangles rather than as candidate numbers, and every refusal path is
// driven from the planner rather than from the function that raises it.

const TARGET = "the thing";

interface Wiring {
  trees?: WindowElements[];
  probeCounts?: number[];
  chooser?: ElementChooser;
  front?: "browser" | "other";
  switchedAway?: boolean;
  movedTo?: { x: number; y: number; width: number; height: number };
  // M36.
  say?: string;
  screen?: Screenshot;
  // What the planner passes as `target` (default TARGET).
  target?: string;
  // M39i. What is inside a control, by name, and a failing inner read.
  inner?: Record<string, { x: number; y: number; width: number; height: number } | null>;
  failInner?: Error;
}

function setup(wiring: Wiring = {}) {
  const shell = new MockShell({ context: NO_CONTEXT });
  const log = new InMemoryActionLog();
  const screen = new FakeScreen();
  const elements = new FakeElements({
    trees: wiring.trees ?? [TREES["notepad"]!],
    ...(wiring.probeCounts ? { probeCounts: wiring.probeCounts } : {}),
    ...(wiring.switchedAway ? { switchedAway: true } : {}),
    ...(wiring.movedTo ? { movedTo: wiring.movedTo } : {}),
    ...(wiring.inner ? { inner: wiring.inner } : {}),
    ...(wiring.failInner ? { failInner: wiring.failInner } : {}),
    ...(wiring.front ? { front: wiring.front } : {}),
  });
  const chooser = wiring.chooser ?? FakeChooser.picking("File");

  const llm = new FakeLLM({
    kind: "tool",
    name: "pointAt",
    input: {
      target: wiring.target ?? TARGET,
      ...(wiring.say === undefined ? {} : { say: wiring.say }),
    },
  });

  // Twelve `undefined`s to reach the M16 surfaces. The comment this replaces called six of
  // them "the clearest argument in the codebase for making Planner take an options object" —
  // M16 has now doubled it. Left positional deliberately rather than refactored mid-milestone:
  // 33 construction sites across 17 files is not a change to make while wiring a pipeline.
  // Logged as the next cleanup instead.
  const sleeps: number[] = [];
  const planner = new Planner(
    llm,
    shell,
    buildRegistry({ gmail: false, pointing: true }),
    new NoopMemoryResolver(),
    log,
    undefined, // sender
    undefined, // gmail
    undefined, // draft
    undefined, // notion
    undefined, // calendar
    undefined, // speech store
    screen,
    elements,
    chooser,
    async (ms: number) => {
      // Time is a dependency here, not a wall clock: the settle loop's delays are recorded and
      // returned instantly, so a test covering a cold Chromium tree costs nothing to run.
      sleeps.push(ms);
    },
  );

  return { shell, log, screen, elements, chooser, planner, sleeps };
}

// ---------------------------------------------------------------------------
// THE THREE REGRESSION TARGETS, THROUGH THE FULL PIPELINE.
//
// M16.3 proved these resolve to one candidate at the right NATIVE rect. M16.5 proved the model
// picks them. Neither says the two halves are joined correctly, or that the native → DIP
// conversion is handed the right display on the way out. These do.
//
// The expected values are the DIP rectangles hand-computed in tests/screenGeometry.test.ts
// against the 1.5x display, repeated here as literals so a regression anywhere along the chain
// fails in the flow test too, not only in the unit that owns one link of it.
// ---------------------------------------------------------------------------
describe("the three controls M15 pointed at wrongly", () => {
  it("points at Notepad's File menu — native 4,49 62x48 -> DIP 3,33 41x32", async () => {
    const { screen, outcome } = await run({
      trees: [TREES["notepad"]!],
      chooser: FakeChooser.picking("File"),
    });

    expect(outcome.status).toBe("ok");
    expect(screen.pointed).toEqual([
      { rect: { x: 3, y: 33, width: 41, height: 32 }, label: "File" },
    ]);
  });

  it("points at Notepad's Advice.txt TAB — native 454,1 120x48 -> DIP 303,1 80x32", async () => {
    const { screen } = await run({
      trees: [TREES["notepad"]!],
      chooser: FakeChooser.picking("Advice.txt"),
    });

    // The 120x48 hit area, not the 79x23 label UIA nests inside it. That the label never even
    // reaches the chooser is the dedup rule working three layers down.
    expect(screen.pointed).toEqual([
      { rect: { x: 303, y: 1, width: 80, height: 32 }, label: "Advice.txt. Unmodified." },
    ]);
  });

  it("points at Explorer's New button — native 9,123 129x67 -> DIP 6,82 86x45", async () => {
    const { screen } = await run({
      trees: [TREES["explorer"]!],
      chooser: FakeChooser.picking("New"),
    });

    expect(screen.pointed).toEqual([
      { rect: { x: 6, y: 82, width: 86, height: 45 }, label: "New" },
    ]);
  });

  it("converts through the display the WINDOW is on, not a guessed one", async () => {
    const { screen } = await run({
      trees: [TREES["explorer"]!],
      chooser: FakeChooser.picking("New"),
    });
    // The lookup is driven by the window's own rect — the seam that would silently put a marker
    // on the wrong monitor if it were skipped or fed the wrong rectangle.
    expect(screen.displayLookups).toEqual([TREES["explorer"]!.windowRect]);
  });
});

// ---------------------------------------------------------------------------
describe("what reaches the chooser", () => {
  it("passes the filtered candidates, the user's words and the window title", async () => {
    const chooser = FakeChooser.picking("File");
    await run({ trees: [TREES["notepad"]!], chooser });

    const asked = (chooser as FakeChooser).asked;
    expect(asked).toHaveLength(1);
    expect(asked[0]!.target).toBe(TARGET);
    expect(asked[0]!.windowTitle).toBe("Advice.txt - Notepad");
    // 26, not 39: the filter and dedup ran before the model was asked.
    expect(asked[0]!.candidates).toHaveLength(26);
  });

  it("announces the check BEFORE reading the window, and no longer claims to look at a screen", async () => {
    const { shell } = await run({ chooser: FakeChooser.picking("File") });
    // M16 takes no screenshot at all, so "Looking at your screen…" would now be a false
    // statement about what the app just did.
    // M39i (F4): announced as the pointer icon in the notch, and NOT spoken (`narrateAs:
    // "pointing"`, from the tool's declaration). The words stay on the action for the log.
    expect(shell.actions).toEqual([{ kind: "notify", payload: "Checking the controls on screen…", icon: "pointing" }]);
    expect(shell.spoken.filter((t) => t.includes("Checking"))).toEqual([]);
  });

  // The exception is pointAt's alone: every other caution-tier tool still says its narration
  // aloud (CLAUDE.md's non-negotiable). The planner reads it from the tool, never from a model.
  it("only pointAt declares the pointing look: no other registered tool does", () => {
    const registry = buildRegistry({ gmail: true, pointing: true });
    const declared = registry.filter((t) => t.narrateAs !== undefined).map((t) => t.name);
    expect(declared).toEqual(["pointAt"]);
  });

  // M39i pass 2 (P2). The sent look is declared by the two tools whose result is "outcome, a blank
  // line, the exact text sent", both dangerous (their text was approved in the confirm window).
  it("only the two send tools declare the sent result shape, both dangerous", () => {
    const registry = buildRegistry({ gmail: true, pointing: true });
    const declared = registry.filter((t) => t.resultShape !== undefined);
    expect(declared.map((t) => t.name).sort()).toEqual(["sendMessage", "sendReply"]);
    expect(declared.every((t) => t.risk === "dangerous" && t.resultShape === "sent")).toBe(true);
  });

  // M37 finding 2 and taskbar finding 1.1. The narration used to end "…for <target>", and
  // `target` is the planner's guess, written before any control was read: live it was "the Font
  // or Format menu in the Notepad ribbon or toolbar" (Notepad has no Format menu) and, in 1.1, a
  // whole clause about where volume controls usually are. It was spoken before the answer, every
  // time. M36's lesson: words are written by the step that has seen what they describe.
  it("the narration does not speak the planner's guess at the target", async () => {
    const guess = "the Font or Format menu in the Notepad ribbon or toolbar";
    const { shell } = await run({ chooser: FakeChooser.picking("File"), target: guess });
    const said = shell.actions.filter((a) => a.kind === "notify").map((a) => String(a.payload));
    expect(said).toEqual(["Checking the controls on screen…"]);
    expect(said.join(" ")).not.toContain("Format");
  });
});

// ---------------------------------------------------------------------------
// EVERY REFUSAL PATH, DRIVEN FROM THE PLANNER.
//
// Each was built and unit-tested where it is raised. What that cannot show is whether it
// SURVIVES the trip: a `UserFixableError` caught and rewrapped somewhere, an exception swallowed
// by an intermediate `try`, or a path the pipeline simply never reaches. So each is re-proven
// from the outside, and each asserts `screen.pointed` is EMPTY — the milestone's safety property
// is that an answer we do not trust never becomes a marker.
// ---------------------------------------------------------------------------
describe("refusals reach the user, and never draw", () => {
  it("unreadable: a bare tree (Claude desktop, chrome only)", async () => {
    const { outcome, screen } = await run({
      trees: [TREES["claudeBare"]!],
      probeCounts: [14, 14, 14, 14],
      chooser: FakeChooser.picking("Close"),
    });

    // "refused", not "error": every one of these is a UserFixableError, so the planner reports
    // it as something the person can act on rather than as a malfunction. That classification
    // surviving the trip out is itself part of what this file is checking.
    expect(outcome.status).toBe("refused");
    expect(outcome.result).toContain("can't read the controls");
    // Present tense, and it names the window rather than the application.
    expect(outcome.result).toContain("Claude");
    expect(outcome.result).toContain("right now");
    expect(screen.pointed).toEqual([]);
  });

  it("unreadable: a minimized window, which IsOffscreen does not catch", async () => {
    const { outcome, screen } = await run({
      trees: [TREES["notepadMinimized"]!],
      probeCounts: [49, 49, 49],
      chooser: FakeChooser.picking("File"),
    });

    // "refused", not "error": every one of these is a UserFixableError, so the planner reports
    // it as something the person can act on rather than as a malfunction. That classification
    // surviving the trip out is itself part of what this file is checking.
    expect(outcome.status).toBe("refused");
    expect(outcome.result).toContain("can't read the controls");
    expect(screen.pointed).toEqual([]);
  });

  it("unsettled: a tree still growing when the budget runs out", async () => {
    const { outcome, screen, elements } = await run({
      trees: [TREES["claudeWoke"]!],
      probeCounts: [13, 40, 88, 141, 197, 260, 322, 400],
      chooser: FakeChooser.picking("Close"),
    });

    // "refused", not "error": every one of these is a UserFixableError, so the planner reports
    // it as something the person can act on rather than as a malfunction. That classification
    // surviving the trip out is itself part of what this file is checking.
    expect(outcome.status).toBe("refused");
    expect(outcome.result).toContain("still loading");
    expect(screen.pointed).toEqual([]);
    // It never read the tree, because there was never a moment worth reading.
    expect(elements.enumerations).toBe(0);
  });

  it("not-found: the model says none of these", async () => {
    const { outcome, screen } = await run({
      trees: [TREES["notepad"]!],
      chooser: FakeChooser.saying_none(),
    });

    // "refused", not "error": every one of these is a UserFixableError, so the planner reports
    // it as something the person can act on rather than as a malfunction. That classification
    // surviving the trip out is itself part of what this file is checking.
    expect(outcome.status).toBe("refused");
    // The claim vision could never make: it can say how many it looked at.
    expect(outcome.result).toContain("26 controls");
    expect(outcome.result).toContain("Advice.txt - Notepad");
    expect(screen.pointed).toEqual([]);
  });

  it("ambiguous: the model volunteers several", async () => {
    const { outcome, screen } = await run({
      trees: [TREES["notepad"]!],
      chooser: FakeChooser.saying_ambiguous("Advice.txt", "Imp.txt"),
    });

    // "refused", not "error": every one of these is a UserFixableError, so the planner reports
    // it as something the person can act on rather than as a malfunction. That classification
    // surviving the trip out is itself part of what this file is checking.
    expect(outcome.status).toBe("refused");
    expect(outcome.result).toContain("2 things that could be");
    expect(screen.pointed).toEqual([]);
  });

  it("ambiguous: CODE catches indistinguishable twins the model picked between", async () => {
    // Explorer's four "Filter dropdown" buttons — identical name, type and position. The model
    // answered a confident PICK; the gate refuses anyway.
    const { outcome, screen } = await run({
      trees: [TREES["explorer"]!],
      chooser: FakeChooser.picking("Filter dropdown"),
    });

    // "refused", not "error": every one of these is a UserFixableError, so the planner reports
    // it as something the person can act on rather than as a malfunction. That classification
    // surviving the trip out is itself part of what this file is checking.
    expect(outcome.status).toBe("refused");
    expect(outcome.result).toContain("Filter dropdown");
    // Named by column header since M16.11, not by counting from the left — see
    // choosePrompt.test.ts for the live finding behind the wording.
    expect(outcome.result).toContain('under "Name"');
    expect(outcome.result).toContain('under "Date modified"');
    expect(screen.pointed).toEqual([]);
  });

  it("stale: the user switched to another app while we were working", async () => {
    // A DECIDED behaviour, not an accident. ~1.9s passes on a real Chromium window between the
    // snapshot and the marker (M16.8), so alt-tabbing inside that is ordinary. The overlay is
    // always-on-top, so drawing anyway would put a marker labelled "File" over whatever app is
    // now in front, at coordinates that meant something in a window behind it.
    const { outcome, screen, elements } = await run({
      trees: [TREES["notepad"]!],
      chooser: FakeChooser.picking("File"),
      switchedAway: true,
    });

    expect(outcome.status).toBe("refused");
    expect(outcome.result).toContain("switched away");
    expect(screen.pointed).toEqual([]);
    // Checked AFTER the choice, immediately before drawing — the latest possible moment.
    expect(elements.verifications).toBe(1);
  });

  it("stale: the window moved while we were working", async () => {
    // A window dragged between the enumerate and the draw invalidates every rect that came out
    // of it just as thoroughly as a focus change does.
    const { outcome, screen } = await run({
      trees: [TREES["notepad"]!],
      chooser: FakeChooser.picking("File"),
      movedTo: { x: 300, y: 200, width: 1920, height: 1008 },
    });

    expect(outcome.status).toBe("refused");
    expect(outcome.result).toContain("moved while I was looking");
    expect(screen.pointed).toEqual([]);
  });

  it("untrustworthy: an index that does not exist", async () => {
    const { outcome, screen } = await run({
      trees: [TREES["notepad"]!],
      chooser: FakeChooser.picking_number(999),
    });

    // "refused", not "error": every one of these is a UserFixableError, so the planner reports
    // it as something the person can act on rather than as a malfunction. That classification
    // surviving the trip out is itself part of what this file is checking.
    expect(outcome.status).toBe("refused");
    expect(outcome.result).toContain("doesn't match anything I can see");
    expect(screen.pointed).toEqual([]);
  });

  it("a chooser that cannot be reached at all", async () => {
    // Throws what the REAL chooser would throw, not a bare Error: ModelElementClassifier turns a
    // network failure into a ChooserError before it leaves that class, and the thing worth
    // checking here is that the classified error survives the trip out as a refusal rather than
    // surfacing as a malfunction. A fake throwing a raw Error would be testing the fake.
    const { outcome, screen } = await run({
      trees: [TREES["notepad"]!],
      chooser: FakeChooser.failing(chooserError("unreachable", "ECONNREFUSED")),
    });

    // "refused", not "error": every one of these is a UserFixableError, so the planner reports
    // it as something the person can act on rather than as a malfunction. That classification
    // surviving the trip out is itself part of what this file is checking.
    expect(outcome.status).toBe("refused");
    expect(screen.pointed).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
describe("the settle cost, through the pipeline", () => {
  it("a native window pays no delay at all", async () => {
    const { sleeps, elements } = await run({
      trees: [TREES["notepad"]!],
      probeCounts: [49],
      chooser: FakeChooser.picking("File"),
    });

    expect(sleeps).toEqual([]);
    expect(elements.probes).toBe(1);
    expect(elements.enumerations).toBe(1);
  });

  it("a cold Chromium window waits, then answers from the SETTLED list", async () => {
    const { screen, sleeps } = await run({
      trees: [TREES["claudeWoke"]!],
      probeCounts: [13, 613, 613],
      chooser: FakeChooser.picking("Close"),
    });

    // Two settle rounds at 350ms, exactly as settle.test.ts predicts for 13 -> 613 -> 613.
    expect(sleeps).toEqual([350, 350]);
    expect(screen.pointed).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
describe("the registry gate", () => {
  it("does not offer pointAt when pointing is off", () => {
    expect(buildRegistry({ gmail: false }).map((t) => t.name)).not.toContain("pointAt");
    expect(buildRegistry({ gmail: false, pointing: true }).map((t) => t.name)).toContain("pointAt");
  });
});

// ---------------------------------------------------------------------------
// M36: the explanation. The marker still comes from the control list; words only add to it.
//
// M36 FIX (live, Windows 11 Notepad): the planner's `say` is written BEFORE the window is read,
// and said "Click the Format menu" in a Notepad that has none. So once the window has been read,
// the explanation is the CHOOSER's (it saw the list), and the planner's `say` is used only where
// there is no list at all. These tests were re-justified, not re-run: the first one used to assert
// the planner's `say` came first, which is now exactly the wrong behaviour.
// ---------------------------------------------------------------------------
describe("pointAt with something to say (M36)", () => {
  const SHOT: Screenshot = { mime: "image/jpeg", base64: "QUJDRA==", width: 1280, height: 720 };
  const SAY = "That's the Format menu — open it to change the font.";
  const CHOSEN = "File is the menu for saving — open it, then choose Save as.";

  it("the CHOOSER's explanation, then the pointing sentence, drawn from the list", async () => {
    const { outcome, screen } = await run({ trees: [TREES["notepad"]!], chooser: FakeChooser.picking_saying("File", CHOSEN) });
    expect(outcome.status).toBe("ok");
    expect(outcome.result).toBe(
      'File is the menu for saving — open it, then choose Save as. Pointing at "File" — top left of Advice.txt - Notepad.',
    );
    expect(screen.pointed).toEqual([{ rect: { x: 3, y: 33, width: 41, height: 32 }, label: "File" }]);
  });

  it("once the window was read, the planner's blind `say` is never used — with or without the chooser's", async () => {
    const both = await run({ trees: [TREES["notepad"]!], chooser: FakeChooser.picking_saying("File", CHOSEN), say: SAY });
    expect(both.outcome.result).not.toContain("Format");
    expect(both.outcome.result!.startsWith(CHOSEN)).toBe(true);
    const plannerOnly = await run({ trees: [TREES["notepad"]!], chooser: FakeChooser.picking("File"), say: SAY });
    expect(plannerOnly.outcome.result).toBe('Pointing at "File" — top left of Advice.txt - Notepad.');
    expect(plannerOnly.screen.pointed).toHaveLength(1);
  });

  it("without any explanation, the result is exactly the pointing sentence", async () => {
    const { outcome } = await run({ trees: [TREES["notepad"]!], chooser: FakeChooser.picking("File") });
    expect(outcome.result).toBe('Pointing at "File" — top left of Advice.txt - Notepad.');
  });

  it("a blank chooser explanation is no explanation, and the marker is still drawn", async () => {
    const { outcome, screen } = await run({ trees: [TREES["notepad"]!], chooser: FakeChooser.picking_saying("File", "   ") });
    expect(outcome.result).toBe('Pointing at "File" — top left of Advice.txt - Notepad.');
    expect(screen.pointed).toHaveLength(1);
  });

  it("the chooser is handed the instruction's screenshot, and nothing when there is none", async () => {
    const withShot = await run({ trees: [TREES["notepad"]!], chooser: FakeChooser.picking("File"), screen: SHOT });
    expect((withShot.chooser as FakeChooser).asked[0]!.screen).toEqual(SHOT);
    const without = await run({ trees: [TREES["notepad"]!], chooser: FakeChooser.picking("File") });
    expect((without.chooser as FakeChooser).asked[0]!.screen).toBeNull();
  });

  it("the chooser is handed the user's own words, not only the planner's paraphrase", async () => {
    const { chooser } = await run({ trees: [TREES["notepad"]!], chooser: FakeChooser.picking("File") });
    const asked = (chooser as FakeChooser).asked[0]!;
    expect(asked.target).toBe(TARGET);
    expect(asked.words).toBe("where is it?");
  });

  it("in a browser its open tabs are shown to the chooser as that (M45 F13); elsewhere nothing changes", async () => {
    const shown = async (front: "browser" | "other") => {
      const { chooser, screen } = await run({ trees: [TREES["notepad"]!], chooser: FakeChooser.picking("Advice.txt"), front });
      expect(screen.pointed).toHaveLength(1);
      const { candidates } = (chooser as FakeChooser).asked[0]!;
      return candidates.map(({ controlType }) => controlType);
    };
    const [there, here] = [await shown("browser"), await shown("other")];
    expect(here).toContain("TabItem");
    expect(here).not.toContain("open tab");
    expect(there).toEqual(here.map((type) => (type === "TabItem" ? "open tab" : type)));
  });

  it("unreadable window: the explanation plus why there is no marker, nothing drawn", async () => {
    const { outcome, screen } = await run({
      trees: [TREES["claudeBare"]!],
      probeCounts: [14, 14, 14, 14],
      chooser: FakeChooser.picking("Close"),
      say: SAY,
    });
    expect(outcome.status).toBe("ok");
    expect(outcome.result).toBe(`${SAY} ${CANNOT_POINT_HERE}`);
    expect(screen.pointed).toEqual([]);
  });

  it("unsettled window: the same", async () => {
    const { outcome, screen } = await run({
      trees: [TREES["claudeWoke"]!],
      probeCounts: [13, 40, 88, 141, 197, 260, 322, 400],
      chooser: FakeChooser.picking("Close"),
      say: SAY,
    });
    expect(outcome.result).toBe(`${SAY} ${CANNOT_POINT_HERE}`);
    expect(screen.pointed).toEqual([]);
  });

  it("none of these: the pre-M36 refusal, never the planner's guess about a control that is not there", async () => {
    // The live case: the planner said "the Format menu", the chooser found nothing.
    const { outcome, screen } = await run({ trees: [TREES["notepad"]!], chooser: FakeChooser.saying_none(), say: SAY });
    expect(outcome.status).toBe("refused");
    expect(outcome.result).toBe('I couldn\'t find "the thing" among the 26 controls I can see in Advice.txt - Notepad.');
    expect(screen.pointed).toEqual([]);
  });

  it("ambiguous and stale still REFUSE: the explanation may be about the wrong control", async () => {
    const ambiguous = await run({ trees: [TREES["notepad"]!], chooser: FakeChooser.saying_ambiguous("Advice.txt", "Imp.txt"), say: SAY });
    expect(ambiguous.outcome.status).toBe("refused");
    expect(ambiguous.outcome.result).not.toContain(SAY);
    const stale = await run({ trees: [TREES["notepad"]!], chooser: FakeChooser.picking("File"), switchedAway: true, say: SAY });
    expect(stale.outcome.status).toBe("refused");
    expect(stale.outcome.result).not.toContain(SAY);
    expect(stale.screen.pointed).toEqual([]);
  });
});

// A tiny runner so each test reads as a scenario rather than as setup.
async function run(wiring: Wiring) {
  const parts = setup(wiring);
  const outcome = wiring.screen
    ? await parts.planner.run("where is it?", {
        context: { ...NO_CONTEXT, screen: wiring.screen },
        planning: { emailHint: false, emailCheckMs: 0, clipboardChars: 0, screenBytes: 4 },
      })
    : await parts.planner.run("where is it?");
  return { ...parts, outcome };
}

// M39i (live finding F6). The box hugs the word: the chosen control's inner parts are read, for
// that control alone, and drawn around instead of its padded rectangle. Through the planner, so
// the read is shown to happen at the right control and to reach the drawn rect.
describe("the box hugs the word (M39i, F6)", () => {
  // Inside File's native 4,49 62x48: 18,60 33x27, which is DIP 12,40 22x18 on the 1.5x display.
  const FILE_TEXT = { x: 18, y: 60, width: 33, height: 27 };

  it("reads inside the chosen control, and draws around what it found", async () => {
    const { screen, elements } = await run({ chooser: FakeChooser.picking("File"), inner: { File: FILE_TEXT } });
    expect(elements.innerReads).toEqual([{ name: "File", controlType: "MenuItem", rect: { x: 4, y: 49, width: 62, height: 48 } }]);
    expect(screen.pointed).toEqual([{ rect: { x: 12, y: 40, width: 22, height: 18 }, label: "File" }]);
  });

  it("a failed inner read is no refusal: the control's own rect, as before", async () => {
    const { screen, outcome } = await run({ chooser: FakeChooser.picking("File"), failInner: new Error("host gone") });
    expect(outcome.status).toBe("ok");
    expect(screen.pointed).toEqual([{ rect: { x: 3, y: 33, width: 41, height: 32 }, label: "File" }]);
  });

  it("nothing inside: the control's own rect (File is too wide to be squared as an icon)", async () => {
    const { screen } = await run({ chooser: FakeChooser.picking("File"), inner: { File: null } });
    expect(screen.pointed).toEqual([{ rect: { x: 3, y: 33, width: 41, height: 32 }, label: "File" }]);
  });
});
