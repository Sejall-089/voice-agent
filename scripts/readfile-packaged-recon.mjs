// M43c packaged check: can the BUILT app read a PDF and a .docx from inside its app.asar, with pdfjs-dist's
// optional canvas backend (@napi-rs/canvas) left out of the package as electron-builder.yml leaves it?
//
// Read-only. It reads two small documents this script is handed (made by tests/fixtures/makeDocuments.ts,
// never her files) and prints counts only: never the text.
//
// Why a copy: run from dist\win-unpacked, module lookup walks up into this repository's own node_modules,
// where @napi-rs/canvas IS installed, so a pass there would prove nothing about an installed copy. The asar is
// copied to a folder of its own first, and the run is declared INVALID if the canvas can still be resolved from
// pdfjs's folder (an ancestor's node_modules could hold it).
//
// Run it with Electron as node (asar reading is Electron's, so plain node cannot run it):
//   npm run build; npx electron-builder --win --dir --publish never
//   npx vite-node scripts/make-document-fixtures.ts <dir>            (writes text.pdf and text.docx)
//   copy dist\win-unpacked\resources\app.asar (and app.asar.unpacked) into <copy>\resources\
//   $env:ELECTRON_RUN_AS_NODE=1; node_modules\electron\dist\electron.exe scripts\readfile-packaged-recon.mjs <copy>\resources\app.asar <dir>
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [asar, fixtures] = process.argv.slice(2);
if (asar === undefined || fixtures === undefined) {
  console.log("usage: readfile-packaged-recon.mjs <path to app.asar> <folder with text.pdf and text.docx>");
  process.exit(2);
}
if (process.versions.electron === undefined) {
  console.log("Run this with Electron as node (ELECTRON_RUN_AS_NODE=1), not plain node: only Electron reads an asar.");
  process.exit(2);
}

const results = [];
const pass = (name, detail) => results.push({ name, ok: true, detail });
const fail = (name, detail) => results.push({ name, ok: false, detail });

// The app's main is out/main/index.js inside the asar: resolve from there, as its import() does.
const fromMain = createRequire(join(asar, "out", "main", "index.js"));
let invalid = null;

let pdfPath;
try {
  pdfPath = fromMain.resolve("pdfjs-dist/legacy/build/pdf.mjs");
  if (pdfPath.includes("app.asar")) pass("pdfjs resolves inside the asar", "");
  else fail("pdfjs resolves inside the asar", "resolved outside it");
} catch (error) {
  fail("pdfjs resolves inside the asar", String(error?.code ?? error));
}

if (pdfPath !== undefined) {
  try {
    const where = createRequire(pdfPath).resolve("@napi-rs/canvas");
    invalid = `@napi-rs/canvas is reachable (${where.includes("app.asar") ? "inside the asar: electron-builder.yml did not leave it out" : "from a node_modules folder above the copy"})`;
  } catch {
    pass("@napi-rs/canvas cannot be found from pdfjs", "");
  }
}

// Each worker file pdfjs needs is there, and the files left out are not.
for (const [file, wanted] of [
  ["pdf.worker.mjs", true],
  ["pdf.min.mjs", false],
  ["pdf.sandbox.mjs", false],
]) {
  let there = false;
  try {
    readFileSync(join(asar, "node_modules", "pdfjs-dist", "legacy", "build", file));
    there = true;
  } catch {
    there = false;
  }
  if (there === wanted) pass(`${file} ${wanted ? "packaged" : "left out"}`, "");
  else fail(`${file} ${wanted ? "packaged" : "left out"}`, there ? "present" : "missing");
}

// Silence pdfjs's own load-time warnings (console.warn; they name the missing canvas) but count them.
let warnings = 0;
const log = console.log;
const warn = console.warn;
console.warn = (...args) => {
  if (typeof args[0] === "string" && args[0].startsWith("Warning:")) warnings += 1;
  else warn(...args);
};

if (pdfPath !== undefined) {
  try {
    const started = Date.now();
    const pdfjs = await import(pathToFileURL(pdfPath).href);
    const data = new Uint8Array(readFileSync(join(fixtures, "text.pdf")));
    const task = pdfjs.getDocument({ data, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
    try {
      const doc = await task.promise;
      let chars = 0;
      for (let n = 1; n <= doc.numPages; n += 1) {
        const page = await doc.getPage(n);
        const content = await page.getTextContent();
        for (const item of content.items) if ("str" in item) chars += item.str.length;
      }
      if (chars > 0) pass("a PDF's text read from the asar", `${doc.numPages} pages, ${chars} characters, ${Date.now() - started} ms`);
      else fail("a PDF's text read from the asar", "0 characters");
    } finally {
      await task.destroy();
    }
  } catch (error) {
    fail("a PDF's text read from the asar", `${error?.name ?? "Error"}: ${error?.code ?? ""}`);
  }
}

try {
  const started = Date.now();
  const mammoth = await import(pathToFileURL(fromMain.resolve("mammoth")).href);
  const extract = mammoth.extractRawText ?? mammoth.default?.extractRawText;
  const out = await extract({ buffer: readFileSync(join(fixtures, "text.docx")) });
  if (out.value.trim().length > 0) pass("a .docx's text read from the asar", `${out.value.length} characters, ${Date.now() - started} ms`);
  else fail("a .docx's text read from the asar", "0 characters");
} catch (error) {
  fail("a .docx's text read from the asar", `${error?.name ?? "Error"}: ${error?.code ?? ""}`);
}

console.warn = warn;
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? `: ${r.detail}` : ""}`);
console.log(`pdfjs load-time warnings: ${warnings}`);
if (invalid !== null) {
  console.log(`INVALID RUN: ${invalid}. Copy the asar somewhere with no node_modules above it and run again.`);
  process.exit(3);
}
const failed = results.filter((r) => !r.ok).length;
console.log(failed === 0 ? "ALL PASSED" : `${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
