import { describe, it, expect } from "vitest";
import { formatInline, formatResult } from "../src/core/resultFormat.ts";

// How a result is laid out (M35, B7b): lists and bold found in plain text and returned as data.
// The rendered half (what the bar draws from this data) is in src/renderer/ResultText.test.tsx.
//
// The rule that matters most is the dull one: text with none of these shapes comes back as ONE
// text block, character for character, so a result reads exactly as it did before B7b.

describe("formatResult", () => {
  it.each([
    ["a single line", "Sent."],
    ["line breaks and a blank line", "Created #3: title\n\nhttps://github.com/a/b/issues/3"],
    ["ONE bullet on its own (as likely prose as a list)", "Sent via your Slack webhook.\n\n• shipped on Friday"],
    ["ONE numbered line on its own", "3. is the answer"],
    ["a '*' with no space after it", "*not a bullet\n*nor this"],
    ["a '-' with no text after it", "- \n- "],
    ["Windows line endings", "one\r\ntwo\r\n"],
    ["the empty string", ""],
  ])("passes %s through as one text block, exactly", (_label, text) => {
    expect(formatResult(text)).toEqual([{ kind: "text", text }]);
  });

  it("makes two or more bullet lines a list, with the text around it kept as text", () => {
    expect(formatResult("Before:\n- one\n• two\n* three\nAfter.")).toEqual([
      { kind: "text", text: "Before:" },
      {
        kind: "list",
        ordered: false,
        items: [
          { number: null, text: "one" },
          { number: null, text: "two" },
          { number: null, text: "three" },
        ],
      },
      { kind: "text", text: "After." },
    ]);
  });

  it("makes numbered lines an ordered list and keeps their numbers, with '.' or ')'", () => {
    expect(formatResult("2. two\n3) three")).toEqual([
      {
        kind: "list",
        ordered: true,
        items: [
          { number: 2, text: "two" },
          { number: 3, text: "three" },
        ],
      },
    ]);
  });

  it("does not run a bulleted list into a numbered one", () => {
    const blocks = formatResult("- a\n- b\n1. c\n2. d");
    expect(blocks.map((block) => (block.kind === "list" ? block.ordered : "text"))).toEqual([false, true]);
  });

  it("drops a Windows line ending from a list item's text", () => {
    expect(formatResult("- a\r\n- b")).toEqual([
      { kind: "list", ordered: false, items: [{ number: null, text: "a" }, { number: null, text: "b" }] },
    ]);
  });

  it("keeps markup as plain characters in an item", () => {
    const blocks = formatResult("- <img src=x onerror=alert(1)>\n- ok");
    expect(blocks[0]).toEqual({
      kind: "list",
      ordered: false,
      items: [{ number: null, text: "<img src=x onerror=alert(1)>" }, { number: null, text: "ok" }],
    });
  });
});

describe("formatInline", () => {
  it("passes text with no markers through as one part", () => {
    expect(formatInline("plain text")).toEqual([{ kind: "text", text: "plain text" }]);
  });

  it("finds each bold run separately, never one run from the first marker to the last", () => {
    expect(formatInline("**a** and **b**")).toEqual([
      { kind: "bold", text: "a" },
      { kind: "text", text: " and " },
      { kind: "bold", text: "b" },
    ]);
  });

  it.each([
    ["an unclosed marker", "this is **not closed"],
    ["a space just inside the opening marker", "** spaced**"],
    ["a space just inside the closing marker", "**spaced **"],
    ["nothing between the markers", "****"],
    ["a lone pair of asterisks", "2 ** 3"],
  ])("leaves %s exactly as written", (_label, text) => {
    expect(formatInline(text)).toEqual([{ kind: "text", text }]);
  });

  it("keeps the text on both sides of a bold run", () => {
    expect(formatInline("say **hi** now")).toEqual([
      { kind: "text", text: "say " },
      { kind: "bold", text: "hi" },
      { kind: "text", text: " now" },
    ]);
  });
});
