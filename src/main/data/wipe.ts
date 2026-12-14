import { win32 } from "node:path";
const { join } = win32;

// "Delete all my data" (M35, B5). Done in TWO halves, because the data is in use while the app runs
// — the database is open, and the agent's Chrome may hold its profile:
//
//   1. On the confirm (src/main/settings/settingsHandlers.ts): the agent's Chrome is stopped (only
//      if confirmed as the agent's own), web storage is cleared, `markWipe` writes the marker, and
//      the app restarts.
//   2. On the next start, FIRST — before the file log or the database opens anything —
//      `runPendingWipe` deletes the targets below, removes the marker, and reports what it could
//      not delete. Settings opens (no key: a first run) and says so in a fixed sentence.
//
// A crash between the two still deletes on the next start: the marker is the user's decision.
// No electron import: tests/wipe.test.ts runs it against a temporary folder.

export const WIPE_MARKER = "wipe-pending";

// Everything the app itself keeps in its data folder. NOT Electron's housekeeping files (`Local
// State`, `Preferences`, caches): those hold no personal data, and web storage is cleared through
// Electron instead.
export const WIPE_TARGETS: readonly { name: string; what: string }[] = [
  // Memory, the action log, jobs, settings — the saved keys (encrypted) live in its settings table.
  { name: "memory.db", what: "the memory database (with your saved keys)" },
  { name: "memory.db-wal", what: "the memory database (with your saved keys)" },
  { name: "memory.db-shm", what: "the memory database (with your saved keys)" },
  { name: "logs", what: "the logs" },
  // M42b. Crash reports not sent yet, and the switch (src/main/recovery/CrashStore.ts).
  { name: "crash-state.json", what: "unsent crash reports" },
  { name: "chrome-profile", what: "the agent's Chrome profile" },
];

export interface WipeFs {
  existsSync(path: string): boolean;
  writeFileSync(path: string, data: string): void;
  rmSync(path: string, options: { recursive: true; force: true }): void;
}

export interface WipeResult {
  deleted: string[];
  failed: { name: string; code: string }[];
  // M35 (B7): what was deliberately left - the downloaded voice files, which hold nothing personal.
  kept: string[];
}

// Not a target, on purpose (Sejal, 2026-11-20): 240 MB of voice files, nothing personal in them.
export const KEPT = "speech";

export function markWipe(userData: string, fs: WipeFs): void {
  fs.writeFileSync(join(userData, WIPE_MARKER), new Date().toISOString());
}

export function wipePending(userData: string, fs: WipeFs): boolean {
  return fs.existsSync(join(userData, WIPE_MARKER));
}

// Windows keeps a file locked for a moment after the process holding it exits (a Chrome just
// stopped, this app's previous copy). These are the codes for "in use", retried a few times.
const IN_USE = new Set(["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"]);

// Synchronous on purpose: it runs at the very top of the app's start, before anything else touches
// the folder. `pause` waits between tries (Atomics.wait in the app; nothing in tests).
export function runPendingWipe(
  userData: string,
  fs: WipeFs,
  options: { pause?: (ms: number) => void; tries?: number; waitMs?: number } = {},
): WipeResult | null {
  if (!wipePending(userData, fs)) return null;
  const tries = options.tries ?? 10;
  const result: WipeResult = { deleted: [], failed: [], kept: fs.existsSync(join(userData, KEPT)) ? [KEPT] : [] };
  for (const target of WIPE_TARGETS) {
    const path = join(userData, target.name);
    if (!fs.existsSync(path)) continue;
    let code: string | null = null;
    for (let attempt = 1; attempt <= tries; attempt++) {
      try {
        fs.rmSync(path, { recursive: true, force: true });
        code = null;
        break;
      } catch (error) {
        code = errorCode(error);
        if (!IN_USE.has(code) || attempt === tries) break;
        options.pause?.(options.waitMs ?? 200);
      }
    }
    if (code === null) result.deleted.push(target.name);
    else result.failed.push({ name: target.name, code });
  }
  // Removed whatever happened: a target that could not be deleted is SAID (below), and the user can
  // press Delete again. Leaving the marker would retry on every start, silently.
  try {
    fs.rmSync(join(userData, WIPE_MARKER), { recursive: true, force: true });
  } catch {
    // Next start tries again — the same decision, nothing new deleted.
  }
  return result;
}

function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "UNKNOWN";
}

// What Settings says after a wipe. Fixed text; the only variable part is which of OUR targets.
export function wipeSentence(result: WipeResult): string {
  const kept = result.kept.includes(KEPT) ? ` ${VOICE_KEPT}` : "";
  return `${wipedSentence(result)}${kept}`;
}

export const VOICE_KEPT = "The downloaded voice files were kept, in the speech folder inside your data folder.";

function wipedSentence(result: WipeResult): string {
  if (result.failed.length === 0) return "Your data was deleted.";
  const names = new Set(result.failed.map((failure) => failure.name));
  if (names.size === 1 && names.has("chrome-profile")) {
    return "Your data was deleted, except the agent's Chrome profile: that Chrome was still open. Close it and press Delete all my data again.";
  }
  const what = [...new Set(WIPE_TARGETS.filter((target) => names.has(target.name)).map((target) => target.what))];
  return `Not everything was deleted: ${what.join(", ")} could not be removed, because another program had it open. Close other programs using it (the agent's Chrome, another copy of this app) and press Delete all my data again.`;
}
