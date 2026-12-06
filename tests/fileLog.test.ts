import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  LOG_FILE,
  LOG_FOLDER,
  ROTATED_FILE,
  createFileLog,
  logUnhandledRejections,
  teeConsole,
  type LogFs,
} from "../src/main/log/fileLog.ts";

// M35 (B5). The file log (src/main/log/fileLog.ts), against a REAL temporary folder and node's
// real fs — the failure case injects the real fs error shape (code + syscall), not a bare Error.

let userData: string;
beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), "va-filelog-"));
});
afterEach(() => {
  rmSync(userData, { recursive: true, force: true });
});

const fixedNow = (): Date => new Date("2026-11-20T10:00:00.000Z");
const logPath = (): string => join(userData, LOG_FOLDER, LOG_FILE);

function fakeConsole() {
  const printed: string[] = [];
  const target = {
    log: (...args: unknown[]) => void printed.push(`log ${args.join(" ")}`),
    info: (...args: unknown[]) => void printed.push(`info ${args.join(" ")}`),
    warn: (...args: unknown[]) => void printed.push(`warn ${args.join(" ")}`),
    error: (...args: unknown[]) => void printed.push(`error ${args.join(" ")}`),
  };
  return { printed, target };
}

describe("the tee", () => {
  it("prints exactly as before AND appends a timestamped, levelled line to <userData>\\logs\\voice-agent.log", () => {
    const log = createFileLog({ userData, fs, now: fixedNow });
    const { printed, target } = fakeConsole();
    const restore = teeConsole(log, target);
    target.log("[main] hello", 3);
    target.warn("[main] careful");
    target.error("[main] error: TypeError");
    restore();
    expect(printed).toEqual(["log [main] hello 3", "warn [main] careful", "error [main] error: TypeError"]);
    expect(readFileSync(logPath(), "utf8")).toBe(
      "2026-11-20T10:00:00.000Z INFO [main] hello 3\n" +
        "2026-11-20T10:00:00.000Z WARN [main] careful\n" +
        "2026-11-20T10:00:00.000Z ERROR [main] error: TypeError\n",
    );
  });

  it("puts the console back", () => {
    const log = createFileLog({ userData, fs, now: fixedNow });
    const { target } = fakeConsole();
    const original = target.log;
    teeConsole(log, target)();
    expect(target.log).toBe(original);
  });
});

describe("keys never reach the disk", () => {
  it("by shape, and by this run's own values once they are known", () => {
    const log = createFileLog({ userData, fs, now: fixedNow });
    log.write("INFO", "[x] sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz012345 and plainvalue-12345");
    log.setKnownSecrets(["plainvalue-12345", "short"]);
    log.write("INFO", "[x] again plainvalue-12345 short");
    const text = readFileSync(logPath(), "utf8");
    expect(text).not.toContain("sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz012345");
    expect(text.split("\n")[1]).toBe("2026-11-20T10:00:00.000Z INFO [x] again [redacted] short");
    expect(log.knownSecrets()).toEqual(["plainvalue-12345"]);
  });
});

describe("rotation", () => {
  it("past the cap, the current file becomes voice-agent.1.log and a new one starts; only two files", () => {
    const log = createFileLog({ userData, fs, now: fixedNow, maxBytes: 200 });
    for (let i = 0; i < 12; i++) log.write("INFO", `[main] line ${i} ${"x".repeat(30)}`);
    const current = readFileSync(logPath(), "utf8");
    const rotated = readFileSync(join(userData, LOG_FOLDER, ROTATED_FILE), "utf8");
    expect(Buffer.byteLength(current)).toBeLessThanOrEqual(200);
    expect(Buffer.byteLength(rotated)).toBeLessThanOrEqual(200);
    expect(current).toContain("line 11");
    expect(fs.readdirSync(join(userData, LOG_FOLDER)).sort()).toEqual([ROTATED_FILE, LOG_FILE].sort());
  });

  it("an existing file's size counts from the start (a restart does not reset the cap)", () => {
    fs.mkdirSync(join(userData, LOG_FOLDER), { recursive: true });
    fs.writeFileSync(logPath(), "y".repeat(190));
    const log = createFileLog({ userData, fs, now: fixedNow, maxBytes: 200 });
    log.write("INFO", "[main] after a restart");
    expect(readFileSync(join(userData, LOG_FOLDER, ROTATED_FILE), "utf8")).toBe("y".repeat(190));
  });

  it("read() returns the rotated file, then the current one; a missing one is skipped", () => {
    const log = createFileLog({ userData, fs, now: fixedNow, maxBytes: 120 });
    expect(log.read()).toEqual([]);
    // Each line is ~80 bytes against a 120-byte cap: one line per file, so after four writes the
    // rotated file holds line 2 and the current one line 3 (lines 0 and 1 are gone — two files only).
    for (let i = 0; i < 4; i++) log.write("INFO", `[main] line ${i} ${"x".repeat(40)}`);
    const [older, newer] = log.read();
    expect(older).toContain("line 2");
    expect(newer).toContain("line 3");
  });
});

// M38c. "Clear history" empties the log too: its [main] lines hold what instructions returned.
describe("clear()", () => {
  const rotatedPath = (): string => join(userData, LOG_FOLDER, ROTATED_FILE);

  it("removes the current file AND the rotated one, and says so by reading back", () => {
    const log = createFileLog({ userData, fs, now: fixedNow, maxBytes: 200 });
    for (let i = 0; i < 12; i++) log.write("INFO", `[main] result: answer ${i} ${"x".repeat(30)}`);
    expect(existsSync(logPath()) && existsSync(rotatedPath())).toBe(true);

    expect(log.clear()).toBe(true);
    expect(existsSync(logPath())).toBe(false);
    expect(existsSync(rotatedPath())).toBe(false);
    expect(log.read()).toEqual([]);
  });

  it("the next line starts a new file, counted from nothing (no rotation, nothing dropped)", () => {
    const log = createFileLog({ userData, fs, now: fixedNow, maxBytes: 200 });
    for (let i = 0; i < 4; i++) log.write("INFO", `[main] line ${i} ${"x".repeat(30)}`);
    log.clear();
    log.write("INFO", "[settings] cleared history");
    expect(readFileSync(logPath(), "utf8")).toBe("2026-11-20T10:00:00.000Z INFO [settings] cleared history\n");
    expect(existsSync(rotatedPath())).toBe(false);
  });

  it("with no log yet, is true and does nothing", () => {
    expect(createFileLog({ userData, fs, now: fixedNow }).clear()).toBe(true);
  });

  it("a file that cannot be removed (the real fs error shape) makes it false, and throws nothing", () => {
    const log = createFileLog({ userData, fs, now: fixedNow });
    log.write("INFO", "[main] result: something");
    const locked: LogFs = {
      ...fs,
      rmSync: () => {
        throw Object.assign(new Error("EBUSY: resource busy or locked, unlink"), { code: "EBUSY", syscall: "unlink" });
      },
    };
    const lockedLog = createFileLog({ userData, fs: locked, now: fixedNow });
    expect(lockedLog.clear()).toBe(false);
    expect(existsSync(logPath())).toBe(true);
  });
});

describe("a log never breaks the app", () => {
  it("a write that fails (the real fs error shape) is dropped, with ONE warning naming the cause", () => {
    const failing: LogFs = {
      ...fs,
      appendFileSync: () => {
        throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC", syscall: "write" });
      },
    } as unknown as LogFs;
    const warnings: string[] = [];
    const log = createFileLog({ userData, fs: failing, now: fixedNow, warn: (m) => void warnings.push(m) });
    const { printed, target } = fakeConsole();
    teeConsole(log, target);
    expect(() => {
      target.log("[main] one");
      target.log("[main] two");
    }).not.toThrow();
    expect(printed).toEqual(["log [main] one", "log [main] two"]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^\[log\] the log file can't be written.*\(Error \(code ENOSPC/);
    expect(warnings[0]).not.toContain("no space left");
  });

  it("a folder that cannot be created is the same", () => {
    const failing = {
      ...fs,
      mkdirSync: () => {
        throw Object.assign(new Error("EACCES: permission denied, mkdir"), { code: "EACCES", syscall: "mkdir" });
      },
    } as unknown as LogFs;
    const warnings: string[] = [];
    const log = createFileLog({ userData, fs: failing, warn: (m) => void warnings.push(m) });
    expect(() => log.write("INFO", "x")).not.toThrow();
    expect(warnings).toHaveLength(1);
    expect(existsSync(logPath())).toBe(false);
  });
});

describe("unhandled promise rejections", () => {
  it("become a log line with the cause, never the message", () => {
    const proc = new EventEmitter();
    const printed: string[] = [];
    logUnhandledRejections(proc as unknown as Parameters<typeof logUnhandledRejections>[0], (line) => void printed.push(line));
    proc.emit("unhandledRejection", Object.assign(new TypeError("fetch failed for Jo's mail"), { code: "ECONNRESET" }));
    proc.emit("unhandledRejection", "a bare string");
    expect(printed[0]).toMatch(/^\[main\] unhandled: TypeError \(code ECONNRESET\)/);
    expect(printed[0]).not.toContain("Jo's mail");
    expect(printed[1]).toBe("[main] unhandled: string");
  });
});
