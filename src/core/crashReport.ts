// M42b. WHAT A CRASH REPORT HOLDS, and nothing else can. On by default (Sejal, 2026-12-14), so the
// person never chose what is in it: every field is a version number, a word from a closed list, or a
// place in this app's own code.
//
//   app, electron, windows   version numbers
//   kind, part               what stopped (closed lists below)
//   error                    the error's class ("TypeError"), only if it is named like one
//   code                     its code, only from a closed list ("ENOENT", "429", "crashed")
//   where                    functions and line numbers in THIS app's built code, file name only
//   recovered                whether the app came back by itself
//   at, id                   when, and a random number for this one report (Sentry needs both)
//
// NEVER the error's message (the OpenAI SDK's 401 quotes part of the key; a parse error quotes the
// text it choked on), nor a path, what was said, an answer, the clipboard, the screen, a title, or
// anything that says who or which PC. `describeFailure` (main/runInstruction.ts) is not reused, as the
// plan first said: it lets any short word through, which is right for a log on your own PC and not for
// something that leaves it. Here a value that is not on a list is dropped, or becomes "other".
//
// Sent by src/main/recovery/CrashReporter.ts. Not Sentry's own kit: that collects more by default.

export const CRASH_KINDS = {
  "app-error": "The app hit an error",
  "unhandled-rejection": "Something failed in the background",
  "page-gone": "A window stopped",
  "page-frozen": "A window froze",
  "helper-stopped": "A helper process stopped",
  "process-gone": "A Chromium process stopped",
} as const;
export type CrashKind = keyof typeof CRASH_KINDS;

export const CRASH_PARTS = ["notch", "jobs-notch", "settings", "keys", "pointer", "gpu", "utility", "other"] as const;
export type CrashPart = (typeof CRASH_PARTS)[number];

export interface CrashReport {
  id: string;
  at: string;
  app: string;
  electron: string;
  windows: string;
  kind: CrashKind;
  part: CrashPart | null;
  error: string | null;
  code: string | null;
  where: string[];
  recovered: boolean;
}

export interface CrashFacts {
  kind: CrashKind;
  part?: CrashPart;
  // Read for its class, its code and where it was thrown. Its message is never looked at, except to
  // skip past it in the stack.
  error?: unknown;
  // Electron's own word for why a process went ("crashed", "oom"), or ours: "silent", when Electron never
  // said that it had gone (recovery/PageGuard.ts).
  reason?: string;
  recovered: boolean;
}

export interface CrashEnvironment {
  // 32 hex digits, random, new for each report.
  id: string;
  now: Date;
  app: string;
  electron: string;
  windows: string;
}

export const MAX_FRAMES = 5;
const OTHER = "other";
const VERSION = /^\d{1,5}(?:\.\d{1,6}){1,3}(?:-(?:alpha|beta|rc)(?:\.\d{1,4})?)?$/;
const ID = /^[0-9a-f]{32}$/;
const AT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
// A class named like an error class: every one in Node, the OpenAI SDK, SQLite and this app is.
const ERROR_CLASS = /^(?:[A-Z][A-Za-z]{0,40})?(?:Error|Exception)$/;

const CODES: ReadonlySet<string> = new Set([
  // Windows and Node
  "EACCES", "EADDRINUSE", "EAI_AGAIN", "EBUSY", "ECANCELED", "ECONNABORTED", "ECONNREFUSED", "ECONNRESET",
  "EEXIST", "EHOSTUNREACH", "EINVAL", "EIO", "EISDIR", "EMFILE", "ENETDOWN", "ENETUNREACH", "ENOENT",
  "ENOMEM", "ENOSPC", "ENOTCONN", "ENOTDIR", "ENOTEMPTY", "ENOTFOUND", "EPERM", "EPIPE", "ETIMEDOUT", "UNKNOWN",
  "ERR_DLOPEN_FAILED", "ERR_INVALID_ARG_TYPE", "ERR_INVALID_ARG_VALUE", "ERR_INVALID_STATE", "ERR_INVALID_URL",
  "ERR_IPC_CHANNEL_CLOSED", "ERR_MODULE_NOT_FOUND", "ERR_OUT_OF_RANGE", "ERR_SOCKET_CLOSED",
  "ERR_STREAM_DESTROYED", "ERR_STREAM_WRITE_AFTER_END", "ERR_UNHANDLED_ERROR", "MODULE_NOT_FOUND",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET",
  // SQLite
  "SQLITE_BUSY", "SQLITE_CANTOPEN", "SQLITE_CONSTRAINT", "SQLITE_CORRUPT", "SQLITE_ERROR", "SQLITE_FULL",
  "SQLITE_IOERR", "SQLITE_LOCKED", "SQLITE_NOTADB", "SQLITE_READONLY",
  // OpenAI
  "context_length_exceeded", "credit_balance_exhausted", "insufficient_quota", "invalid_api_key", "model_not_found", "rate_limit_exceeded",
  // Electron, for a process that went
  "abnormal-exit", "silent", "crashed", "integrity-failure", "killed", "launch-failed", "memory-eviction", "oom",
]);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

function version(value: unknown): string {
  return typeof value === "string" && VERSION.test(value) ? value : OTHER;
}

function knownCode(value: unknown): string | null {
  if (typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599) return String(value);
  if (typeof value !== "string" || value === "") return null;
  return CODES.has(value) || /^[1-5]\d\d$/.test(value) ? value : OTHER;
}

// The first code in the error or in what caused it (a failed fetch keeps "ENOTFOUND" two causes down).
function errorCode(error: unknown): string | null {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && isRecord(current); depth++) {
    const code = knownCode(current["code"]) ?? knownCode(current["status"]);
    if (code !== null) return code;
    current = current["cause"];
  }
  return null;
}

function errorClass(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  const name: unknown = error.constructor.name;
  return typeof name === "string" && ERROR_CLASS.test(name) ? name : OTHER;
}

// One line of a stack: `at function (file:line:column)`, or `at file:line:column`.
const FRAME = /^\s*at (?:async )?(?:(.+?) \()?(.+?):(\d{1,7}):(\d{1,5})\)?\s*$/;
const OUR_FILE = /[\\/]out[\\/]main[\\/]([a-zA-Z][\w-]{0,30}\.js)$/;
const FUNCTION = /^(?:new )?[A-Za-z_$][\w$]{0,40}(?:\.(?:[A-Za-z_$][\w$]{0,40}|<anonymous>)){0,3}$/;
// What `places` makes: `function main.js:120:8`, or `main.js:120:8`.
const PLACE = /^(?:((?:new )?[\w$.<>]{1,170}) )?([a-zA-Z][\w-]{0,30}\.js):(\d{1,7}):(\d{1,5})$/;

function places(error: unknown): string[] {
  if (!(error instanceof Error) || typeof error.stack !== "string") return [];
  // The stack begins with the message, which can be many lines, and a line of it can look like a
  // place. Only what follows it is read; a stack whose message can't be found is not read at all.
  const message = String(error.message);
  const start = error.stack.indexOf(message);
  if (start < 0) return [];
  const found: string[] = [];
  for (const line of error.stack.slice(start + message.length).split("\n")) {
    const match = FRAME.exec(line);
    if (match === null) continue;
    const file = OUR_FILE.exec(match[2]!);
    if (file === null) continue;
    const name = (match[1] ?? "").replace(/ \[as .*\]$/, "");
    found.push(`${FUNCTION.test(name) ? `${name} ` : ""}${file[1]}:${match[3]}:${match[4]}`);
    if (found.length === MAX_FRAMES) break;
  }
  return found;
}

export function buildCrashReport(facts: CrashFacts, env: CrashEnvironment): CrashReport {
  return {
    id: env.id,
    at: env.now.toISOString(),
    app: version(env.app),
    electron: version(env.electron),
    windows: version(env.windows),
    kind: facts.kind,
    part: facts.part ?? null,
    error: errorClass(facts.error),
    code: errorCode(facts.error) ?? knownCode(facts.reason),
    where: places(facts.error),
    recovered: facts.recovered,
  };
}

// A report read back from the disk, checked as if a stranger wrote it: each field by the rule that
// made it, and nothing that is not a field. Null drops the whole report.
export function readCrashReport(value: unknown): CrashReport | null {
  if (!isRecord(value)) return null;
  const { id, at, kind, part, error, code, where, recovered } = value;
  if (typeof id !== "string" || !ID.test(id)) return null;
  if (typeof at !== "string" || !AT.test(at)) return null;
  if (typeof kind !== "string" || !Object.hasOwn(CRASH_KINDS, kind)) return null;
  if (part !== null && !CRASH_PARTS.includes(part as CrashPart)) return null;
  if (error !== null && (typeof error !== "string" || (error !== OTHER && !ERROR_CLASS.test(error)))) return null;
  if (code !== null && (typeof code !== "string" || knownCode(code) !== code)) return null;
  if (!Array.isArray(where) || where.length > MAX_FRAMES) return null;
  if (!where.every((place) => typeof place === "string" && PLACE.test(place))) return null;
  if (typeof recovered !== "boolean") return null;
  return {
    id,
    at,
    app: version(value["app"]),
    electron: version(value["electron"]),
    windows: version(value["windows"]),
    kind: kind as CrashKind,
    part: part as CrashPart | null,
    error,
    code,
    where: where as string[],
    recovered,
  };
}

// The same fault again: a restart loop is one report, not four.
export function sameFault(a: CrashReport, b: CrashReport): boolean {
  return (
    a.kind === b.kind && a.part === b.part && a.error === b.error && a.code === b.code && a.where[0] === b.where[0]
  );
}

// ---- Sentry ----

// Where reports go. Not a secret: it can only add reports, never read one. The project is set not to
// store IP addresses (Sejal, 2026-12-14).
export const CRASH_DSN =
  "https://53f422d3f6110ebbf0733bd8be460ef0@o4512600864653312.ingest.us.sentry.io/4512600871665664";

export interface CrashRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

// Sentry's envelope: a header line, an item header line, the event.
export function crashRequest(report: CrashReport, dsn: string = CRASH_DSN): CrashRequest {
  const { username: key, host, pathname } = new URL(dsn);
  const frames = report.where
    .map((place) => PLACE.exec(place))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => ({
      ...(match[1] === undefined ? {} : { function: match[1] }),
      filename: match[2]!,
      lineno: Number(match[3]),
      colno: Number(match[4]),
      in_app: true,
    }))
    .reverse(); // Sentry lists the oldest call first.
  const event = {
    event_id: report.id,
    timestamp: report.at,
    platform: "node",
    level: report.recovered ? "error" : "fatal",
    release: `voice-agent@${report.app}`,
    tags: {
      kind: report.kind,
      recovered: report.recovered ? "yes" : "no",
      ...(report.part === null ? {} : { part: report.part }),
      ...(report.code === null ? {} : { code: report.code }),
    },
    contexts: {
      os: { name: "Windows", version: report.windows },
      runtime: { name: "Electron", version: report.electron },
    },
    fingerprint: [report.kind, report.part ?? "-", report.error ?? "-", report.code ?? "-", report.where[0] ?? "-"],
    exception: {
      values: [
        {
          type: report.error ?? report.kind,
          value: `${CRASH_KINDS[report.kind]}${report.part === null ? "" : `: ${report.part}`}${report.code === null ? "" : ` (${report.code})`}`,
          ...(frames.length === 0 ? {} : { stacktrace: { frames } }),
        },
      ],
    },
  };
  return {
    url: `https://${host}/api${pathname}/envelope/`,
    headers: {
      "Content-Type": "application/x-sentry-envelope",
      "X-Sentry-Auth": `Sentry sentry_version=7, sentry_client=voice-agent/1, sentry_key=${key}`,
    },
    body: [{ event_id: report.id }, { type: "event" }, event].map((part) => `${JSON.stringify(part)}\n`).join(""),
  };
}
