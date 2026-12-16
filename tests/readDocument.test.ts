import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { decodeText, FILE_CAP_BYTES, FileDocumentReader, formatOf, loadQuietly } from "../src/main/files/readDocument.ts";
import { makeDocx, makePdf } from "./fixtures/makeDocuments.ts";

// M43c. The reader on REAL files written to a temp folder from bytes made in the test (never anyone's own
// files), through the REAL pdfjs-dist and mammoth, so each failure is the type those libraries really raise
// (scripts/document-read-recon.mjs captured them: InvalidPDFException, PasswordException, jszip's Error).

const dir = mkdtempSync(join(tmpdir(), "va-readdoc-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const put = (name: string, bytes: Buffer | Uint8Array | string): string => {
  const path = join(dir, name);
  writeFileSync(path, bytes);
  return path;
};
const reader = new FileDocumentReader();

describe("decodeText: the recon's order (BOM, strict UTF-8, then windows-1252)", () => {
  it("UTF-8 with and without a BOM", () => {
    expect(decodeText(Uint8Array.from([0xef, 0xbb, 0xbf, 0x48, 0xc3, 0xa9]))).toBe("Hé");
    expect(decodeText(Uint8Array.from([0x48, 0xc3, 0xa9]))).toBe("Hé");
  });

  it("UTF-16 LE and BE by their BOMs", () => {
    expect(decodeText(Uint8Array.from([0xff, 0xfe, 0x48, 0x00, 0xe9, 0x00]))).toBe("Hé");
    expect(decodeText(Uint8Array.from([0xfe, 0xff, 0x00, 0x48, 0x00, 0xe9]))).toBe("Hé");
  });

  it("not UTF-8: read as windows-1252, so an ANSI 'Café' and a curly quote come out right", () => {
    expect(decodeText(Uint8Array.from([0x43, 0x61, 0x66, 0xe9]))).toBe("Café");
    expect(decodeText(Uint8Array.from([0x93, 0x68, 0x69, 0x94]))).toBe("\u201chi\u201d");
  });

  it("a NUL byte with no UTF-16 BOM is binary", () => {
    expect(decodeText(Uint8Array.from([0x4d, 0x5a, 0x00, 0x00, 0x03]))).toBeNull();
  });
});

describe("formatOf", () => {
  it.each([
    ["a.TXT", "text"], ["notes.md", "text"], ["data.csv", "text"], ["app.ts", "text"],
    ["Resume (2).pdf", "pdf"], ["Plan.DOCX", "docx"],
    ["sheet.xlsx", null], ["old.doc", null], ["photo.jpg", null], ["archive.zip", null], ["Makefile", null],
  ])("%s", (name, format) => {
    expect(formatOf(`C:\\x\\${name}`)).toBe(format);
  });
});

describe("FileDocumentReader", () => {
  it("a text file", async () => {
    expect(await reader.read(put("a.txt", "Meeting at 3.\n"), 60_000)).toEqual({ kind: "text", format: "text", text: "Meeting at 3.\n", truncated: false });
  });

  it("a text file over the cap is cut and marked", async () => {
    const read = await reader.read(put("long.md", "x".repeat(120)), 100);
    expect(read).toEqual({ kind: "text", format: "text", text: "x".repeat(100), truncated: true });
  });

  it("an empty text file has no text; a NUL-filled .txt is binary", async () => {
    expect(await reader.read(put("empty.txt", "  \n"), 100)).toEqual({ kind: "none", why: "no-text" });
    expect(await reader.read(put("bin.txt", Buffer.from([0x4d, 0x5a, 0, 0, 3])), 100)).toEqual({ kind: "none", why: "binary" });
  });

  it("a PDF with a text layer: every page's text, in order, and the page count", async () => {
    const read = await reader.read(put("report.pdf", makePdf(["Revenue grew 12 percent.", "Costs fell (a little)."])), 60_000);
    expect(read).toMatchObject({ kind: "text", format: "pdf", pages: 2, truncated: false });
    expect(read.kind === "text" && read.text).toMatch(/^Revenue grew 12 percent\.\s+Costs fell \(a little\)\.$/);
  });

  it("a PDF with NO text layer (as a scan) is no-text, not damaged", async () => {
    expect(await reader.read(put("scan.pdf", makePdf([null, null])), 60_000)).toEqual({ kind: "none", why: "no-text" });
  });

  it("a PDF over the cap is cut, and stops reading pages once past it", async () => {
    const read = await reader.read(put("big.pdf", makePdf(["a".repeat(80), "b".repeat(80), "c".repeat(80)])), 100);
    expect(read).toMatchObject({ kind: "text", truncated: true });
    expect(read.kind === "text" && read.text.length).toBe(100);
    expect(read.kind === "text" && read.text).not.toContain("c");
  });

  it("a password-protected PDF: pdfjs's own PasswordException becomes 'password'", async () => {
    expect(await reader.read(put("locked.pdf", makePdf(["Salary list."], "secret")), 60_000)).toEqual({ kind: "none", why: "password" });
  });

  it("a damaged PDF: InvalidPDFException becomes 'damaged'", async () => {
    expect(await reader.read(put("broken.pdf", "%PDF-1.4\nthis is not really a pdf\n"), 60_000)).toEqual({ kind: "none", why: "damaged" });
  });

  it("a .docx, and one over the cap", async () => {
    const path = put("plan.docx", await makeDocx(["Project plan for the launch.", "Second paragraph."]));
    expect(await reader.read(path, 60_000)).toEqual({ kind: "text", format: "docx", text: "Project plan for the launch.\n\nSecond paragraph.", truncated: false });
    expect(await reader.read(path, 10)).toEqual({ kind: "text", format: "docx", text: "Project pl", truncated: true });
  });

  it("a .docx that is not a zip (jszip's plain Error) is damaged", async () => {
    expect(await reader.read(put("fake.docx", "not a zip"), 60_000)).toEqual({ kind: "none", why: "damaged" });
  });

  it("an unsupported type is refused without reading", async () => {
    expect(await reader.read(join(dir, "never-written.xlsx"), 60_000)).toEqual({ kind: "none", why: "unsupported" });
  });

  it("a file that is gone, or a folder, is unreadable", async () => {
    expect(await reader.read(join(dir, "gone.txt"), 60_000)).toEqual({ kind: "none", why: "unreadable" });
    expect(await reader.read(join(dir, "."), 60_000)).toEqual({ kind: "none", why: "unsupported" });
  });

  it("over the size cap: refused before reading", async () => {
    const path = put("huge.txt", Buffer.alloc(FILE_CAP_BYTES + 1, 0x61));
    expect(await reader.read(path, 60_000)).toEqual({ kind: "none", why: "too-big" });
  });
});

describe("loadQuietly: pdfjs's load-time warnings about the canvas it is packaged without", () => {
  // The three lines exactly as the packaged recon printed them (scripts/readfile-packaged-recon.mjs).
  const CANVAS = `Warning: Cannot load "@napi-rs/canvas" package: "Error: Cannot find module '@napi-rs/canvas'\nRequire stack:\n- C:\\Users\\someone\\AppData\\Local\\Programs\\Voice Agent\\resources\\app.asar\\node_modules\\pdfjs-dist\\legacy\\build\\pdf.mjs".`;
  const MATRIX = "Warning: Cannot polyfill `DOMMatrix`, rendering may be broken.";
  const PATH2D = "Warning: Cannot polyfill `Path2D`, rendering may be broken.";

  it("drops those three while loading, keeps every other warning, and puts warn back after", async () => {
    const seen: unknown[][] = [];
    const original = (...args: unknown[]) => void seen.push(args);
    const target = { warn: original };
    const loaded = await loadQuietly(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      for (const line of [CANVAS, MATRIX, PATH2D, "Warning: something else", "[main] a line of the app's own"]) target.warn(line);
      return 7;
    }, target);
    expect(loaded).toBe(7);
    expect(seen).toEqual([["Warning: something else"], ["[main] a line of the app's own"]]);
    expect(target.warn).toBe(original);
  });

  it("puts warn back when the load fails too", async () => {
    const original = () => undefined;
    const target = { warn: original };
    await expect(loadQuietly(() => Promise.reject(new Error("no module")), target)).rejects.toThrow("no module");
    expect(target.warn).toBe(original);
  });
});
