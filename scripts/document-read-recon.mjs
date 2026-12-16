// M43c recon, part 2: what can be read out of the files a person might select (docs/M43-plan.md, M43c).
//
// READ-ONLY. It reads the files named on the command line and nothing else. It writes nothing, sends nothing
// and starts nothing. The two libraries are NOT in this repo yet (adding them is part of the build, on approval):
// install them anywhere outside the repo and point --libs at that folder, for example
//   npm install --prefix <folder> pdfjs-dist@6.5.438 mammoth@1.13.1 --omit=optional
//
// PRIVATE BY DEFAULT: it prints no file name and no text. For each file it prints the extension, the size, how
// long the read took and how many characters came out; for a PDF the page count, characters per page and how
// many pages have no text (a scanned page has none); for text files the encoding found. --preview prints the
// first 80 characters of each, for a file you are happy to show.
//
// pdfjs prints three warnings at start (no "@napi-rs/canvas", no DOMMatrix, no Path2D): those are for drawing
// pages, which this never does. Text extraction needs none of them; the app would install without the optional
// canvas package too.
//
// Usage:  node scripts/document-read-recon.mjs --libs <folder> [--preview] <file> [<file> ...]

import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const preview = args.includes("--preview");
const libsAt = args.indexOf("--libs");
const libs = libsAt >= 0 ? args[libsAt + 1] : undefined;
const files = args.filter((arg, i) => !arg.startsWith("--") && (libsAt < 0 || i !== libsAt + 1));
if (libs === undefined || files.length === 0) {
  console.error("Usage: node scripts/document-read-recon.mjs --libs <folder> [--preview] <file> [<file> ...]");
  process.exit(2);
}

const need = createRequire(join(libs, "package.json"));
const pdfjsPath = need.resolve("pdfjs-dist/legacy/build/pdf.mjs");
const pdfjs = await import(pathToFileURL(pdfjsPath).href);
pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(need.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs")).href;
const mammoth = need("mammoth");
console.log(`pdfjs-dist ${pdfjs.version}, mammoth ${need("mammoth/package.json").version}, node ${process.versions.node}`);

const ms = (start) => Math.round(performance.now() - start);
const show = (text) => (preview ? `\n      preview: ${JSON.stringify(text.slice(0, 80))}` : "");
const median = (xs) => (xs.length === 0 ? 0 : [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]);

function readText(bytes) {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { encoding: "UTF-8 with BOM", text: new TextDecoder("utf-8").decode(bytes.subarray(3)) };
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { encoding: "UTF-16 LE with BOM", text: new TextDecoder("utf-16le").decode(bytes.subarray(2)) };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { encoding: "UTF-16 BE with BOM", text: new TextDecoder("utf-16be").decode(bytes.subarray(2)) };
  const nuls = bytes.reduce((n, b) => (b === 0 ? n + 1 : n), 0);
  try {
    return { encoding: `UTF-8 (no BOM)${nuls > 0 ? `, ${nuls} NUL bytes: binary or UTF-16 without a BOM` : ""}`, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return { encoding: `NOT UTF-8 (probably the ANSI code page)${nuls > 0 ? `, ${nuls} NUL bytes` : ""}`, text: new TextDecoder("windows-1252").decode(bytes) };
  }
}

async function readPdf(bytes) {
  const started = performance.now();
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  const doc = await task.promise;
  const opened = ms(started);
  const perPage = [];
  let text = "";
  let firstPageMs = -1;
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    const pageText = content.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join("");
    perPage.push(pageText.replace(/\s/g, "").length);
    text += pageText + "\n\n";
    if (n === 1) firstPageMs = ms(started);
    page.cleanup();
  }
  await task.destroy(); // pdfjs 6: the loading task closes the document
  return { opened, firstPageMs, totalMs: ms(started), pages: perPage.length, perPage, text };
}

for (const [index, file] of files.entries()) {
  const label = `file ${index + 1} of ${files.length}`;
  const ext = extname(file).toLowerCase() || "(none)";
  let size = -1;
  try { size = statSync(file).size; } catch (error) { console.log(`\n${label}, ${ext}: cannot stat (${error.code ?? error.name})`); continue; }
  const started = performance.now();
  const bytes = readFileSync(file);
  const readMs = ms(started);
  console.log(`\n${label}, ${ext}, ${size} bytes (read from disk in ${readMs} ms)`);
  try {
    if (ext === ".pdf") {
      const r = await readPdf(bytes);
      const empty = r.perPage.filter((n) => n === 0).length;
      const chars = r.text.trim().length;
      console.log(`  pdf: ${r.pages} pages, opened in ${r.opened} ms, first page text by ${r.firstPageMs} ms, all ${r.totalMs} ms`);
      console.log(`  ${chars} characters; non-space characters per page: median ${median(r.perPage)}, min ${Math.min(...r.perPage)}, max ${Math.max(...r.perPage)}; pages with NO text: ${empty} of ${r.pages}${empty === r.pages ? "  <- no text layer (scanned?)" : ""}${show(r.text.trim())}`);
    } else if (ext === ".docx") {
      const t = performance.now();
      const r = await mammoth.extractRawText({ buffer: bytes });
      const text = r.value.trim();
      console.log(`  docx: ${text.length} characters in ${ms(t)} ms; ${r.messages.length} warning(s)${r.messages.length > 0 ? `: ${[...new Set(r.messages.map((m) => m.type))].join(", ")}` : ""}${show(text)}`);
    } else if (ext === ".doc") {
      console.log("  .doc (the old Word format): mammoth reads .docx only; the app would say it can't read .doc files");
    } else {
      const t = performance.now();
      const r = readText(bytes);
      console.log(`  text: ${r.encoding}; ${r.text.length} characters in ${ms(t)} ms${show(r.text)}`);
    }
  } catch (error) {
    // The failure's TYPE matters: the fake must fail the same way (CLAUDE.md). A password-protected PDF is a
    // PasswordException, a damaged one an InvalidPDFException; a .docx that is not a zip throws from jszip.
    console.log(`  FAILED after ${ms(started)} ms: ${error?.name ?? typeof error}: ${String(error?.message ?? error).slice(0, 120)}`);
  }
}
