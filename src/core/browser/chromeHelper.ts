// win32 explicitly: a Windows-only app, so paths do not depend on the OS the tests run on.
import { win32 } from "node:path";
import type { ChromeLocation } from "./chromeEndpoint.ts";
import type { SettingsStore } from "../settings.ts";
const { join } = win32;

// "Launch Chrome for the agent" (M35, B3) — every decision, with the IO injected so all of it is
// tested (tests/chromeHelper.test.ts). src/main/chrome/ChromeLauncher.ts only supplies the IO.
//
// The launch shape (Phase A, A6, revised 2026-11-20): a dedicated profile under the app's own data
// folder; a debugging port the APP picks at random each launch and passes as a number; NEVER
// `--remote-allow-origins` (without it, no web page can open the debugging socket); and before a
// port is used, a check that it listens on loopback only AND that the process holding it is the
// Chrome started with the agent's profile. SECURITY.md describes what remains.
//
// Why not `--remote-debugging-port=0` (the original A6 shape, where Chrome picks the port): MEASURED
// on Chrome 157 (H3, 2026-11-20), port 0 makes Chrome report `navigator.webdriver === true` to every
// page, with nothing attached to the port at all (4 of 4 runs), and Google then refuses sign-in
// ("This browser or app may not be secure"). A fixed port number, or no port, reports false (6 of 6),
// and a hand-run sign-in with a fixed port worked. scripts/chrome-helper-recon.ts fails if the
// agent's Chrome ever reports `navigator.webdriver === true` again.

export function chromeProfileDir(userData: string): string {
  return join(userData, "chrome-profile");
}

// Where chrome.exe usually is, most likely first: per-machine, per-user, 32-bit Program Files.
export function chromeCandidates(env: Readonly<Record<string, string | undefined>>): string[] {
  const suffix = join("Google", "Chrome", "Application", "chrome.exe");
  return [env["ProgramFiles"], env["LOCALAPPDATA"], env["ProgramFiles(x86)"]]
    .filter((root): root is string => root !== undefined && root.trim() !== "")
    .map((root) => join(root, suffix));
}

export function findChrome(candidates: readonly string[], exists: (path: string) => boolean): string | null {
  return candidates.find((path) => exists(path)) ?? null;
}

// A port the app may hand to Chrome: a real number, never 0 (see the header), never privileged.
export function validPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1024 && port <= 65535;
}

// Exactly these, and nothing a caller can add to.
export function chromeArgs(profileDir: string, port: number): string[] {
  if (!validPort(port)) throw new RangeError(`Not a debugging port the app would use: ${port}`);
  return [
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${port}`,
    "--no-first-run",
    "--no-default-browser-check",
    "https://mail.google.com/",
    "https://www.notion.so/",
  ];
}

// The port the app chose at the last launch. Chrome writes no DevToolsActivePort file for a port it
// was given (measured), so the app keeps its own record. Only a hint: nothing is trusted until the
// process listening there is confirmed to be the agent's Chrome.
export const CHROME_PORT = "chrome.port";

export function savedPort(store: SettingsStore): number | null {
  const text = store.get(CHROME_PORT) ?? "";
  if (!/^\d{1,5}$/.test(text)) return null;
  const port = Number(text);
  return validPort(port) ? port : null;
}

export interface Listener {
  host: string;
  pid: number;
}

// The LISTENING rows for `port` in `netstat -ano -p TCP` (+ `-p TCPv6`). Only the LOCAL address
// column counts: every listening row's FOREIGN column reads 0.0.0.0:0 (or [::]:0), so a check that
// looked for "0.0.0.0" anywhere would call a loopback-only port exposed (measured).
export function listenersOn(netstatText: string, port: number): Listener[] {
  const found: Listener[] = [];
  for (const line of netstatText.split(/\r?\n/)) {
    const match = /^\s*TCP\s+(\S+)\s+\S+\s+LISTENING\s+(\d+)\s*$/.exec(line);
    if (match === null) continue;
    const local = match[1]!;
    const at = local.lastIndexOf(":");
    if (local.slice(at + 1) !== String(port)) continue;
    found.push({ host: local.slice(0, at), pid: Number(match[2]) });
  }
  return found;
}

const isLoopback = (host: string): boolean => host === "127.0.0.1" || host === "[::1]";

export type Exposure = "ok" | "exposed" | "not-listening";

// Is `port` listening on loopback ONLY?
export function loopbackOnly(netstatText: string, port: number): Exposure {
  const rows = listenersOn(netstatText, port);
  if (rows.length === 0) return "not-listening";
  return rows.every((row) => isLoopback(row.host)) ? "ok" : "exposed";
}

// Is this process command line the agent's Chrome's BROWSER process? Measured (Chrome 157): the
// process that owns the debugging socket is the browser process — chrome.exe, no `--type=`, with
// the `--user-data-dir` it was started with. Its child processes carry the same `--user-data-dir`
// plus a `--type=`, and never listen. Quoting differs by who started it: Node quotes the whole
// argument (`"--user-data-dir=C:\a b\p"`), a shell may quote the value (`--user-data-dir="C:\a b\p"`),
// and with no space in the path there are no quotes at all; all three are accepted. Windows paths
// compare case-insensitively. The WHOLE folder value is compared, after splitting the line into
// arguments the way Windows does (quotes group, and are dropped) — a folder that merely STARTS with
// the profile path does not match, even when the path contains a space.
export function isAgentChrome(commandLine: string, profileDir: string): boolean {
  const args = splitCommandLine(commandLine);
  const exe = args[0] ?? "";
  if (!/(^|\\)chrome\.exe$/i.test(exe)) return false;
  const rest = args.slice(1).map((arg) => arg.toLowerCase());
  if (rest.some((arg) => arg.startsWith("--type="))) return false;
  return rest.includes(`--user-data-dir=${profileDir.toLowerCase()}`);
}

// Whitespace separates arguments except inside double quotes; the quotes themselves are dropped.
// (Enough for what Chrome's command lines contain; no backslash-quote escapes appear in them.)
function splitCommandLine(line: string): string[] {
  const args: string[] = [];
  let current = "";
  let quoted = false;
  let started = false;
  for (const ch of line) {
    if (ch === '"') {
      quoted = !quoted;
      started = true;
    } else if (/\s/.test(ch) && !quoted) {
      if (started) args.push(current);
      current = "";
      started = false;
    } else {
      current += ch;
      started = true;
    }
  }
  if (started) args.push(current);
  return args;
}

// The browser's own id, from `/json/version`'s `webSocketDebuggerUrl`
// (`ws://127.0.0.1:<port>/devtools/browser/<uuid>`). New every time Chrome starts.
export function browserIdOf(json: unknown): string | null {
  if (typeof json !== "object" || json === null) return null;
  const url = (json as Record<string, unknown>)["webSocketDebuggerUrl"];
  if (typeof url !== "string") return null;
  const match = /\/devtools\/browser\/([\w-]+)$/.exec(url);
  return match === null ? null : match[1]!;
}

// Google's "Couldn't sign you in — This browser or app may not be secure" page. Matched on origin and
// path ONLY: its query string carries the account's email address and session values, so it is never
// read, stored, logged or compared — and this function returns a yes/no, never the address.
export const SIGNIN_REJECTED_ORIGIN = "https://accounts.google.com";
export const SIGNIN_REJECTED_PATH = "/v3/signin/rejected";

export function signInRejected(pageUrls: readonly string[]): boolean {
  return pageUrls.some((raw) => {
    try {
      const url = new URL(raw);
      return url.origin === SIGNIN_REJECTED_ORIGIN && url.pathname === SIGNIN_REJECTED_PATH;
    } catch {
      return false;
    }
  });
}

export type ChromeCheck =
  | { kind: "ok"; port: number; signInBlocked: boolean }
  | { kind: "not-found" } // no chrome.exe where Chrome installs itself
  | { kind: "not-started" } // launched, but our Chrome was not listening in time
  | { kind: "not-running" } // a check (no launch) found nothing to talk to
  | { kind: "exposed"; port: number }; // listening beyond loopback: refused, and said

export interface ChromeIo {
  findChrome(): string | null;
  // A port nothing is listening on right now (the OS picks one; the app passes it to Chrome).
  freePort(): Promise<number>;
  // Starts Chrome; the started process's id, if there is one.
  spawn(exe: string, args: string[]): number | null;
  // Stops that process tree. Only ever a process this launcher itself started.
  kill(pid: number): Promise<void>;
  netstat(): Promise<string>;
  // That process's command line, or null if it is gone or cannot be read.
  commandLine(pid: number): Promise<string | null>;
  // `browserIdOf(/json/version)` on that port, or null if nothing answers like Chrome.
  browserId(port: number): Promise<string | null>;
  // The addresses of the open tabs (`/json/list`) — HTTP only, no page is attached to. Never logged.
  pageUrls(port: number): Promise<string[]>;
  sleep(ms: number): Promise<void>;
  now(): number;
}

// The browser (process id + browser id) last confirmed to be the agent's Chrome, so each use of Gmail
// or Notion does not re-read a command line. A restarted Chrome has a new browser id, so it is
// confirmed again; another program on the port has a different pid and no matching id.
export interface ChromeMemo {
  confirmed: { pid: number; id: string } | null;
}

export type PortState = "ours" | "exposed" | "taken" | "starting" | "none";

// Who is on `port` right now.
//   none     — nobody listens;
//   taken    — someone else does (another program, or a Chrome with a different profile);
//   starting — the agent's Chrome holds it but does not answer yet;
//   exposed  — the agent's Chrome, but listening beyond loopback;
//   ours     — the agent's Chrome, loopback only, answering.
export async function inspectPort(io: ChromeIo, profileDir: string, port: number, memo: ChromeMemo): Promise<PortState> {
  const rows = listenersOn(await io.netstat(), port);
  if (rows.length === 0) return "none";
  const pids = [...new Set(rows.map((row) => row.pid))];
  if (pids.length !== 1) return "taken";
  const pid = pids[0]!;
  const id = await io.browserId(port);
  const remembered = memo.confirmed !== null && memo.confirmed.pid === pid && id !== null && memo.confirmed.id === id;
  if (!remembered) {
    const commandLine = await io.commandLine(pid);
    if (commandLine === null || !isAgentChrome(commandLine, profileDir)) return "taken";
    if (id === null) return "starting";
    memo.confirmed = { pid, id };
  }
  return rows.every((row) => isLoopback(row.host)) ? "ours" : "exposed";
}

export interface ChromeContext {
  io: ChromeIo;
  store: SettingsStore;
  profileDir: string;
  memo: ChromeMemo;
}

// Where the agent's Chrome is right now — for each use of Gmail or Notion (chromeEndpoint.ts).
export async function locateAgentChrome(context: ChromeContext): Promise<ChromeLocation> {
  const port = savedPort(context.store);
  if (port === null) return { kind: "not-running" };
  const state = await inspectPort(context.io, context.profileDir, port, context.memo);
  if (state === "ours") return { kind: "ok", port };
  return state === "exposed" ? { kind: "exposed" } : { kind: "not-running" };
}

// Stop the agent's Chrome (M35, B5: before "Delete all my data" removes its profile). ONLY a
// browser `inspectPort` has just confirmed — the process on the saved port whose command line is the
// agent's profile — and only by the pid it confirmed. Anything else on the port, or nothing, is left
// alone; a Chrome of that profile opened by hand without a port cannot be confirmed, so it is not
// stopped, and the wipe then says its profile could not be deleted.
export async function stopAgentChrome(context: ChromeContext): Promise<"stopped" | "not-running" | "not-ours"> {
  const port = savedPort(context.store);
  if (port === null) return "not-running";
  const state = await inspectPort(context.io, context.profileDir, port, context.memo);
  if ((state === "ours" || state === "exposed") && context.memo.confirmed !== null) {
    await context.io.kill(context.memo.confirmed.pid);
    context.memo.confirmed = null;
    return "stopped";
  }
  return state === "none" ? "not-running" : "not-ours";
}

async function connected(io: ChromeIo, port: number): Promise<ChromeCheck> {
  return { kind: "ok", port, signInBlocked: signInRejected(await io.pageUrls(port)) };
}

// Launch (when asked) and check. A launch waits up to `waitMs` for the agent's Chrome to hold the
// port; if another program got the port first, that Chrome is stopped and a new port tried, up to
// `attempts` times.
export async function runChromeCheck(
  context: ChromeContext,
  options: { launch: boolean; waitMs?: number; attempts?: number },
): Promise<ChromeCheck> {
  const { io, store, profileDir, memo } = context;
  if (!options.launch) {
    const where = await locateAgentChrome(context);
    if (where.kind === "ok") return connected(io, where.port);
    const port = savedPort(store);
    return where.kind === "exposed" && port !== null ? { kind: "exposed", port } : { kind: "not-running" };
  }
  const exe = io.findChrome();
  if (exe === null) return { kind: "not-found" };

  // Already open: Chrome hands a second start of the same profile to the open window (which opens
  // the two tabs again), and the port stays what it was.
  const previous = savedPort(store);
  if (previous !== null) {
    const state = await inspectPort(io, profileDir, previous, memo);
    if (state === "exposed") return { kind: "exposed", port: previous };
    if (state === "ours") {
      io.spawn(exe, chromeArgs(profileDir, previous));
      return connected(io, previous);
    }
  }

  const attempts = options.attempts ?? 3;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const port = await io.freePort();
    store.set(CHROME_PORT, String(port));
    const pid = io.spawn(exe, chromeArgs(profileDir, port));
    const deadline = io.now() + (options.waitMs ?? 15_000);
    let taken = false;
    while (io.now() < deadline) {
      const state = await inspectPort(io, profileDir, port, memo);
      if (state === "ours") return connected(io, port);
      if (state === "exposed") return { kind: "exposed", port };
      if (state === "taken") {
        taken = true;
        break;
      }
      await io.sleep(300);
    }
    if (!taken) return { kind: "not-started" };
    // Someone else listened on the port first, so the Chrome just started has no debugging port.
    if (pid !== null) await io.kill(pid);
  }
  return { kind: "not-started" };
}

export function chromeCheckSentence(check: ChromeCheck): string {
  switch (check.kind) {
    case "ok":
      return check.signInBlocked
        ? "Connected to the agent's Chrome, but Google refused to sign you in there (\"This browser or app may not be secure\"). Close that Chrome window, press Launch Chrome for the agent, and sign in again."
        : "Connected to the agent's Chrome. Sign in to Gmail and Notion in that window.";
    case "not-found":
      return "I couldn't find Google Chrome on this PC. Install Chrome, then try again.";
    case "not-started":
      return "Chrome didn't start in time. Close any Chrome window opened for the agent and try again.";
    case "not-running":
      return "The agent's Chrome isn't open. Press Launch Chrome for the agent.";
    case "exposed":
      return "I won't use that Chrome: its debugging port is reachable from outside this PC. Close it and launch it again from here.";
  }
}

// Which Chrome Gmail and Notion use this run, decided once at startup (the menu is built once):
//   1. CHROME_DEBUG_URL (from source, .env) — exactly as before M35;
//   2. else the agent's own Chrome, ONCE a check has passed (`chrome.verified`);
//   3. else none: Gmail and Notion stay "not set up".
// With the agent's Chrome chosen, whether it is OPEN is asked on every use (chromeEndpoint.ts).
export type ChromeSource = { kind: "env"; url: string } | { kind: "agent" } | null;

export function chromeSource(config: Readonly<Record<string, string | undefined>>, verified: boolean): ChromeSource {
  const url = config["CHROME_DEBUG_URL"]?.trim() ?? "";
  if (url !== "") return { kind: "env", url };
  return verified ? { kind: "agent" } : null;
}

// Set ONLY after a check that passed (the agent's Chrome held the port, loopback only). Until then
// Gmail and Notion stay "not set up" (core/setup.ts).
export const CHROME_VERIFIED = "chrome.verified";

export function chromeVerified(store: SettingsStore): boolean {
  return store.get(CHROME_VERIFIED) === "1";
}
