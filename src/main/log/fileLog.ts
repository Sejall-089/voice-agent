import { format } from "node:util";
import { win32 } from "node:path";
import { redactSecrets } from "../../core/logRedact.ts";
import { describeFailure } from "../runInstruction.ts";
const { join } = win32;

// The app's file log (M35, B5). The installed app has no console, so before this a failure left
// nothing behind a restart (H3: three failed runs, and the only record was a console "Save and
// restart" had closed). Everything main prints to the console is ALSO appended here — the console
// itself is unchanged.
//
//   <userData>\logs\voice-agent.log      one line per console call, timestamped
//   <userData>\logs\voice-agent.1.log    the previous file, once the current one passes 1 MB
//
// Keys and tokens are masked BEFORE the write (core/logRedact.ts `redactSecrets`): a key never
// reaches the disk, even if some line printed one. Nothing else is masked here; the Export button
// masks more (email addresses, the user folder) and leaves out content.
//
// A log must never break the app: a failed write is dropped, with one console warning per run.
// No electron import, so all of it runs under the tests with a temporary folder.

export const LOG_FOLDER = "logs";
export const LOG_FILE = "voice-agent.log";
export const ROTATED_FILE = "voice-agent.1.log";
export const MAX_LOG_BYTES = 1_000_000;

export type Level = "INFO" | "WARN" | "ERROR";

// The few synchronous fs calls the log needs (node:fs satisfies it).
export interface LogFs {
  mkdirSync(path: string, options: { recursive: true }): unknown;
  appendFileSync(path: string, data: string, encoding: "utf8"): void;
  statSync(path: string): { size: number };
  renameSync(from: string, to: string): void;
  rmSync(path: string, options: { force: true }): void;
  readFileSync(path: string, encoding: "utf8"): string;
}

export interface FileLog {
  write(level: Level, text: string): void;
  // The exact values of the keys this run holds, masked from then on (set once config resolves).
  setKnownSecrets(values: readonly string[]): void;
  knownSecrets(): readonly string[];
  // The log files' text, oldest first, for the export. A missing file is skipped.
  read(): string[];
  // M38c, "Clear history": removes both files. True only when neither is there afterwards
  // (checked by looking again, not by trusting the removal). The next line starts a new file.
  clear(): boolean;
}

export function createFileLog(options: {
  userData: string;
  fs: LogFs;
  now?: () => Date;
  maxBytes?: number;
  // Where the one "cannot write the log" warning goes — the ORIGINAL console, not the tee'd one.
  warn?: (message: string) => void;
}): FileLog {
  const folder = join(options.userData, LOG_FOLDER);
  const current = join(folder, LOG_FILE);
  const rotated = join(folder, ROTATED_FILE);
  const now = options.now ?? (() => new Date());
  const maxBytes = options.maxBytes ?? MAX_LOG_BYTES;
  let known: readonly string[] = [];
  let size: number | null = null;
  let warned = false;

  const fail = (error: unknown): void => {
    if (warned) return;
    warned = true;
    options.warn?.(`[log] the log file can't be written, so this run is not logged to disk (${describeFailure(error)})`);
  };

  return {
    write(level, text) {
      const line = `${now().toISOString()} ${level} ${redactSecrets(text, known)}\n`;
      try {
        if (size === null) {
          options.fs.mkdirSync(folder, { recursive: true });
          try {
            size = options.fs.statSync(current).size;
          } catch {
            size = 0;
          }
        }
        const bytes = Buffer.byteLength(line, "utf8");
        if (size > 0 && size + bytes > maxBytes) {
          options.fs.rmSync(rotated, { force: true });
          options.fs.renameSync(current, rotated);
          size = 0;
        }
        options.fs.appendFileSync(current, line, "utf8");
        size += bytes;
      } catch (error) {
        fail(error);
      }
    },
    setKnownSecrets(values) {
      known = values.filter((value) => value.length >= 8);
    },
    knownSecrets: () => known,
    read() {
      const texts: string[] = [];
      for (const path of [rotated, current]) {
        try {
          texts.push(options.fs.readFileSync(path, "utf8"));
        } catch {
          // not there (yet): nothing to add
        }
      }
      return texts;
    },
    clear() {
      for (const path of [rotated, current]) {
        try {
          options.fs.rmSync(path, { force: true });
        } catch {
          // still there: the read-back below says so
        }
      }
      // Counted again from the disk at the next write, as at start.
      size = null;
      let gone = true;
      for (const path of [rotated, current]) {
        try {
          options.fs.statSync(path);
          gone = false;
        } catch {
          // not there: what was asked for
        }
      }
      return gone;
    },
  };
}

type ConsoleLike = Pick<Console, "log" | "info" | "warn" | "error">;

const LEVELS: ReadonlyArray<[keyof ConsoleLike, Level]> = [
  ["log", "INFO"],
  ["info", "INFO"],
  ["warn", "WARN"],
  ["error", "ERROR"],
];

// Every console call ALSO goes to the file. The console still prints exactly what it did. Returns
// a function that puts the console back (tests).
export function teeConsole(log: FileLog, target: ConsoleLike = console): () => void {
  const originals = LEVELS.map(([method]) => [method, target[method]] as const);
  for (const [method, level] of LEVELS) {
    const original = target[method].bind(target);
    target[method] = (...args: unknown[]): void => {
      original(...args);
      log.write(level, format(...args));
    };
  }
  return () => {
    for (const [method, original] of originals) target[method] = original;
  };
}

// A promise rejected with nobody listening used to leave only Node's warning — the M22 bug was one.
// Now it is a log line, with the cause and never the message (`describeFailure`), and since M42b a
// crash report (`report`). The app carries on, as it always did. An uncaught EXCEPTION is another
// matter: recovery/AppRecovery.ts.
export function logUnhandledRejections(
  proc: { on(event: "unhandledRejection", listener: (reason: unknown) => void): unknown },
  print: (line: string) => void,
  report?: (reason: unknown) => void,
): void {
  proc.on("unhandledRejection", (reason) => {
    print(`[main] unhandled: ${describeFailure(reason)}`);
    report?.(reason);
  });
}
