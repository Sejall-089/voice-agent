import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import * as nodeFs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildCrashReport,
  CRASH_KINDS,
  crashRequest,
  readCrashReport,
  type CrashFacts,
  type CrashReport,
  type CrashRequest,
} from "../src/core/crashReport.ts";
import { CrashReporter } from "../src/main/recovery/CrashReporter.ts";
import { CRASH_STATE_FILE, CrashStore, INSTALL_OFF_FILE, MAX_REPORTS_A_DAY } from "../src/main/recovery/CrashStore.ts";

// M42b. What may be in a crash report, when one may be sent, and how many. The report is on by default,
// so the first half of this file is a promise to people who were never asked: it plants private things
// in every place an error can carry one, and looks for them in the exact bytes that would go out.

const ENV = {
  id: "0123456789abcdef0123456789abcdef",
  now: new Date("2026-12-14T10:20:30.400Z"),
  app: "1.0.0-beta.1",
  electron: "45.7.0",
  windows: "10.0.26300",
};
const build = (facts: Partial<CrashFacts>): CrashReport =>
  buildCrashReport({ kind: "app-error", recovered: true, ...facts }, ENV);

// A stack as V8 writes one in the installed app: the bundle's real path, the person's name in it.
const INSTALLED = "C:\\Users\\Priya Raman\\AppData\\Local\\Programs\\Voice Agent\\resources\\app.asar\\out\\main\\main.js";
function thrown(message: string, frames: string[], Class: new (m: string) => Error = TypeError): Error {
  const error = new Class(message);
  error.stack = `${error.name}: ${message}\n${frames.join("\n")}`;
  return error;
}

describe("what is in a report", () => {
  it("the versions, the kind of error and its code, where in our code, and whether it recovered", () => {
    const error = Object.assign(
      thrown("boom", [
        `    at PillWindow.render (${INSTALLED}:1200:17)`,
        `    at async ${INSTALLED}:88:5`,
        "    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)",
        "    at OpenAI.request (C:\\Users\\Priya Raman\\x\\node_modules\\openai\\client.js:1:2)",
      ]),
      { code: "ECONNRESET" },
    );
    expect(build({ error })).toEqual({
      id: ENV.id,
      at: "2026-12-14T10:20:30.400Z",
      app: "1.0.0-beta.1",
      electron: "45.7.0",
      windows: "10.0.26300",
      kind: "app-error",
      part: null,
      error: "TypeError",
      code: "ECONNRESET",
      where: ["PillWindow.render main.js:1200:17", "main.js:88:5"],
      recovered: true,
    });
  });

  it("a window that went: which one, and Electron's word for why", () => {
    const report = build({ kind: "page-gone", part: "notch", reason: "crashed" });
    expect(report).toMatchObject({ kind: "page-gone", part: "notch", code: "crashed", error: null, where: [] });
    expect(build({ kind: "page-gone", part: "notch", reason: "silent" }).code).toBe("silent");
  });

  it("a code is found in what caused the error, and a server's status counts as one", () => {
    const cause = Object.assign(new Error("x"), { code: "ENOTFOUND" });
    expect(build({ error: new Error("a", { cause: new TypeError("fetch failed", { cause }) }) }).code).toBe("ENOTFOUND");
    expect(build({ error: Object.assign(new Error("a"), { status: 429 }) }).code).toBe("429");
  });
});

// Everything private that could ride along, each planted in a place a real error carries such things.
const KEY = "sk-proj-Abc123Def456Ghi789Jkl012Mno345";
const NAME = "Priya Raman";
const SENTENCE = "tell Dana the surgery is on Tuesday";
const PATH = "C:\\Users\\Priya Raman\\Documents\\divorce.docx";
const PRIVATE = [KEY, "Abc123Def456", NAME, "Priya", "Raman", SENTENCE, "Dana", "surgery", "divorce", "Users", "Documents", "C:\\\\", "AppData"];

function expectNothingPrivate(report: CrashReport): void {
  const { url, headers, body } = crashRequest(report);
  const sent = url + JSON.stringify(headers) + body;
  for (const secret of PRIVATE) expect(sent, secret).not.toContain(secret);
}

describe("what can never be in a report", () => {
  const planted: [string, () => Partial<CrashFacts>][] = [
    ["the message, as the OpenAI SDK's 401 quotes a key", () => ({ error: new Error(`401 Incorrect API key provided: ${KEY}`) })],
    ["the message, as a parse error quotes text", () => ({ error: new SyntaxError(`Unexpected token 't', "${SENTENCE}" is not valid JSON`) })],
    [
      "a message with lines that look exactly like places in our code",
      () => ({
        error: thrown(`${SENTENCE}\n    at Priya.Raman (${INSTALLED}:1:2)\n    at Dana (${INSTALLED}:3:4)`, [
          `    at real (${INSTALLED}:9:9)`,
        ]),
      }),
    ],
    ["a stack that no longer holds its message", () => ({ error: Object.assign(thrown(`x`, [`    at Priya (${INSTALLED}:1:2)`]), { message: SENTENCE }) })],
    ["the name of a function", () => ({ error: thrown("x", [`    at tell Dana the surgery (${INSTALLED}:1:2)`, `    at Object.${KEY} (${INSTALLED}:3:4)`]) })],
    ["a file outside the app", () => ({ error: thrown("x", [`    at open (${PATH}:1:2)`, `    at run (C:\\Users\\Priya Raman\\divorce.js:1:2)`]) })],
    ["the code", () => ({ error: Object.assign(new Error("x"), { code: KEY }) })],
    ["a code that is one plain word", () => ({ error: Object.assign(new Error("x"), { code: "Priya" }) })],
    ["the status", () => ({ error: Object.assign(new Error("x"), { status: SENTENCE }) })],
    ["the cause", () => ({ error: new Error("x", { cause: Object.assign(new Error(SENTENCE), { code: "divorce" }) }) })],
    ["the name property", () => ({ error: Object.assign(new Error("x"), { name: NAME }) })],
    ["a class named after someone", () => ({ error: new (class Priya extends Error {})("x") })],
    ["a file system error, which has the path in four places", () => {
      try {
        readFileSync(PATH);
      } catch (error) {
        return { error };
      }
      throw new Error("that file should not exist");
    }],
    ["something thrown that is not an error", () => ({ error: SENTENCE })],
    ["the reason", () => ({ reason: SENTENCE })],
    ["extra properties", () => ({ error: Object.assign(new Error("x"), { path: PATH, param: "Dana", type: "surgery", headers: { authorization: KEY } }) })],
  ];
  for (const [where, facts] of planted) {
    it(`not from ${where}`, () => expectNothingPrivate(build(facts())));
  }

  it("and the file system error still says what happened", () => {
    let caught: unknown;
    try {
      readFileSync(PATH);
    } catch (error) {
      caught = error;
    }
    expect(build({ error: caught })).toMatchObject({ error: "Error", code: "ENOENT" });
  });

  it("a frame in our code is named even when the message is planted with false ones", () => {
    const error = thrown(`${SENTENCE}\n    at Priya (${INSTALLED}:1:2)`, [`    at real (${INSTALLED}:9:9)`]);
    expect(build({ error }).where).toEqual(["real main.js:9:9"]);
  });

  it("a stack that no longer holds its message is not read: where the message ends can't be told", () => {
    const frames = Array.from({ length: 9 }, (_, n) => `    at step${n} (${INSTALLED}:${n + 1}:1)`);
    const error = Object.assign(thrown("x", frames), { message: "changed since" });
    expect(build({ error }).where).toEqual([]);
  });

  it("versions that are not versions are not passed on", () => {
    const report = buildCrashReport({ kind: "app-error", recovered: true }, { ...ENV, app: NAME, electron: KEY, windows: PATH });
    expect([report.app, report.electron, report.windows]).toEqual(["other", "other", "other"]);
  });

  it("the bytes hold these names and no others, and nothing that says who, where or which PC", () => {
    const body = crashRequest(build({ error: thrown("x", [`    at f (${INSTALLED}:1:2)`]), part: "notch" })).body;
    const [header, item, event] = body.trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(header).toEqual({ event_id: ENV.id });
    expect(item).toEqual({ type: "event" });
    expect(Object.keys(event!).sort()).toEqual(
      ["contexts", "event_id", "exception", "fingerprint", "level", "platform", "release", "tags", "timestamp"].sort(),
    );
    expect(event).not.toHaveProperty("user");
    expect(event).not.toHaveProperty("server_name");
  });
});

describe("what Sentry is sent", () => {
  it("goes to the project's envelope address, with its public key", () => {
    const request = crashRequest(build({}));
    expect(request.url).toBe("https://o4512600864653312.ingest.us.sentry.io/api/4512600871665664/envelope/");
    expect(request.headers["X-Sentry-Auth"]).toBe(
      "Sentry sentry_version=7, sentry_client=voice-agent/1, sentry_key=53f422d3f6110ebbf0733bd8be460ef0",
    );
  });

  it("reads as a sentence, and lists the oldest call first as Sentry does", () => {
    const error = thrown("x", [`    at inner (${INSTALLED}:1:2)`, `    at outer (${INSTALLED}:3:4)`]);
    const event = JSON.parse(crashRequest(build({ error, recovered: false })).body.split("\n")[2]!) as {
      level: string;
      exception: { values: { type: string; value: string; stacktrace: { frames: { function: string }[] } }[] };
    };
    expect(event.level).toBe("fatal");
    expect(event.exception.values[0]).toMatchObject({ type: "TypeError", value: "The app hit an error" });
    expect(event.exception.values[0]!.stacktrace.frames.map((frame) => frame.function)).toEqual(["outer", "inner"]);
  });
});

describe("a report read back from the disk", () => {
  const good = build({ error: thrown("x", [`    at new Foo (${INSTALLED}:1:2)`]), part: "notch" });

  it("comes back as it was written, for every kind", () => {
    for (const kind of Object.keys(CRASH_KINDS) as (keyof typeof CRASH_KINDS)[]) {
      const report = build({ kind, reason: "oom" });
      expect(readCrashReport(JSON.parse(JSON.stringify(report)))).toEqual(report);
    }
    expect(readCrashReport(JSON.parse(JSON.stringify(good)))).toEqual(good);
  });

  it("is dropped, or cleaned, when a field holds anything its rule would not have made", () => {
    for (const change of [
      { id: NAME }, { at: SENTENCE }, { kind: "said" }, { part: "Priya" }, { error: NAME }, { code: KEY },
      { where: [PATH] }, { where: [SENTENCE] }, { where: Array(9).fill("main.js:1:1") }, { recovered: SENTENCE },
    ]) {
      expect(readCrashReport({ ...good, ...change }), JSON.stringify(change)).toBeNull();
    }
    expect(readCrashReport({ ...good, app: NAME })!.app).toBe("other");
    expect(readCrashReport({ ...good, said: SENTENCE })).toEqual(good);
    expect(readCrashReport(null)).toBeNull();
  });
});

describe("sending", () => {
  let folder: string;
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "va-crash-test-"));
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  // `answer` is a status, or "offline" (the real fetch throws a TypeError).
  function world(options: { installed?: boolean } = {}) {
    const posted: CrashRequest[] = [];
    const log: string[] = [];
    const w = {
      posted,
      log,
      answer: 200 as number | "offline",
      now: new Date(2026, 11, 14, 12, 0, 0),
      beforeAnswer: (): void => {},
      store: new CrashStore(folder, nodeFs),
      start: (): CrashReporter => reporter(),
    };
    let ids = 0;
    const reporter = (): CrashReporter =>
      new CrashReporter({
        store: w.store,
        installed: options.installed ?? true,
        environment: () => ({ ...ENV, id: (ids += 1).toString(16).padStart(32, "0") }),
        now: () => w.now,
        // Async, as the real one is: the switch can change while a report is on its way.
        post: async (request) => {
          posted.push(request);
          await new Promise((resolve) => setTimeout(resolve, 1));
          w.beforeAnswer();
          if (w.answer === "offline") throw new TypeError("fetch failed");
          return w.answer;
        },
        log: (line) => log.push(line),
      });
    return w;
  }
  const notch = (reason: string, recovered = true): CrashFacts => ({ kind: "page-gone", part: "notch", reason, recovered });
  // Different faults, so that nothing is taken for a repeat.
  const fault = (n: number): CrashFacts => ({ kind: "app-error", error: Object.assign(new Error("x"), { status: 400 + n }), recovered: true });

  it("is on by default, with nothing on the disk", async () => {
    const w = world();
    expect(w.start().isOn()).toBe(true);
    expect(existsSync(join(folder, CRASH_STATE_FILE))).toBe(false);
    await w.start().report(notch("crashed"));
    expect(w.posted).toHaveLength(1);
    expect(w.store.pending()).toEqual([]);
    expect(w.log).toEqual(["[crash] report sent: page-gone notch"]);
  });

  it("sends and keeps nothing from source", async () => {
    const w = world({ installed: false });
    await w.start().report(notch("crashed"));
    expect(w.posted).toEqual([]);
    expect(w.store.pending()).toEqual([]);
  });

  it("from source, the installed app's waiting reports are left alone: the two share a data folder", async () => {
    world().start().record(notch("crashed"));
    const source = world({ installed: false });
    await source.start().sendWaiting();
    expect(source.posted).toEqual([]);
    expect(source.store.pending()).toHaveLength(1);
  });

  it("off in the file means off, even with a report waiting beside it", async () => {
    const w = world();
    w.start().record(notch("crashed"));
    const path = join(folder, CRASH_STATE_FILE);
    writeFileSync(path, readFileSync(path, "utf8").replace('"reports":true', '"reports":false'));
    await w.start().sendWaiting();
    expect(w.posted).toEqual([]);
  });

  it("off: nothing is sent, nothing is written down, and what was waiting is forgotten", async () => {
    const w = world();
    const reporter = w.start();
    reporter.record(notch("crashed"));
    reporter.setOn(false);
    expect(w.store.pending()).toEqual([]);
    await reporter.report(notch("oom"));
    expect(w.posted).toEqual([]);
    expect(w.store.pending()).toEqual([]);
    // It holds in the next run.
    const next = world();
    expect(next.start().isOn()).toBe(false);
    await next.start().report(notch("killed"));
    expect(next.posted).toEqual([]);
  });

  it("switched off while one is on its way: no other follows it", async () => {
    const w = world();
    const reporter = w.start();
    reporter.record(fault(1));
    reporter.record(fault(2));
    w.beforeAnswer = () => reporter.setOn(false);
    await reporter.sendWaiting();
    expect(w.posted).toHaveLength(1);
  });

  it("a damaged file is taken as off: the person may have turned it off", async () => {
    writeFileSync(join(folder, CRASH_STATE_FILE), '{"reports":false,"pen');
    const w = world();
    expect(w.start().isOn()).toBe(false);
    await w.start().report(notch("crashed"));
    expect(w.posted).toEqual([]);
  });

  it("a report with something private written into the file is not sent", async () => {
    const w = world();
    w.start().record(notch("crashed"));
    const path = join(folder, CRASH_STATE_FILE);
    const state = JSON.parse(readFileSync(path, "utf8")) as { pending: CrashReport[] };
    state.pending[0]!.where = [PATH];
    writeFileSync(path, JSON.stringify(state));
    await w.start().sendWaiting();
    expect(w.posted).toEqual([]);
  });

  it("ten a day at most, across restarts, and the rest go tomorrow", async () => {
    const w = world();
    for (let n = 0; n < 8; n++) await w.start().report(fault(n));
    for (let n = 8; n < 13; n++) await w.start().report(fault(n));
    expect(w.posted).toHaveLength(MAX_REPORTS_A_DAY);
    expect(w.store.pending()).toHaveLength(3);
    w.now = new Date(2026, 11, 15, 0, 0, 1);
    await w.start().sendWaiting();
    expect(w.posted).toHaveLength(13);
  });

  it("offline, or Sentry busy: it waits, and the next start sends it", async () => {
    for (const answer of ["offline", 500, 429] as const) {
      const w = world();
      w.answer = answer;
      const before = w.posted.length;
      await w.start().report(notch("crashed"));
      expect(w.posted.length - before, String(answer)).toBe(1);
      expect(w.store.pending(), String(answer)).toHaveLength(1);
      w.answer = 200;
      await w.start().sendWaiting();
      expect(w.store.pending(), String(answer)).toHaveLength(0);
    }
  });

  it("refused outright: dropped, or it would be tried for ever", async () => {
    const w = world();
    w.answer = 400;
    await w.start().report(notch("crashed"));
    expect(w.store.pending()).toEqual([]);
  });

  it("a fault that keeps happening is one report a run, and one waiting", async () => {
    const w = world();
    const reporter = w.start();
    await reporter.report(notch("crashed"));
    await reporter.report(notch("crashed"));
    expect(w.posted).toHaveLength(1);
    await reporter.report(notch("crashed", false)); // This time it did not come back: that is news.
    expect(w.posted).toHaveLength(2);

    const looping = world();
    for (let start = 0; start < 3; start++) looping.start().record({ ...fault(50), recovered: true });
    looping.start().record({ ...fault(50), recovered: false });
    expect(looping.store.pending().map((report) => report.recovered)).toEqual([false]);
  });

  it("the log never says what was sent, only which kind", async () => {
    const w = world();
    w.answer = "offline";
    await w.start().report(notch("crashed"));
    expect(w.log).toEqual(["[crash] report not sent (page-gone notch): no connection; it waits"]);
  });
});

// M42 (for SignPath): "Send crash reports" unticked in the installer leaves INSTALL_OFF_FILE in the data
// folder (build/installer.nsh). The real store, in a real folder; the reporter is the app's.
describe("off at install", () => {
  let folder: string;
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "va-install-choice-"));
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  const marker = (): string => join(folder, INSTALL_OFF_FILE);
  const plant = (): void => writeFileSync(marker(), "");
  const statePath = (): string => join(folder, CRASH_STATE_FILE);
  const reporter = (store: CrashStore, posted: unknown[]) =>
    new CrashReporter({
      store,
      installed: true,
      environment: () => ({ ...ENV, id: "0".repeat(32) }),
      now: () => new Date(2026, 11, 16, 12, 0, 0),
      post: async (request) => {
        posted.push(request);
        await new Promise((resolve) => setTimeout(resolve, 1));
        return 200;
      },
      log: () => undefined,
    });
  const crashed = (): CrashFacts => ({ kind: "page-gone", part: "notch", reason: "crashed", recovered: true });

  it("the installer's note alone keeps reports off, before the app has applied it, with a report waiting", async () => {
    const store = new CrashStore(folder, nodeFs);
    reporter(store, []).record(crashed());
    expect(store.pending()).toHaveLength(1);
    plant();
    const posted: unknown[] = [];
    expect(store.reportsOn()).toBe(false);
    await reporter(store, posted).sendWaiting();
    await reporter(store, posted).report(crashed());
    expect(posted).toEqual([]);
  });

  it("applied: off is saved, what was waiting is dropped, the note is gone, and it stays off", async () => {
    const store = new CrashStore(folder, nodeFs);
    reporter(store, []).record(crashed());
    plant();
    expect(store.applyInstallChoice()).toBe("turned-off");
    expect(existsSync(marker())).toBe(false);
    expect(JSON.parse(readFileSync(statePath(), "utf8"))).toMatchObject({ reports: false, pending: [] });
    const posted: unknown[] = [];
    await reporter(new CrashStore(folder, nodeFs), posted).report(crashed());
    expect(posted).toEqual([]);
    // The next start has nothing to apply.
    expect(new CrashStore(folder, nodeFs).applyInstallChoice()).toBe("none");
  });

  it("no note: nothing changes, whether reports are on or off", () => {
    const on = new CrashStore(folder, nodeFs);
    expect(on.applyInstallChoice()).toBe("none");
    expect(on.reportsOn()).toBe(true);
    expect(existsSync(statePath())).toBe(false); // nothing written either
    on.setReportsOn(false);
    expect(on.applyInstallChoice()).toBe("none");
    expect(on.reportsOn()).toBe(false);
  });

  it("off saved but the note can't be removed: kept, still off, and the next start is the same", () => {
    plant();
    const stuck = { ...nodeFs, unlinkSync: () => { throw Object.assign(new Error("EBUSY: resource busy or locked, unlink"), { code: "EBUSY" }); } } as unknown as typeof nodeFs;
    const store = new CrashStore(folder, stuck);
    expect(store.applyInstallChoice()).toBe("kept-off");
    expect(store.reportsOn()).toBe(false);
    expect(new CrashStore(folder, stuck).applyInstallChoice()).toBe("kept-off");
    expect(new CrashStore(folder, nodeFs).applyInstallChoice()).toBe("turned-off");
  });

  it("off can't be saved (a full disk): the note stays and keeps reports off", async () => {
    plant();
    const full = { ...nodeFs, writeFileSync: () => { throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" }); } } as unknown as typeof nodeFs;
    const store = new CrashStore(folder, full);
    expect(store.applyInstallChoice()).toBe("kept-off");
    expect(existsSync(marker())).toBe(true);
    const posted: unknown[] = [];
    await reporter(store, posted).report(crashed());
    expect(posted).toEqual([]);
  });

  it("a note that can't be checked counts as there: off", () => {
    const blind = { ...nodeFs, existsSync: (path: string) => { if (String(path).endsWith(INSTALL_OFF_FILE)) throw new Error("EPERM: operation not permitted"); return nodeFs.existsSync(path); } } as unknown as typeof nodeFs;
    expect(new CrashStore(folder, blind).reportsOn()).toBe(false);
  });

  it("a damaged crash-state.json with the note: off, and the note is applied over it", () => {
    writeFileSync(statePath(), "{not json");
    plant();
    const store = new CrashStore(folder, nodeFs);
    expect(store.applyInstallChoice()).toBe("turned-off");
    expect(store.reportsOn()).toBe(false);
  });
});
