import { describe, expect, it } from "vitest";
import { buildCandidates } from "../src/core/screen/elements.ts";
import { CHOOSER_SAY_MAX, CHOOSE_CONTROL_SYSTEM, parseChoice, renderChooseRequest } from "../src/core/screen/prompt.ts";
import { resolveChoice } from "../src/core/screen/resolve.ts";
import { ChooserError, ElementNotFoundError } from "../src/core/errors.ts";
import { TREES } from "./FakeElements.ts";
import type { Candidate } from "../src/core/types.ts";

const cands = (key: string): Candidate[] => buildCandidates(TREES[key]!);

const refusalOf = (fn: () => unknown): ElementNotFoundError => {
  try {
    fn();
  } catch (error) {
    if (error instanceof ElementNotFoundError) return error;
    throw error;
  }
  throw new Error("expected a refusal");
};

// ---------------------------------------------------------------------------
// THE THREE FAILURE MODES, KEPT APART.
//
// They are three different facts and they get three different treatments. Folding them into one
// "invalid response" catch-all would tell someone to rephrase when the model correctly said the
// thing is not on screen — which is the design WORKING.
// ---------------------------------------------------------------------------
describe("failure mode 1: a malformed reply", () => {
  it("refuses prose as a ChooserError, not a pointing refusal", () => {
    // A ChooserError means the question could not be answered in the agreed form. It is a
    // different family from ElementNotFoundError, which means we got an answer and it means
    // "don't point".
    expect(() => parseChoice("I think you probably want number 4, the New button."))
      .toThrowError(ChooserError);
  });

  it.each([
    ["prose", "The New button is at the top left."],
    ["a bare number", "4"],
    ["a number with a label", "Number 4"],
    ["an unknown verb", "CHOOSE 4"],
    ["PICK with no number", "PICK"],
    ["PICK with a word", "PICK four"],
    ["an explanation after the answer", "PICK 4\nThat is the New button."],
    ["a preamble before the answer", "Sure!\nPICK 4"],
    ["JSON", '{"pick": 4}'],
    ["AMBIGUOUS with one number", "AMBIGUOUS 4"],
    ["AMBIGUOUS with no numbers", "AMBIGUOUS"],
  ])("rejects %s", (_label, reply) => {
    const error = (() => {
      try {
        parseChoice(reply);
      } catch (e) {
        return e as ChooserError;
      }
      throw new Error("expected a throw");
    })();
    expect(error).toBeInstanceOf(ChooserError);
    expect(error.reason).toBe("unparseable");
  });

  it("treats an empty reply as its own reason", () => {
    const error = (() => {
      try {
        parseChoice("   \n  ");
      } catch (e) {
        return e as ChooserError;
      }
      throw new Error("expected a throw");
    })();
    // "It said nothing" and "it said something unusable" are different diagnoses.
    expect(error.reason).toBe("empty");
  });

  it("never quotes the model's reply back to the screen", () => {
    // The reply describes the contents of the user's window. M15's parseLocateResponse held the
    // same line and this keeps it.
    const secret = "PICK the tab named ACME-Q3-layoffs.xlsx";
    try {
      parseChoice(secret);
    } catch (error) {
      expect((error as Error).message).not.toContain("ACME");
    }
  });

  it("does tolerate formatting noise, which is not a different answer", () => {
    expect(parseChoice("  PICK 4  ")).toEqual({ kind: "picked", number: 4 });
    expect(parseChoice("PICK 4.")).toEqual({ kind: "picked", number: 4 });
    expect(parseChoice("pick 4")).toEqual({ kind: "picked", number: 4 });
    expect(parseChoice("none")).toEqual({ kind: "none" });
    expect(parseChoice("AMBIGUOUS 3, 7")).toEqual({ kind: "ambiguous", numbers: [3, 7] });
  });
});

describe("failure mode 2: a number that does not exist", () => {
  it("refuses an index just past the end of a long list", () => {
    // NOT a theoretical edge case. VS Code's candidate list runs to 83 entries and an index
    // hallucinated a little past the end is exactly the mistake to expect on a long list.
    const candidates = cands("vscode");
    // 84 since M16.11 — disabled controls are kept as candidates now, and this window has one.
    expect(candidates).toHaveLength(84);

    const error = refusalOf(() =>
      resolveChoice(candidates, { kind: "picked", number: 104 }, "the source control icon", "VS Code"),
    );
    expect(error.refusal).toBe("untrustworthy");
  });

  it("is a DIFFERENT refusal from the model saying none", () => {
    const candidates = cands("vscode");
    const outOfRange = refusalOf(() =>
      resolveChoice(candidates, { kind: "picked", number: 999 }, "the gear", "VS Code"),
    );
    const none = refusalOf(() =>
      resolveChoice(candidates, { kind: "none" }, "the gear", "VS Code"),
    );

    expect(outOfRange.refusal).toBe("untrustworthy");
    expect(none.refusal).toBe("not-found");
    expect(outOfRange.message).not.toBe(none.message);
  });

  it("never clamps to the nearest valid index", () => {
    const candidates = cands("notepad");
    // Clamping would put a confident marker on whatever happened to be last in the list.
    expect(() =>
      resolveChoice(candidates, { kind: "picked", number: 27 }, "the File menu", "Notepad"),
    ).toThrowError(ElementNotFoundError);
    expect(candidates).toHaveLength(26);
  });

  it("rejects zero and negatives at the parser, before they reach the gate", () => {
    expect(() => parseChoice("PICK 0")).toThrowError(ChooserError);
    expect(() => parseChoice("PICK -1")).toThrowError(ChooserError);
  });
});

describe("failure mode 3: the model correctly says it is not here", () => {
  it("is a legitimate outcome with its own refusal kind, not an error path", () => {
    const error = refusalOf(() =>
      resolveChoice(cands("notepad"), { kind: "none" }, "the send button", "Notepad"),
    );
    expect(error.refusal).toBe("not-found");
    expect(error).toBeInstanceOf(ElementNotFoundError);
    // Emphatically NOT a ChooserError — the model did exactly what it was asked to do.
    expect(error).not.toBeInstanceOf(ChooserError);
  });

  it("says how many controls it actually looked at, which vision could never do", () => {
    const error = refusalOf(() =>
      resolveChoice(cands("notepad"), { kind: "none" }, "the send button", "Notepad"),
    );
    // Under vision this sentence was the model's word taken on trust. Now it is checkable.
    expect(error.message).toContain("26 controls");
    expect(error.message).toContain("Notepad");
    expect(error.message).toContain('"the send button"');
  });
});

// ---------------------------------------------------------------------------
// AMBIGUITY. Two routes in, one refusal out.
// ---------------------------------------------------------------------------
describe("ambiguity, detected by CODE after the pick", () => {
  // RE-PROVEN AGAINST THE NARROWED RULE (M16.5). This test was originally titled "refuses when
  // the chosen candidate shares its name with another" — which described the OLD rule and is now
  // a false statement of what the gate does. It kept passing after the narrowing, but passing is
  // not the same as testing the right thing, so the assertions below now establish WHY it
  // refuses: the four entries are identical on all three fields the model was shown, which is
  // the only condition the current code refuses on.
  it("refuses four Filter dropdowns that are identical on name, type AND position", () => {
    const candidates = cands("explorer");
    const filters = candidates.filter((c) => c.name === "Filter dropdown");
    expect(filters).toHaveLength(4);

    // The precondition the NEW rule turns on. Without this, the refusal below would tell us
    // nothing about which rule produced it.
    expect(new Set(filters.map((c) => c.controlType)).size).toBe(1);
    expect(new Set(filters.map((c) => c.position)).size).toBe(1);

    const error = refusalOf(() =>
      resolveChoice(
        candidates,
        { kind: "picked", number: filters[0]!.number },
        "the filter dropdown",
        "File Explorer",
      ),
    );
    expect(error.refusal).toBe("ambiguous");
  });

  // THE RULE AS A TRUTH TABLE, on synthetic candidates so each field varies independently.
  //
  // The Explorer cases above are real but they only cover two corners of this table. This one
  // pins the rule exactly, and — the point — CANNOT be satisfied by the old "any shared name"
  // logic: two of the four rows require ACCEPTANCE of a shared name.
  describe("the rule is exactly: identical on name AND type AND position", () => {
    const at = (
      number: number,
      name: string,
      controlType: string,
      position: string,
    ): Candidate => ({
      number,
      name,
      controlType,
      position,
      enabled: true,
      rect: { x: number * 10, y: 0, width: 20, height: 20 },
    });

    it.each([
      ["all three equal", "Button", "top", "refuse"],
      ["control type differs", "Edit", "top", "accept"],
      ["position differs", "Button", "bottom right", "accept"],
    ])("%s -> %s", (_label, otherType, otherPosition, expected) => {
      const candidates = [
        at(1, "Filter", "Button", "top"),
        at(2, "Filter", otherType, otherPosition),
      ];
      const run = (): unknown =>
        resolveChoice(candidates, { kind: "picked", number: 1 }, "the filter", "Test");

      if (expected === "refuse") {
        expect(refusalOf(run).refusal).toBe("ambiguous");
      } else {
        expect(run()).toMatchObject({ number: 1 });
      }
    });

    it("a different name is never ambiguous, whatever else matches", () => {
      const candidates = [
        at(1, "Filter", "Button", "top"),
        at(2, "Sort", "Button", "top"),
      ];
      expect(
        resolveChoice(candidates, { kind: "picked", number: 1 }, "the filter", "Test"),
      ).toMatchObject({ number: 1 });
    });
  });

  it("does not depend on the model admitting the ambiguity", () => {
    // The model answered a confident PICK. Code refused anyway. That is the guarantee: it does
    // not rest on the model choosing to be honest about its own uncertainty.
    const candidates = cands("explorer");
    const filters = candidates.filter((c) => c.name === "Filter dropdown");
    // Indistinguishable on every field the model saw — the current rule's precondition.
    expect(new Set(filters.map((c) => `${c.controlType}|${c.position}`)).size).toBe(1);
    for (const filter of filters) {
      expect(
        refusalOf(() =>
          resolveChoice(candidates, { kind: "picked", number: filter.number }, "filter", "Explorer"),
        ).refusal,
      ).toBe("ambiguous");
    }
  });

  // WORDING CHANGED AT M16.11, from live testing on a five-column Explorer window.
  //
  // These four used to be named "1st / 2nd / 3rd / 4th from the left" — correct, and work: it
  // makes the reader count columns and match that count against their own view, which fails the
  // moment the window is scrolled. Each filter sits INSIDE its own column header ("Name" spans
  // 240-699, its filter 674-697), so the header is a landmark the person is already looking at.
  it("names them by their column header, not by counting from the left", () => {
    const candidates = cands("explorer");
    const filters = candidates.filter((c) => c.name === "Filter dropdown");
    // The precondition: the position phrase cannot separate them, so something else must.
    expect(new Set(filters.map((c) => c.position)).size).toBe(1);

    const error = refusalOf(() =>
      resolveChoice(
        candidates,
        { kind: "picked", number: filters[0]!.number },
        "the filter dropdown",
        "File Explorer",
      ),
    );
    expect(error.message).toContain('under "Name"');
    expect(error.message).toContain('under "Date modified"');
    expect(error.message).toContain('under "Type"');
    expect(error.message).toContain('under "Size"');
    expect(error.message).not.toContain("from the left");
  });

  // THE ORDERING THAT WAS WRONG FIRST TIME. Searching same-row and above-row landmarks together
  // answered "under Sort" and "under More options" for two of the four — toolbar buttons on the
  // row ABOVE, which are narrower than the column headers (Sort 126 wide, Name 459) and so won
  // the narrowest-wins test. A control sharing your row and containing you is your container;
  // one merely above you must never outrank it.
  it("prefers the container on its own row over anything on the row above", () => {
    const candidates = cands("explorer");
    const filters = candidates.filter((c) => c.name === "Filter dropdown");
    const error = refusalOf(() =>
      resolveChoice(candidates, { kind: "picked", number: filters[0]!.number }, "filter", "Explorer"),
    );
    expect(error.message).not.toContain("Sort");
    expect(error.message).not.toContain("More options");
  });

  // ALL OR NOTHING. A sentence mixing "under Name" with "3rd from the left" would make the
  // reader translate between two schemes mid-list.
  it("falls back to ordinals for the WHOLE group when any one has no landmark", () => {
    const at = (n: number, x: number, y: number, w: number, name: string): Candidate => ({
      number: n,
      name,
      controlType: "Button",
      position: "top",
      enabled: true,
      rect: { x, y, width: w, height: 20 },
    });
    // Two icons inside a labelled container, one stranded on its own with nothing enclosing it.
    const candidates = [
      at(1, 0, 0, 200, "Toolbar"),
      at(2, 10, 0, 20, "More"),
      at(3, 40, 0, 20, "More"),
      at(4, 900, 0, 20, "More"),
    ];

    const error = refusalOf(() =>
      resolveChoice(candidates, { kind: "picked", number: 2 }, "more", "App"),
    );
    expect(error.message).toContain("from the left");
    expect(error.message).not.toContain("under");
  });

  it("falls back to ordinals when two candidates share one landmark", () => {
    // Resolving both to "Toolbar" would read as a distinction and be none.
    const at = (n: number, x: number, name: string): Candidate => ({
      number: n,
      name,
      controlType: "Button",
      position: "top",
      enabled: true,
      rect: { x, y: 0, width: n === 1 ? 200 : 20, height: 20 },
    });
    const candidates = [at(1, 0, "Toolbar"), at(2, 10, "More"), at(3, 40, "More")];

    const error = refusalOf(() =>
      resolveChoice(candidates, { kind: "picked", number: 2 }, "more", "App"),
    );
    expect(error.message).toContain("from the left");
    expect(error.message).not.toContain("under");
  });

  // NARROWED FROM "SHARED NAME" BY MEASUREMENT (M16.5). The first version of this gate refused on
  // the name alone. scripts/choose-recon.ts found the case that breaks: asked for "the column
  // header for when things were last changed", the model correctly picked Explorer's "Date
  // modified" SplitButton — and the gate refused it, because Explorer also has a "Date modified"
  // Edit (its filter box). Same name, different control type, and the user's words named one of
  // them unambiguously. Refusing there discards information the model used correctly.
  it("accepts a shared name when the CONTROL TYPE tells them apart", () => {
    const candidates = cands("explorer");
    const dated = candidates.filter((c) => c.name === "Date modified");
    expect(dated).toHaveLength(2);
    expect(new Set(dated.map((c) => c.controlType))).toEqual(new Set(["SplitButton", "Edit"]));

    const header = dated.find((c) => c.controlType === "SplitButton")!;
    const chosen = resolveChoice(
      candidates,
      { kind: "picked", number: header.number },
      "the column header for when things were last changed",
      "File Explorer",
    );
    expect(chosen.controlType).toBe("SplitButton");
  });

  it("accepts a shared name when the POSITION tells them apart", () => {
    const candidates = cands("explorer");
    const details = candidates.filter((c) => c.name === "Details");
    expect(details).toHaveLength(2);
    expect(new Set(details.map((c) => c.position)).size).toBe(2);

    // The model had a discriminator and could have used it, so the answer stands.
    expect(
      resolveChoice(
        candidates,
        { kind: "picked", number: details[0]!.number },
        "details",
        "File Explorer",
      ).number,
    ).toBe(details[0]!.number);
  });

  it("refuses only when NOTHING the model saw could have told them apart", () => {
    // The rule stated as one property: name, control type and position all equal.
    const candidates = cands("explorer");
    const filters = candidates.filter((c) => c.name === "Filter dropdown");
    expect(new Set(filters.map((c) => `${c.controlType}|${c.position}`)).size).toBe(1);

    expect(
      refusalOf(() =>
        resolveChoice(candidates, { kind: "picked", number: filters[0]!.number }, "filter", "Explorer"),
      ).refusal,
    ).toBe("ambiguous");
  });

  it("accepts a unique name without complaint", () => {
    // The three regression targets are all unique, so none of this touches them.
    const candidates = cands("explorer");
    const newButton = candidates.find((c) => c.name === "New")!;
    const chosen = resolveChoice(
      candidates,
      { kind: "picked", number: newButton.number },
      "the new button",
      "File Explorer",
    );
    expect(chosen.rect).toEqual({ x: 9, y: 123, width: 129, height: 67 });
  });

  it("leaves all three M15 regression targets resolvable", () => {
    const notepad = cands("notepad");
    const file = notepad.find((c) => c.name === "File")!;
    const tab = notepad.find((c) => c.name.startsWith("Advice.txt"))!;

    expect(
      resolveChoice(notepad, { kind: "picked", number: file.number }, "the file menu", "Notepad")
        .rect,
    ).toEqual({ x: 4, y: 49, width: 62, height: 48 });
    expect(
      resolveChoice(notepad, { kind: "picked", number: tab.number }, "the advice tab", "Notepad")
        .rect,
    ).toEqual({ x: 454, y: 1, width: 120, height: 48 });
  });
});

describe("ambiguity, volunteered by the MODEL", () => {
  it("refuses and names the entries the model listed", () => {
    const candidates = cands("notepad");
    const error = refusalOf(() =>
      resolveChoice(
        candidates,
        { kind: "ambiguous", numbers: [candidates[0]!.number, candidates[1]!.number] },
        "the tab",
        "Notepad",
      ),
    );
    expect(error.refusal).toBe("ambiguous");
    expect(error.message).toContain(candidates[0]!.name);
    expect(error.message).toContain(candidates[1]!.name);
  });

  it("still refuses when the numbers it listed do not exist", () => {
    const error = refusalOf(() =>
      resolveChoice(cands("notepad"), { kind: "ambiguous", numbers: [900, 901] }, "the tab", "Notepad"),
    );
    // Degrades to the unnamed form rather than throwing something else — the user still learns
    // the app declined to choose.
    expect(error.refusal).toBe("ambiguous");
    expect(error.message).toContain("more than one");
  });
});

// ---------------------------------------------------------------------------
describe("renderChooseRequest", () => {
  it("puts every candidate on a numbered line with name, type and position", () => {
    const candidates = cands("notepad");
    const rendered = renderChooseRequest(candidates, "the File menu", "Advice.txt - Notepad");

    expect(rendered).toContain("Window: Advice.txt - Notepad");
    expect(rendered).toContain("They are looking for: the File menu");
    const file = candidates.find((c) => c.name === "File")!;
    expect(rendered).toContain(`${file.number}. "File" (MenuItem, top left)`);
  });

  it("carries no coordinate anywhere", () => {
    // THE STRUCTURAL PROPERTY OF THE WHOLE MILESTONE: if no pixel value goes into the request,
    // no pixel value can come back in the reply.
    //
    // Asserted by MUTATION rather than by string matching. Searching the rendered text for rect
    // values is unreliable — a rect of 63 collides with candidate number 63 — so instead the
    // same candidates are rendered twice with wildly different rects. If any coordinate reached
    // the prompt, the two renderings would differ.
    const candidates = cands("vscode");
    const moved = candidates.map((c) => ({
      ...c,
      rect: { x: c.rect.x + 7919, y: c.rect.y + 104_729, width: 1, height: 1 },
    }));

    expect(renderChooseRequest(moved, "the source control icon", "VS Code")).toBe(
      renderChooseRequest(candidates, "the source control icon", "VS Code"),
    );
  });

  it("stays a sane size on the densest window measured", () => {
    const rendered = renderChooseRequest(cands("vscode"), "the settings gear", "VS Code");
    expect(rendered.length).toBeLessThan(12_000);
  });

  it("tells the model to decline rather than offer the nearest thing", () => {
    expect(CHOOSE_CONTROL_SYSTEM).toContain("NONE");
    expect(CHOOSE_CONTROL_SYSTEM).toContain("worse in every case");
  });

  // M37 finding 1: the font in Windows 11 Notepad was pointed at "View" (live) and "Writing tools"
  // (eval) because the names sounded related. What the rule does is measured by the eval
  // (tests/eval/screenTalk.eval.test.ts, "F1 LIVE": Settings 5 of 30 without it, 28 of 28 with);
  // this pins that its three parts are still sent.
  it("an app option goes to Settings when listed, never to a control whose name only sounds related", () => {
    expect(CHOOSE_CONTROL_SYSTEM).toContain("has a Settings, Options or Preferences entry, PICK it");
    expect(CHOOSE_CONTROL_SYSTEM).toContain("Never pick a menu or button only because its");
    expect(CHOOSE_CONTROL_SYSTEM).toMatch(/name sounds related \(View, Edit, Tools, Writing tools\)/);
    expect(CHOOSE_CONTROL_SYSTEM).toContain("Otherwise answer NONE.");
  });
});

// ---------------------------------------------------------------------------
// FOUND, BUT GREYED OUT (M16.11).
//
// From live testing on File Explorer: with the "New" button visibly disabled, the app answered
// `I couldn't find "the New button" among the 70 controls I can see` — which says the button is
// not there, about a button sitting on screen in front of the user. The same instruction on a
// window where New was enabled resolved correctly, which is what pinned the cause.
//
// Disabled controls were being filtered out of the candidate list entirely, so "present but
// unusable" and "absent" collapsed into one sentence. They are now kept, marked, and refused
// here with a sentence that says which fact it is.
// ---------------------------------------------------------------------------
describe("a control that is there but disabled", () => {
  const disabled = (name: string): Candidate => ({
    number: 1,
    name,
    controlType: "Button",
    position: "top left",
    enabled: false,
    rect: { x: 9, y: 123, width: 129, height: 67 },
  });

  it("refuses with its own kind, not not-found", () => {
    const error = refusalOf(() =>
      resolveChoice([disabled("New")], { kind: "picked", number: 1 }, "the New button", "Home - File Explorer"),
    );
    expect(error.refusal).toBe("disabled");
  });

  it("says it is THERE, and never says it could not be found", () => {
    const error = refusalOf(() =>
      resolveChoice([disabled("New")], { kind: "picked", number: 1 }, "the New button", "Home - File Explorer"),
    );
    expect(error.message).toContain("is there in Home - File Explorer");
    expect(error.message).toContain("greyed out");
    // The exact wording that was wrong live.
    expect(error.message).not.toContain("couldn't find");
    expect(error.message).not.toContain("controls I can see");
  });

  it("still points at the same control once it is enabled", () => {
    const enabled = { ...disabled("New"), enabled: true };
    expect(
      resolveChoice([enabled], { kind: "picked", number: 1 }, "the New button", "Desktop - File Explorer").rect,
    ).toEqual({ x: 9, y: 123, width: 129, height: 67 });
  });

  it("is reported to the model, so it can pick it at all", () => {
    // The refusal above is only reachable if the disabled control is IN the list. A filter that
    // dropped it would make this branch dead and restore the misleading not-found.
    const rendered = renderChooseRequest([disabled("New")], "the New button", "Home - File Explorer");
    expect(rendered).toContain('1. "New" (Button, top left, disabled)');
  });
});

// M36 fix. The chooser, which has seen the real list, writes the explanation in one SAY line after
// a PICK. The planner's own explanation was written before the window was read and named a menu
// that was not there. Everything that was refused before is still refused: only "PICK, then one
// line that starts with SAY" is new.
describe("the SAY line after a PICK (M36 fix)", () => {
  it("accepts PICK then SAY, and keeps the words", () => {
    expect(parseChoice("PICK 4\nSAY Font is in Settings - open it, then choose Font.")).toEqual({
      kind: "picked",
      number: 4,
      say: "Font is in Settings - open it, then choose Font.",
    });
  });

  it("a PICK alone is exactly what it always was, with no say key at all", () => {
    expect(parseChoice("PICK 4")).toEqual({ kind: "picked", number: 4 });
    expect("say" in parseChoice("PICK 4")).toBe(false);
  });

  it("caps a runaway SAY at CHOOSER_SAY_MAX characters", () => {
    const result = parseChoice(`PICK 2\nSAY ${"x".repeat(1000)}`);
    expect(result.kind === "picked" ? result.say?.length : -1).toBe(CHOOSER_SAY_MAX);
    expect(CHOOSER_SAY_MAX).toBe(300);
  });

  it.each([
    ["SAY alone", "SAY Font is in Settings."],
    ["SAY before the PICK", "SAY Font is in Settings.\nPICK 4"],
    ["NONE then SAY", "NONE\nSAY It is not here."],
    ["AMBIGUOUS then SAY", "AMBIGUOUS 1,2\nSAY Either of these."],
    ["a third line", "PICK 4\nSAY Open it.\nThen choose Font."],
    ["two SAY lines", "PICK 4\nSAY Open it.\nSAY Then choose Font."],
    ["an empty SAY", "PICK 4\nSAY"],
    ["prose after the PICK", "PICK 4\nThat is the New button."],
  ])("still rejects %s", (_label, reply) => {
    expect(() => parseChoice(reply)).toThrowError(ChooserError);
  });

  it("the system prompt offers SAY after PICK only, and never a position", () => {
    expect(CHOOSE_CONTROL_SYSTEM).toContain("After a PICK line only");
    expect(CHOOSE_CONTROL_SYSTEM).toContain("Never say where it is on screen");
    expect(CHOOSE_CONTROL_SYSTEM).toContain("Never add a line after NONE or AMBIGUOUS");
  });

  it("the request carries the user's own words when given, and is unchanged when not", () => {
    const list: Candidate[] = [
      { number: 1, name: "Settings", controlType: "Button", position: "top right", enabled: true, rect: { x: 0, y: 0, width: 1, height: 1 } } as Candidate,
    ];
    const plain = renderChooseRequest(list, "the Format menu", "Notes - Notepad");
    expect(plain).not.toContain("They asked");
    expect(renderChooseRequest(list, "the Format menu", "Notes - Notepad", null)).toBe(plain);
    expect(renderChooseRequest(list, "the Format menu", "Notes - Notepad", "  ")).toBe(plain);
    const withWords = renderChooseRequest(list, "the Format menu", "Notes - Notepad", "where do I change the font?");
    expect(withWords).toBe(`${plain}\nThey asked: "where do I change the font?"`);
  });
});
