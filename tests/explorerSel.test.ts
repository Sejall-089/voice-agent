import { describe, expect, it } from "vitest";
import { parseExplorerLine, parseFrontKindLine, WindowsElements } from "../src/main/uia/WindowsElements.ts";
import { ElementNotFoundError } from "../src/core/errors.ts";
import { baseName, extensionOf } from "../src/core/fileName.ts";
import { CLOUD_ATTRIBUTES, judgeSelection, type SelectionFacts } from "../src/core/files/selection.ts";

// M43c. The host's EXPLORERSEL and FRONTKIND replies, parsed from LITERAL lines (CLAUDE.md: never let a test
// ask the runtime to make its own input). The base64 below is of:
//   QzpcVXNlcnNcc2VqYWxcRG93bmxvYWRzXFJlc3VtZSAoMikucGRm     C:\Users\sejal\Downloads\Resume (2).pdf
//   QzpcVXNlcnNcc2VqYWxcT25lRHJpdmVcRGVza3RvcFxub3Rlcy50eHQ= C:\Users\sejal\OneDrive\Desktop\notes.txt
//   RDpcZG9ubsOpZXNcw6l0w6kuZG9jeA==                         D:\données\été.docx

describe("parseExplorerLine: what the host saw, judged in core", () => {
  const P = "QzpcVXNlcnNcc2VqYWxcRG93bmxvYWRzXFJlc3VtZSAoMikucGRm";

  it("one regular file, read through the tab on top, with its size from the disk", () => {
    expect(parseExplorerLine(`EXPLORERSEL seen tab-top 1 ${P} 1 32 270684`)).toEqual({
      kind: "file",
      path: "C:\\Users\\sejal\\Downloads\\Resume (2).pdf",
      bytes: 270684,
      how: "tab-top",
    });
  });

  it("the desktop and a single tab; padding, accents and a trailing newline", () => {
    expect(parseExplorerLine("EXPLORERSEL seen desktop 1 QzpcVXNlcnNcc2VqYWxcT25lRHJpdmVcRGVza3RvcFxub3Rlcy50eHQ= 1 32 809\r\n")).toMatchObject({
      path: "C:\\Users\\sejal\\OneDrive\\Desktop\\notes.txt",
      how: "desktop",
    });
    expect(parseExplorerLine("EXPLORERSEL seen single-tab 1 RDpcZG9ubsOpZXNcw6l0w6kuZG9jeA== 1 128 0")).toMatchObject({
      path: "D:\\données\\été.docx",
      bytes: 0,
      how: "single-tab",
    });
  });

  // Each of her recon runs, as the host now reports it.
  it.each([
    ["nothing selected (an item focused, not selected)", "EXPLORERSEL seen single-tab 0  0 0 0", "nothing"],
    ["four files selected", "EXPLORERSEL seen single-tab 4  0 0 0", "several"],
    ["a folder", `EXPLORERSEL seen single-tab 1 ${P} 0 0 0`, "not-a-file"],
    ["a file inside a zip (not on disk)", `EXPLORERSEL seen single-tab 1 ${P} 0 0 0`, "not-a-file"],
    ["her online-only OneDrive .xlsx, attributes 0x501620", `EXPLORERSEL seen single-tab 1 ${P} 1 5248544 6744`, "cloud-only"],
    ["the not-explorer reply", "EXPLORERSEL none not-explorer", "not-explorer"],
  ])("%s", (_name, line, why) => {
    expect(parseExplorerLine(line)).toEqual({ kind: "none", why });
  });

  it("a zip is a regular file on disk, so it is a file here (the reader then refuses .zip)", () => {
    expect(parseExplorerLine(`EXPLORERSEL seen single-tab 1 ${P} 1 32 10305`)).toMatchObject({ kind: "file" });
  });

  it.each([
    ["an ERR line", "ERR explorer-unreadable"],
    ["another command's reply", "PAGETEXT none no-page 80"],
    ["a none other than not-explorer", "EXPLORERSEL none several"],
    ["too few fields", `EXPLORERSEL seen tab-top 1 ${P} 1 32`],
    ["too many fields", `EXPLORERSEL seen tab-top 1 ${P} 1 32 12 9`],
    ["a path that is not base64", "EXPLORERSEL seen tab-top 1 C:\\x.pdf 1 32 12"],
    ["a count that is not a whole number", `EXPLORERSEL seen tab-top 1.5 ${P} 1 32 12`],
    ["a negative size", `EXPLORERSEL seen tab-top 1 ${P} 1 32 -1`],
    ["a regular-file flag other than 0 or 1", `EXPLORERSEL seen tab-top 1 ${P} 2 32 12`],
    ["an unknown way", `EXPLORERSEL seen title 1 ${P} 1 32 12`],
    ["an unknown kind", `EXPLORERSEL file ${P} 12 tab-top`],
  ])("undefined for %s", (_name, line) => {
    expect(parseExplorerLine(line)).toBeUndefined();
  });
});

describe("judgeSelection: one readable file, decided from the disk", () => {
  const ONE: SelectionFacts = { how: "tab-top", count: 1, path: "C:\\x\\a.pdf", regularFile: true, attributes: 0x20, bytes: 12 };

  it("one regular file with ordinary attributes (archive, read-only, hidden) is the file", () => {
    for (const attributes of [0x20, 0x1, 0x2, 0x21]) expect(judgeSelection({ ...ONE, attributes }).kind).toBe("file");
  });

  it("each cloud flag alone refuses it", () => {
    for (const attributes of [0x400000, 0x40000, 0x1000, 0x501620]) expect(judgeSelection({ ...ONE, attributes })).toEqual({ kind: "none", why: "cloud-only" });
    expect(CLOUD_ATTRIBUTES).toBe(0x441000);
  });

  it("the order: count first, then the disk, then the cloud", () => {
    expect(judgeSelection({ ...ONE, count: 2, attributes: 0x400000 })).toEqual({ kind: "none", why: "several" });
    expect(judgeSelection({ ...ONE, regularFile: false, attributes: 0x400000 })).toEqual({ kind: "none", why: "not-a-file" });
    expect(judgeSelection({ ...ONE, path: "" })).toEqual({ kind: "none", why: "not-a-file" });
  });
});

describe("parseFrontKindLine", () => {
  it.each(["browser", "explorer", "desktop", "other"])("%s", (kind) => {
    expect(parseFrontKindLine(`FRONTKIND ${kind}`)).toBe(kind);
  });

  it.each(["FRONTKIND", "FRONTKIND chrome", "FRONTKIND browser x", "ERR no-target", "EXPLORERSEL none nothing"])("undefined for %s", (line) => {
    expect(parseFrontKindLine(line)).toBeUndefined();
  });
});

describe("WindowsElements without a snapshot", () => {
  it("selectedFile is refused with the no-target sentence, and frontKind is 'other', without starting the host", async () => {
    const reader = new WindowsElements({ target: () => null, ownWindows: () => [] });
    const refused = await reader.selectedFile().catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ElementNotFoundError);
    expect((refused as Error).message).toMatch(/which window you were looking at/);
    expect(await reader.frontKind()).toBe("other");
    reader.dispose();
  });
});

describe("fileName", () => {
  it.each([
    ["C:\\Users\\sejal\\Downloads\\Resume (2).pdf", "Resume (2).pdf", ".pdf"],
    ["C:/a/b/NOTES.TXT", "NOTES.TXT", ".txt"],
    ["D:\\données\\été.docx", "été.docx", ".docx"],
    ["C:\\x\\.gitignore", ".gitignore", ""],
    ["C:\\x\\Makefile", "Makefile", ""],
    ["C:\\x\\archive.tar.gz", "archive.tar.gz", ".gz"],
  ])("%s", (path, name, extension) => {
    expect(baseName(path)).toBe(name);
    expect(extensionOf(path)).toBe(extension);
  });
});

describe("WindowsElements: the snapshot window is the one asked about (M43c)", () => {
  // By the time readFile runs, the window in front is this app's own bar; the hotkey's snapshot is what
  // the user was looking at. The host is replaced at its one door (`send`), so nothing is spawned.
  function withHost(reply: string) {
    const reader = new WindowsElements({ target: () => 4242, ownWindows: () => [] });
    const sent: string[] = [];
    (reader as unknown as { send: (command: string) => Promise<string> }).send = async (command: string) => {
      sent.push(command);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return reply;
    };
    return { reader, sent };
  }

  it("selectedFile asks about the snapshot's handle", async () => {
    const w = withHost("EXPLORERSEL none not-explorer");
    expect(await w.reader.selectedFile()).toEqual({ kind: "none", why: "not-explorer" });
    expect(w.sent).toEqual(["EXPLORERSEL 4242"]);
    w.reader.dispose();
  });

  it("frontKind asks about the snapshot's handle", async () => {
    const w = withHost("FRONTKIND explorer");
    expect(await w.reader.frontKind()).toBe("explorer");
    expect(w.sent).toEqual(["FRONTKIND 4242"]);
    w.reader.dispose();
  });

  it("a host failure is the fixed Explorer sentence, never the host's words", async () => {
    const w = withHost("ERR explorer-unreadable");
    await expect(w.reader.selectedFile()).rejects.toThrow("I couldn't read File Explorer just then. Ask me again.");
    w.reader.dispose();
  });
});

describe("WindowsElements.fileAt: a file picked in the dialog (M43c part 2)", () => {
  function withHost(reply: string) {
    const reader = new WindowsElements({ target: () => null, ownWindows: () => [] });
    const sent: string[] = [];
    (reader as unknown as { send: (command: string) => Promise<string> }).send = async (command: string) => {
      sent.push(command);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return reply;
    };
    return { reader, sent };
  }
  const PICKED = "D:\\données\\été.docx";
  const B64 = "RDpcZG9ubsOpZXNcw6l0w6kuZG9jeA==";

  it("needs no window: sends the path as base64 and judges the disk's facts as a selection", async () => {
    const w = withHost(`EXPLORERSEL seen chosen 1 ${B64} 1 32 9000`);
    expect(await w.reader.fileAt(PICKED)).toEqual({ kind: "file", path: PICKED, bytes: 9000, how: "chosen" });
    expect(w.sent).toEqual([`FILEFACTS ${B64}`]);
    w.reader.dispose();
  });

  it("a cloud-only or missing picked file is refused by the same judge", async () => {
    expect(await withHost(`EXPLORERSEL seen chosen 1 ${B64} 1 5248544 9000`).reader.fileAt(PICKED)).toEqual({ kind: "none", why: "cloud-only" });
    expect(await withHost(`EXPLORERSEL seen chosen 1 ${B64} 0 0 0`).reader.fileAt(PICKED)).toEqual({ kind: "none", why: "not-a-file" });
  });

  it.each(["ERR explorer-unreadable", `EXPLORERSEL seen tab-top 1 ${B64} 1 32 9000`, "EXPLORERSEL none not-explorer"])(
    "any other reply (%s) is the fixed unreadable sentence",
    async (reply) => {
      const w = withHost(reply);
      await expect(w.reader.fileAt(PICKED)).rejects.toBeInstanceOf(ElementNotFoundError);
      w.reader.dispose();
    },
  );
});
