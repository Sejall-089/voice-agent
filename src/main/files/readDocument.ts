import { readFile, stat } from "node:fs/promises";
import { extensionOf } from "../../core/fileName.ts";
import type { DocumentRead, DocumentReader } from "../../core/types.ts";

// M43c. The text of a file the user selected (core/tools/readFile.ts), read in main: Node's fs, pdfjs-dist
// (Apache-2.0) for PDFs and mammoth (BSD-2) for .docx. Measured first (scripts/document-read-recon.mjs, her
// files, 2026-12-16): a 1-page PDF in 178 ms, a .docx in 40 ms, a .txt in 0 ms.
//
// What it promises:
//   - It reads the one path it is given, and only after the size check: nothing over FILE_CAP_BYTES is read.
//   - Text and code: a BOM first (UTF-8, UTF-16 LE or BE), then strict UTF-8, then windows-1252 (Windows'
//     ANSI code page for English and western European text), as the recon told them apart. A NUL byte with no
//     UTF-16 BOM is "binary".
//   - PDFs: pdfjs's legacy build (the one for Node), with no fonts loaded, page by page, stopping once the cap
//     is passed. CVE-2024-4367's eval'd font path is gone in pdfjs 6: the `isEvalSupported` setting no longer
//     exists, and its worker holds no `new Function(` (checked 2026-12-16, 6.5.438).
//     A PDF where no page has text has no text layer: "no-text", which a scanned PDF is.
//   - Failures become fixed reasons by the TYPE the recon captured: PasswordException, InvalidPDFException
//     (and pdfjs's other parse errors) and jszip's plain Error for a .docx that is not a zip.
//   - Nothing is logged here: not the path, not the text. The tool logs a count.

export const FILE_CAP_BYTES = 25 * 1024 * 1024;

const TEXT_EXTENSIONS = new Set([
  ".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".log", ".ini", ".cfg", ".conf", ".toml", ".yaml", ".yml",
  ".xml", ".html", ".htm", ".css", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".py", ".java", ".c", ".h",
  ".cpp", ".hpp", ".cs", ".go", ".rs", ".rb", ".php", ".sh", ".ps1", ".bat", ".sql", ".srt", ".vtt", ".rtf",
]);

// M43c part 2. What the open-file dialog offers first (main.ts): every extension the reader reads.
export const READABLE_EXTENSIONS: readonly string[] = [...TEXT_EXTENSIONS, ".pdf", ".docx"];

export function formatOf(path: string): "text" | "pdf" | "docx" | null {
  const extension = extensionOf(path);
  if (extension === ".pdf") return "pdf";
  if (extension === ".docx") return "docx";
  return TEXT_EXTENSIONS.has(extension) ? "text" : null;
}

// Bytes to text, by the recon's order. Pure, so each encoding is tested on literal bytes.
export function decodeText(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder("utf-8").decode(bytes.subarray(3));
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function capped(text: string, cap: number): { text: string; truncated: boolean } {
  return text.length > cap ? { text: text.slice(0, cap), truncated: true } : { text, truncated: false };
}

// pdfjs is loaded on first use, not at app start: it is a large module and most runs never read a PDF.
type Pdfjs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
let pdfjs: Promise<Pdfjs> | null = null;
const loadPdfjs = (): Promise<Pdfjs> => (pdfjs ??= loadQuietly(() => import("pdfjs-dist/legacy/build/pdf.mjs")));

// pdfjs warns as it loads under Node that its optional drawing backend (@napi-rs/canvas) is missing. It is
// left out of the package on purpose (electron-builder.yml; text extraction never draws, and
// scripts/readfile-packaged-recon.mjs reads a PDF without it). The first warning quotes the install path, and
// with it the Windows user name, and every console line goes to the log file (teeConsole). So those three
// lines are dropped, only while pdfjs loads; any other warning still reaches the log.
const PDFJS_LOAD_WARNINGS = [/^Warning: Cannot load "@napi-rs\/canvas" package/, /^Warning: Cannot polyfill `(DOMMatrix|Path2D)`/];
interface WarnTarget {
  warn: (...args: unknown[]) => void;
}
export async function loadQuietly<T>(load: () => Promise<T>, target: WarnTarget = console): Promise<T> {
  const warn = target.warn;
  target.warn = (...args: unknown[]) => {
    const first = args[0];
    if (typeof first === "string" && PDFJS_LOAD_WARNINGS.some((pattern) => pattern.test(first))) return;
    warn.apply(target, args);
  };
  try {
    return await load();
  } finally {
    target.warn = warn;
  }
}

async function readPdf(bytes: Uint8Array, cap: number): Promise<DocumentRead> {
  const lib = await loadPdfjs();
  const task = lib.getDocument({ data: bytes, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  try {
    const doc = await task.promise;
    let text = "";
    let anyText = false;
    let read = 0;
    for (let n = 1; n <= doc.numPages && text.length <= cap; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const pageText = content.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join("");
      if (pageText.trim() !== "") anyText = true;
      text += (n > 1 ? "\n\n" : "") + pageText;
      read = n;
      page.cleanup();
    }
    if (!anyText) return { kind: "none", why: "no-text" };
    const cut = capped(text.trim(), cap);
    return { kind: "text", format: "pdf", pages: doc.numPages, text: cut.text, truncated: cut.truncated || read < doc.numPages };
  } catch (error) {
    const name = (error as { name?: unknown } | null)?.name;
    return { kind: "none", why: name === "PasswordException" ? "password" : "damaged" };
  } finally {
    await task.destroy(); // pdfjs 6: the loading task closes the document
  }
}

async function readDocx(bytes: Buffer, cap: number): Promise<DocumentRead> {
  const mammoth = await import("mammoth");
  try {
    const result = await mammoth.extractRawText({ buffer: bytes });
    const text = result.value.trim();
    if (text === "") return { kind: "none", why: "no-text" };
    return { kind: "text", format: "docx", ...capped(text, cap) };
  } catch {
    return { kind: "none", why: "damaged" };
  }
}

export class FileDocumentReader implements DocumentReader {
  async read(path: string, cap: number): Promise<DocumentRead> {
    const format = formatOf(path);
    if (format === null) return { kind: "none", why: "unsupported" };
    let bytes: Buffer;
    try {
      const info = await stat(path);
      if (!info.isFile()) return { kind: "none", why: "unreadable" };
      if (info.size > FILE_CAP_BYTES) return { kind: "none", why: "too-big" };
      bytes = await readFile(path);
    } catch {
      return { kind: "none", why: "unreadable" };
    }
    if (format === "pdf") return readPdf(new Uint8Array(bytes), cap);
    if (format === "docx") return readDocx(bytes, cap);
    const text = decodeText(bytes);
    if (text === null) return { kind: "none", why: "binary" };
    if (text.trim() === "") return { kind: "none", why: "no-text" };
    return { kind: "text", format: "text", ...capped(text, cap) };
  }
}
