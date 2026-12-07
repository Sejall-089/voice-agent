import { describe, expect, it } from "vitest";
import { captionsFor, splitForSpeech, toSpokenResult } from "../src/core/speech.ts";

// M37 finding 3: the caption showed each sentence as rewritten for the voice. H7's photo read
// "Simple math check:, 15/100 × 240 = 36." where the answer said "Simple math check: (15/100)
// × 240 = 36.". The spoken sentences below are written out by hand (CLAUDE.md M14: never let the
// code under test produce its own input); the last block also runs the real pipeline end to end.

describe("each spoken sentence is captioned as written", () => {
  it("H7's line: the brackets come back", () => {
    const written = "15% of 240 is 36. Simple math check: (15/100) × 240 = 36.";
    const parts = ["15% of 240 is 36.", "Simple math check:, 15/100 × 240 = 36."];
    expect(captionsFor(parts, written)).toEqual(["15% of 240 is 36.", "Simple math check: (15/100) × 240 = 36."]);
  });

  it("times keep their colons", () => {
    const written = "Your meeting starts at 3:30 PM. It runs until 4:00 PM.";
    const parts = ["Your meeting starts at 3 30 PM.", "It runs until 4 PM."];
    expect(captionsFor(parts, written)).toEqual(["Your meeting starts at 3:30 PM.", "It runs until 4:00 PM."]);
  });

  it("a channel keeps its #, a date its short form, a link its whole URL", () => {
    expect(captionsFor(["Posted to design-team."], "Posted to #design-team.")).toEqual(["Posted to #design-team."]);
    expect(captionsFor(["Your next event is on Wednesday 26 August at 3 PM."], "Your next event is on Wed, 26 Aug at 3:00 PM.")).toEqual([
      "Your next event is on Wed, 26 Aug at 3:00 PM.",
    ]);
    expect(captionsFor(["Opened github.com for you."], "Opened https://github.com/dashboard for you.")).toEqual([
      "Opened https://github.com/dashboard for you.",
    ]);
  });

  it("a spoken sentence made of two short written ones gets both, as written", () => {
    // splitForSpeech joins "OK." to the next piece: it is shorter than MIN_SPOKEN_PIECE.
    expect(captionsFor(["OK. Sent it to bugs."], "OK. Sent it to #bugs.")).toEqual(["OK. Sent it to #bugs."]);
  });

  it("list lines: the item as written, without its bullet", () => {
    const written = "• Standup at 9:00 AM\n• Design review at 3:30 PM";
    expect(captionsFor(["Standup at 9 AM.", "Design review at 3 30 PM."], written)).toEqual([
      "Standup at 9:00 AM",
      "Design review at 3:30 PM",
    ]);
  });

  it("bold markers are left out, not drawn as asterisks", () => {
    expect(captionsFor(["The answer is 36."], "The answer is **36**.")).toEqual(["The answer is 36."]);
  });
});

describe("no written twin: the caption is the spoken sentence, as before", () => {
  it("nothing written was passed", () => {
    const parts = ["Simple math check:, 15/100 × 240 = 36."];
    expect(captionsFor(parts, undefined)).toEqual(parts);
  });

  it("the app's own offer, which nobody wrote", () => {
    const written = "First thing. Second thing.";
    const parts = ["First thing.", "There's more.", "Want me to read the rest?"];
    expect(captionsFor(parts, written)).toEqual(["First thing.", "There's more.", "Want me to read the rest?"]);
  });

  it("a sentence cut in the middle is never captioned with the whole written sentence", () => {
    const written = "This sentence goes on for a long while and then keeps going past the cut.";
    const parts = ["This sentence goes on for a long while."];
    expect(captionsFor(parts, written)).toEqual(parts);
  });

  it("a tool's own spoken form that matches nothing written", () => {
    const parts = ["You have 3 events today."];
    expect(captionsFor(parts, "Mon 7 Dec\n09:00 Standup\n15:30 Design review")).toEqual(parts);
  });

  it("one unmatched sentence does not stop the ones after it from matching", () => {
    const written = "Posted to #bugs. Check the thread.";
    const parts = ["Something unrelated here.", "Posted to bugs.", "Check the thread."];
    expect(captionsFor(parts, written)).toEqual(["Something unrelated here.", "Posted to #bugs.", "Check the thread."]);
  });

  it("matching moves forward: a written sentence used once is not reused for a later part", () => {
    // Written once, spoken twice: only the first gets the written "#"; reuse would show it twice.
    const captions = captionsFor(["Sent to bugs.", "Sent to bugs."], "Sent to #bugs.");
    expect(captions).toEqual(["Sent to #bugs.", "Sent to bugs."]);
  });
});

describe("through the real pipeline (toSpokenResult, then splitForSpeech)", () => {
  const captionsOf = (written: string): { parts: string[]; captions: string[] } => {
    const parts = splitForSpeech(toSpokenResult(written).text);
    return { parts, captions: captionsFor(parts, written) };
  };

  it("H7's answer", () => {
    const { parts, captions } = captionsOf("15% of 240 is 36. Simple math check: (15/100) × 240 = 36.");
    expect(parts[1]).toContain(":,"); // the spoken form is what it was: only the caption changes
    expect(captions).toEqual(["15% of 240 is 36.", "Simple math check: (15/100) × 240 = 36."]);
  });

  it("a long answer: written sentences, then the app's own offer as spoken", () => {
    const written =
      "The meeting moved to 3:30 PM on Wed, 26 Aug. " +
      "Alex (the organiser) says the agenda is unchanged. " +
      "Bring the Q3 numbers and the draft from #design-team. " +
      "Rooms are tight, so it is online only this week. " +
      "The link is https://meet.example.com/abc and it opens five minutes early.";
    const { captions } = captionsOf(written);
    expect(captions[0]).toBe("The meeting moved to 3:30 PM on Wed, 26 Aug.");
    expect(captions[1]).toBe("Alex (the organiser) says the agenda is unchanged.");
    expect(captions).toContain("Want me to read the rest?");
    expect(captions.join(" ")).not.toContain("3 30");
  });
});
