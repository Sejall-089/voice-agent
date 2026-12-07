import { describe, expect, it } from "vitest";
import { describeHeard, heardScript } from "../src/core/speech/heardScript.ts";

// F7. Every input is a literal string (CLAUDE.md M14): nothing here asks the runtime to produce
// its own input. The Japanese line is the one in Sejal's 2026-12-07 photo.

describe("what script a heard line is written in", () => {
  it.each([
    ["what is this?", "latin"],
    ["Post my notes to #bugs.", "latin"],
    ["open the café menu", "latin"],
    ["Zoë's naïve résumé", "latin"],
    ["これは何ですか?", "other"],
    ["这是什么?", "other"],
    ["что это?", "other"],
    ["τι είναι αυτό;", "other"],
    // half-translated: one non-Latin letter is enough
    ["what is これ", "other"],
    ["what is ω", "other"],
    // Katakana's prolonged-sound mark is Script=Common, yet a letter: still not Latin
    ["ー", "other"],
    ["", "none"],
    ["   ", "none"],
    ["?", "none"],
    ["123 456.", "none"],
  ])("%j is %s", (text, script) => {
    expect(heardScript(text)).toBe(script);
  });
});

describe("what the log says about a heard line", () => {
  it("its length in characters (not UTF-16 units) and its script, never its words", () => {
    expect(describeHeard("what is this?")).toBe("13 chars, latin");
    expect(describeHeard("これは何ですか?")).toBe("8 chars, other");
    expect(describeHeard("")).toBe("0 chars, none");
    // an astral character is one character
    expect(describeHeard("𝒜")).toBe("1 chars, other");
    expect(describeHeard("secret plan")).not.toContain("secret");
  });
});
