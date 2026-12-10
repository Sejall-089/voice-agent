import { describe, expect, it } from "vitest";
import { parseForegroundReply, runsAboveUs } from "../src/main/shell/WindowsInputInjector.ts";

// M39 live 3.6 (Sejal, 2026-12-10, P9). The input host's FG reply now carries the window's
// integrity level and its own. Levels as Windows gives them: 4096 low, 8192 medium (an ordinary
// app, and this one), 12288 high (run as administrator), 16384 system; -1 where the host could not
// read one (measured 2026-12-10: winlogon, lsass, dwm and others read -1 from an ordinary process).

const title = (text: string): string => Buffer.from(text, "utf16le").toString("base64");

describe("the input host's foreground reply", () => {
  it("an elevated window under an ordinary app runs above it", () => {
    expect(parseForegroundReply(`FG 722246 ${title("Untitled - Notepad")} 12288 8192`)).toEqual({
      handle: 722246,
      title: "Untitled - Notepad",
      aboveUs: true,
    });
  });

  it("an ordinary window does not", () => {
    expect(parseForegroundReply(`FG 66506 ${title("Claude")} 8192 8192`)?.aboveUs).toBe(false);
  });

  it("an unreadable level is not taken as above: dictation goes on as it did", () => {
    expect(parseForegroundReply(`FG 5 ${title("x")} -1 8192`)?.aboveUs).toBe(false);
    expect(parseForegroundReply(`FG 5 ${title("x")} 12288 -1`)?.aboveUs).toBe(false);
  });

  it("a reply without levels (a host from before) parses, not above", () => {
    expect(parseForegroundReply(`FG 5 ${title("Untitled - Notepad")}`)).toEqual({
      handle: 5,
      title: "Untitled - Notepad",
      aboveUs: false,
    });
  });

  it("an untitled elevated window: the empty title leaves two spaces, and still parses", () => {
    expect(parseForegroundReply("FG 5  12288 8192")).toEqual({ handle: 5, title: null, aboveUs: true });
  });

  it("anything else is unreadable", () => {
    expect(parseForegroundReply("FG")).toBeNull();
    expect(parseForegroundReply("TYPE OK 4")).toBeNull();
  });
});

describe("runs above us", () => {
  it("only a known, higher level", () => {
    expect(runsAboveUs(12288, 8192)).toBe(true);
    expect(runsAboveUs(16384, 8192)).toBe(true);
    expect(runsAboveUs(8192, 8192)).toBe(false);
    expect(runsAboveUs(4096, 8192)).toBe(false); // a low-integrity app is below
    expect(runsAboveUs(-1, 8192)).toBe(false);
  });
});
