import { describe, expect, it } from "vitest";
import { parsePageLine, WindowsElements } from "../src/main/uia/WindowsElements.ts";
import { ElementNotFoundError } from "../src/core/errors.ts";

// M43b. The host's PAGETEXT reply, parsed from LITERAL lines (CLAUDE.md: never let a test ask the
// runtime to make its own input). The base64 below was computed once and written in:
//   "Hello world"                    SGVsbG8gd29ybGQ=
//   "youtube.com"                    eW91dHViZS5jb20=
//   "Café – 21°C\nline two"          Q2Fmw6kg4oCTIDIxwrBDCmxpbmUgdHdv
//   "en.wikipedia.org/wiki/Delhi"    ZW4ud2lraXBlZGlhLm9yZy93aWtpL0RlbGhp

describe("parsePageLine (M43b)", () => {
  it("a page: its text, its address, not cut, and the wait", () => {
    expect(parsePageLine("PAGETEXT 0 0 SGVsbG8gd29ybGQ= eW91dHViZS5jb20=")).toEqual({
      kind: "page",
      text: "Hello world",
      address: "youtube.com",
      truncated: false,
      waitedMs: 0,
    });
  });

  it("UTF-8 text with a newline survives the trip, and a cut page says so", () => {
    expect(parsePageLine("PAGETEXT 1012 1 Q2Fmw6kg4oCTIDIxwrBDCmxpbmUgdHdv ZW4ud2lraXBlZGlhLm9yZy93aWtpL0RlbGhp")).toEqual({
      kind: "page",
      text: "Café – 21°C\nline two",
      address: "en.wikipedia.org/wiki/Delhi",
      truncated: true,
      waitedMs: 1012,
    });
  });

  it("an empty address keeps the text's place, with or without its trailing space", () => {
    const page = { kind: "page", text: "Hello world", address: "", truncated: false, waitedMs: 7 };
    expect(parsePageLine("PAGETEXT 7 0 SGVsbG8gd29ybGQ= ")).toEqual(page);
    expect(parsePageLine("PAGETEXT 7 0 SGVsbG8gd29ybGQ=")).toEqual(page);
  });

  it("an empty text keeps the address in its own place", () => {
    expect(parsePageLine("PAGETEXT 7 0  eW91dHViZS5jb20=")).toEqual({
      kind: "page",
      text: "",
      address: "youtube.com",
      truncated: false,
      waitedMs: 7,
    });
  });

  it("no page, and a page that never became ready, with the wait", () => {
    expect(parsePageLine("PAGETEXT none no-page 240")).toEqual({ kind: "none", why: "no-page", waitedMs: 240 });
    expect(parsePageLine("PAGETEXT none not-ready 3012")).toEqual({ kind: "none", why: "not-ready", waitedMs: 3012 });
  });

  it.each([
    "ERR uia-failed",
    "ERR no-target",
    "INNER none",
    "ENUM e30=",
    "PAGETEXT",
    "PAGETEXT none",
    "PAGETEXT none covered 12",
    "PAGETEXT none no-page",
    "PAGETEXT none no-page -1",
    "PAGETEXT none no-page 12 extra",
    "PAGETEXT x 0 SGVsbG8gd29ybGQ= eW91dHViZS5jb20=",
    "PAGETEXT 12 2 SGVsbG8gd29ybGQ= eW91dHViZS5jb20=",
    "PAGETEXT 12 0 not*base64 eW91dHViZS5jb20=",
    "PAGETEXT 12 0 SGVsbG8gd29ybGQ eW91dHViZS5jb20=",
    "PAGETEXT 12 0 SGVsbG8gd29ybGQ= eW91dHViZS5jb20= extra",
  ])("anything else is not a page: %s", (line) => {
    expect(parsePageLine(line)).toBeUndefined();
  });
});

describe("WindowsElements.readPage without a snapshot (M43b)", () => {
  // With no snapshot the host would read the window in front, and by the time a tool runs that is
  // this app's own bar: an Electron window, so a page the host CAN read. It must refuse first, and
  // it does so before a host process is ever started (nothing is spawned here).
  it("refuses with the no-target sentence and never asks the host", async () => {
    const reader = new WindowsElements({ target: () => null, ownWindows: () => [] });
    const read = reader.readPage(60_000);
    await expect(read).rejects.toBeInstanceOf(ElementNotFoundError);
    await expect(read).rejects.toThrow("I couldn't tell which window you were looking at — click the one you mean and ask again.");
    reader.dispose();
  });
});
