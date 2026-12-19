// M45e: the bridge program itself (bridge/Bridge.cs), built with Windows' own compiler and run from a temporary folder. What
// it lets in and what it passes on can only be seen on the real thing: which program is at the other end of a pipe is
// Windows' answer. This test plays both the browser (it starts the relay) and the app (it starts `--serve`).
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { FRAME, FrameReader, frameOf } from "../../src/core/browser/bridgeFrames.ts";
// @ts-expect-error a plain script: `npm run build` runs it with node
import { buildBridge, extensionId } from "../../scripts/build-bridge.mjs";

const ORIGIN = `chrome-extension://${(extensionId as () => string)()}/`;
const PIPES = "\\\\.\\pipe\\";
const running: ChildProcessWithoutNullStreams[] = [];
let exe = "";

beforeAll(() => {
  if (process.platform !== "win32") return;
  exe = join(mkdtempSync(join(tmpdir(), "va-bridge-")), "voice-agent-bridge.exe");
  copyFileSync((buildBridge as () => string)(), exe);
}, 60_000);
const ended = (child: ChildProcessWithoutNullStreams): Promise<number | null> =>
  child.exitCode !== null || child.signalCode !== null ? Promise.resolve(child.exitCode) : new Promise((resolve) => child.once("exit", resolve));
afterEach(async () => {
  for (const child of running) child.kill();
  await Promise.all(running.splice(0).map(ended));
});
afterAll(() => {
  if (exe !== "") rmSync(dirname(exe), { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const names = (): string[] => readdirSync(PIPES).filter((name) => name.startsWith("voice-agent-browser-"));
const until = (check: () => void): Promise<void> => vi.waitFor(check, { timeout: 15_000, interval: 20 });

// The app's end.
function serve() {
  const child = spawn(exe, ["--serve"]);
  running.push(child);
  const got: { connection: number; kind: number; body: string }[] = [];
  const reader = new FrameReader();
  child.stdout.on("data", (bytes: Buffer) => {
    for (const { connection, kind, body } of reader.push(bytes)) got.push({ connection, kind, body: body.toString() });
  });
  const say = (connection: number, kind: number, body: string): void => void child.stdin.write(frameOf(connection, kind, body));
  const has = (kind: number): (typeof got)[number] | undefined => got.find((frame) => frame.kind === kind);
  return { child, got, say, has, ready: () => until(() => expect(has(FRAME.ready)).toBeDefined()) };
}

// A browser's end: it starts the relay, itself or through cmd.exe as some browsers do.
function browser(args: string[] = [ORIGIN], through: "itself" | "cmd" = "itself") {
  const child = through === "itself" ? spawn(exe, args) : spawn("cmd.exe", ["/d", "/c", exe, ...args], { windowsHide: true });
  running.push(child);
  const got: unknown[] = [];
  let held = Buffer.alloc(0);
  child.stdout.on("data", (bytes: Buffer) => {
    held = Buffer.concat([held, bytes]);
    while (held.length >= 4 && held.length >= 4 + held.readUInt32LE(0)) {
      const end = 4 + held.readUInt32LE(0);
      got.push(JSON.parse(held.subarray(4, end).toString()));
      held = held.subarray(end);
    }
  });
  const post = (message: unknown): void => {
    const body = Buffer.from(JSON.stringify(message));
    const head = Buffer.alloc(4);
    head.writeUInt32LE(body.length, 0);
    child.stdin.write(Buffer.concat([head, body]));
  };
  return { child, got, post };
}

describe.skipIf(process.platform !== "win32")("the bridge program", { timeout: 60_000 }, () => {
  it.each(["itself", "cmd"] as const)("says which program started the relay (by %s), and passes whole messages both ways", async (through) => {
    const app = serve();
    const hers = browser([ORIGIN, "--parent-window=0"], through);
    await until(() => expect([hers.got, app.has(FRAME.opened)]).toEqual([[{ app: "here" }], expect.anything()]));
    const { connection, body } = app.has(FRAME.opened)!;
    const { pid, program } = JSON.parse(body) as { pid: number; program: string };
    expect([pid, program.toLowerCase()]).toEqual([process.pid, process.execPath.toLowerCase()]);
    const page = { text: "é".repeat(3_000_000) };
    hers.post({ event: "hello" });
    hers.post(page);
    await until(() => expect(app.got.filter(({ kind }) => kind === FRAME.message).length).toBe(2));
    expect(app.got.at(-1)).toEqual({ connection, kind: FRAME.message, body: JSON.stringify(page) });
    app.say(connection, FRAME.message, JSON.stringify({ do: "x".repeat(1024 * 1024) }));
    app.say(connection + 1, FRAME.message, JSON.stringify({ do: "another's" }));
    app.say(connection, FRAME.message, JSON.stringify({ do: "tabs" }));
    // One longer than a browser takes is dropped, and the next one still arrives.
    await until(() => expect(hers.got).toEqual([{ app: "here" }, { do: "tabs" }]));
    hers.child.stdin.end();
    await until(() => expect(app.got.at(-1)).toEqual({ connection, kind: FRAME.closed, body: "" }));
  });

  it("another program on the pipe is let go, and the app is told of nothing", async () => {
    const before = names();
    const app = serve();
    await app.ready();
    await until(() => expect(names().length).toBeGreaterThan(before.length));
    const name = names().find((entry) => !before.includes(entry))!;
    const other = connect(PIPES + name);
    other.on("error", () => undefined);
    other.write(Buffer.from([2, 0, 0, 0, 0x7b, 0x7d]));
    await new Promise((resolve) => other.once("close", resolve));
    expect(app.got.map(({ kind }) => kind)).toEqual([FRAME.ready]);
    // A real one still gets through.
    const hers = browser();
    await until(() => expect(hers.got).toEqual([{ app: "here" }]));
  });

  it("another program that takes the pipe's name gets nothing from a browser", async () => {
    const before = names();
    const app = serve();
    await app.ready();
    await until(() => expect(names().length).toBeGreaterThan(before.length));
    const name = names().find((entry) => !before.includes(entry))!;
    app.child.kill();
    await until(() => expect(names()).not.toContain(name));
    const heard: Buffer[] = [];
    let visits = 0;
    const impostor = createServer((socket) => {
      visits += 1;
      socket.on("data", (bytes) => heard.push(bytes));
      socket.on("error", () => undefined);
      socket.write(Buffer.from([2, 0, 0, 0, 0x7b, 0x7d]));
    });
    await new Promise<void>((resolve) => impostor.listen(PIPES + name, resolve));
    const hers = browser();
    hers.post({ event: "hello" });
    // It looks, sees that it isn't the app, and looks again.
    await until(() => expect(visits).toBeGreaterThan(1));
    expect([heard.length, hers.got]).toEqual([0, []]);
    await new Promise((resolve) => impostor.close(resolve));
  });

  it("starts for our extension and no other", async () => {
    for (const args of [["chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/"], [ORIGIN.slice(0, -1)], []]) {
      expect(await ended(browser(args).child)).toBe(2);
    }
  });

  it("tells the browser when the app goes and comes back, and one app at a time has the browsers", async () => {
    const first = serve();
    const hers = browser();
    await until(() => expect(hers.got).toEqual([{ app: "here" }]));
    const second = serve();
    await until(() => expect(second.got.map(({ kind }) => kind)).toEqual([FRAME.busy]));
    // The app went, however it went: its end of the bridge ends with its stdin.
    first.child.stdin.end();
    await ended(first.child);
    await until(() => expect(hers.got).toEqual([{ app: "here" }, { app: "gone" }, { app: "here" }]));
    await until(() => expect(second.got.map(({ kind }) => kind)).toEqual([FRAME.busy, FRAME.ready, FRAME.opened]));
    second.say(second.has(FRAME.opened)!.connection, FRAME.closed, "");
    await until(() => expect(hers.got.length).toBeGreaterThanOrEqual(4));
  });

  it("asked to leave, a waiting relay ends", async () => {
    const hers = browser();
    const leave = join(dirname(exe), "leave");
    writeFileSync(leave, "");
    expect(await ended(hers.child)).toBe(0);
    rmSync(leave);
  });
});
