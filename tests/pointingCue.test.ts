import { describe, expect, it } from "vitest";
import { RELEASE_FALLBACK_MS, namesTarget, onCue, pointingCue } from "../src/core/screen/pointingCue.ts";

// M39f. When the pointer flies: as the voice starts the sentence that names the target; with no
// voice, when the answer shows; and never later than a fallback, so a marker is never lost. The
// sentences are pointAt's own (core/tools/pointAt.ts), written out literally.

const NOTEPAD = [
  "Open the View menu, then choose Font.",
  'Pointing at "View" — top left of Untitled - Notepad.',
];

describe("pointingCue: which sentence names the target", () => {
  it("the first sentence that names it", () => {
    expect(pointingCue(NOTEPAD, "View")).toBe(0);
    expect(pointingCue(['Pointing at "Font" — top of Notepad.'], "Font")).toBe(0);
  });

  it("a later sentence when the first does not", () => {
    expect(pointingCue(["Fonts are set from the menu bar.", 'Pointing at "Edit" — top of Notepad.'], "Edit")).toBe(1);
    expect(
      pointingCue(["It is in the menu bar.", "That is where the options are.", 'Pointing at "Settings" — top right.'], "Settings"),
    ).toBe(2);
  });

  it("none, when no sentence names it", () => {
    expect(pointingCue(["Here it is."], "Volume Speakers")).toBeNull();
    expect(pointingCue([], "View")).toBeNull();
  });

  it("case, spacing and curly quotes do not matter; the whole label must appear", () => {
    expect(namesTarget("Pointing at “volume  speakers” — right of the taskbar.", "Volume Speakers")).toBe(true);
    expect(namesTarget("Pointing at ‘Don’t save’.", "Don't save")).toBe(true);
    expect(namesTarget("The volume is up.", "Volume Speakers")).toBe(false);
    // As words, not letters: "View" is not named by "Preview" or "overview".
    expect(namesTarget("Open the Preview pane for an overview.", "View")).toBe(false);
    expect(namesTarget("Open the Preview pane, then View.", "View")).toBe(true);
    expect(namesTarget('Pointing at "Volume Speakers".', "Volume Speakers")).toBe(true);
    // A label that ends in punctuation still matches where it is followed by more punctuation.
    expect(namesTarget('Pointing at "Save as…".', "Save as…")).toBe(true);
    expect(namesTarget("Anything at all.", "")).toBe(false);
    expect(namesTarget("Anything at all.", "   ")).toBe(false);
  });
});

describe("onCue: what the marker does on each event", () => {
  it("the answer shows with no voice: it flies now", () => {
    expect(onCue("pointed", "View", { kind: "result", willSpeak: false })).toEqual({ release: true });
  });

  it("the answer shows with a voice: it waits for the sentence, at most the fallback", () => {
    expect(RELEASE_FALLBACK_MS).toBe(3_000);
    expect(onCue("pointed", "View", { kind: "result", willSpeak: true })).toEqual({
      release: false,
      state: "answered",
      fallbackMs: 3_000,
    });
  });

  it("the voice starts the sentence naming it: it flies now", () => {
    expect(onCue("answered", "View", { kind: "caption", text: NOTEPAD[1]!, clipMs: 2_400 })).toEqual({ release: true });
  });

  it("a sentence that does not name it: it waits for that sentence to be said, and the fallback after", () => {
    expect(onCue("answered", "View", { kind: "caption", text: "Fonts live in a menu.", clipMs: 2_400 })).toEqual({
      release: false,
      state: "answered",
      fallbackMs: 2_400 + 3_000,
    });
    // A clip whose length could not be read: the fallback alone.
    expect(onCue("answered", "View", { kind: "caption", text: "Fonts live in a menu.", clipMs: null })).toEqual({
      release: false,
      state: "answered",
      fallbackMs: 3_000,
    });
  });

  it("the voice stops before naming it (the queue ran dry, or a barge-in): it flies now", () => {
    expect(onCue("answered", "View", { kind: "caption", text: null, clipMs: null })).toEqual({ release: true });
  });

  // The rule a wrong implementation would break: before this answer was shown, the voice is still
  // finishing something said EARLIER, which may even name the same control.
  it("a sentence, or the voice ending, BEFORE the answer is shown is not about it: ignored", () => {
    expect(onCue("pointed", "View", { kind: "caption", text: 'Pointing at "View" — earlier.', clipMs: 900 })).toEqual({
      release: false,
      state: "pointed",
      fallbackMs: null,
    });
    expect(onCue("pointed", "View", { kind: "caption", text: null, clipMs: null })).toEqual({
      release: false,
      state: "pointed",
      fallbackMs: null,
    });
  });
});
