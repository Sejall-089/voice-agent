// M43b. The app's REAL window-reader host (src/main/uia/WindowsElements.ts, PAGETEXT) against one
// window, by handle: the recon (scripts/page-text-recon.ps1) found the method, and this checks the
// app's own copy of it (CLAUDE.md, finding 3.2: a fallback built differently from the one measured is
// a new guess).
//
// READ-ONLY. It reads one window's UI Automation tree. No keys, no clicks, no focus change. It prints
// no page text and no full address: the read's kind, its length, whether it was cut, the wait, and
// the address's host.
//
//   npx vite-node scripts/page-host-recon.ts --hwnd <handle> [--cap 60000] [--wait <s>] [--file]
//
// --file (M43c): instead of the page, the window's kind (FRONTKIND) and the file selected in it
// (EXPLORERSEL), through the same host. Prints the kind, the extension, the size and which way the window
// was read (tab-top, single-tab, desktop); never the name or the folder. It never opens the file.
//
// --wait <s>: wait, then read the window in front instead (bring the browser forward by hand).
import { WindowsElements } from "../src/main/uia/WindowsElements.ts";
import { extensionOf } from "../src/core/fileName.ts";

const argv = process.argv.slice(2);
const flag = (name: string, fallback: string): string => {
  const i = argv.indexOf(name);
  return i === -1 || argv[i + 1] === undefined ? fallback : argv[i + 1]!;
};
const CAP = Number(flag("--cap", "60000"));
const FILE = argv.includes("--file");
const WAIT = Number(flag("--wait", "0"));
let hwnd = Number(flag("--hwnd", "0"));

const hostOf = (address: string): string => {
  if (address.trim() === "") return "(empty)";
  if (/^[a-z]:[\\/]/i.test(address)) return "(a local path)";
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(address) ? address : `https://${address}`).host;
  } catch {
    return `(not an address, ${address.length} chars)`;
  }
};

const reader = new WindowsElements({ target: () => (hwnd === 0 ? null : hwnd), ownWindows: () => [] });
try {
  if (WAIT > 0) {
    console.log(`Waiting ${WAIT} s: bring the browser window to the front now.`);
    await new Promise((r) => setTimeout(r, WAIT * 1000));
    const front = await reader.snapshotForeground();
    if (front === null) throw new Error("no window in front");
    hwnd = front;
  }
  if (!Number.isSafeInteger(hwnd) || hwnd === 0) throw new Error("give --hwnd <handle> or --wait <s>");
  if (FILE) {
    const t0 = performance.now();
    const kind = await reader.frontKind();
    const t1 = performance.now();
    const selection = await reader.selectedFile();
    const t2 = performance.now();
    const found =
      selection.kind === "file"
        ? `file, ${extensionOf(selection.path) || "no extension"}, ${selection.bytes} bytes, read by ${selection.how}`
        : `none (${selection.why})`;
    console.log(`hwnd ${hwnd}: kind ${kind} (${Math.round(t1 - t0)} ms); selection: ${found} (${Math.round(t2 - t1)} ms)`);
    process.exit(0);
  }
  const started = performance.now();
  const page = await reader.readPage(CAP);
  const ms = Math.round(performance.now() - started);
  if (page.kind === "page") {
    console.log(
      `hwnd ${hwnd}: page, ${page.text.length} characters${page.truncated ? " (cut at the cap)" : ""}, ` +
        `host waited ${page.waitedMs} ms, ${ms} ms in all, address ${hostOf(page.address)}`,
    );
  } else {
    console.log(`hwnd ${hwnd}: none (${page.why}), host waited ${page.waitedMs} ms, ${ms} ms in all`);
  }
} catch (error) {
  console.log(`hwnd ${hwnd}: refused: ${error instanceof Error ? `${error.constructor.name}: ${error.message}` : String(error)}`);
} finally {
  reader.dispose();
}
