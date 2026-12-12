import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { KeySample } from "../src/core/holdToTalk.ts";
import { keyHostScript, parseKeyLine, watchCommand, WindowsKeyWatcher, type KeyHost } from "../src/main/shell/WindowsKeyWatcher.ts";

// M41d. The key watcher's own rules: its protocol, its watch ids, its failures. The host is a fake
// that answers ASYNCHRONOUSLY, as a real process does. Its real script ran through this class in
// scripts/key-watcher-recon.ts (ready in about 1.5 s, the first reading at once).

// The script is written for real; a folder of the test's own takes it.
const DIR = mkdtempSync(join(tmpdir(), "va-keys-test-"));
const scriptDir = (): string => DIR;

class FakeHost implements KeyHost {
  written: string[] = [];
  killed = false;
  private data: ((chunk: string) => void) | null = null;
  private exit: (() => void) | null = null;
  private error: ((error: Error) => void) | null = null;

  write(line: string): void {
    this.written.push(line);
  }
  onData(listener: (chunk: string) => void): void {
    this.data = listener;
  }
  onExit(listener: () => void): void {
    this.exit = listener;
  }
  onError(listener: (error: Error) => void): void {
    this.error = listener;
  }
  kill(): void {
    this.killed = true;
  }
  // Later, as a real pipe delivers it.
  send(text: string): Promise<void> {
    return new Promise((resolve) =>
      setTimeout(() => {
        this.data?.(text);
        resolve();
      }, 5),
    );
  }
  exitNow(): void {
    this.exit?.();
  }
  errorNow(message: string): void {
    this.error?.(new Error(message));
  }
}

async function started() {
  const host = new FakeHost();
  const watcher = new WindowsKeyWatcher({ spawnHost: () => host, scriptDir, startupTimeoutMs: 1000 });
  const ready = watcher.prepare();
  expect(watcher.isReady()).toBe(false);
  await host.send("READY\n");
  await ready;
  return { host, watcher };
}

describe("the key watcher's lines (M41d)", () => {
  it("only a well-formed SAMPLE is a sample", () => {
    expect(parseKeyLine("SAMPLE 3 1 2\r")).toEqual({ type: "sample", id: 3, sample: { first: true, down: 2 } });
    expect(parseKeyLine("READY")).toEqual({ type: "ready" });
    for (const line of ["SAMPLE 1 2", "SAMPLE x 0 0", "SAMPLE 1 2 3 4", "WATCHING", "ERR unknown-command", "SAMPLE 1 0 -1"]) {
      expect(parseKeyLine(line).type).toBe("other");
    }
  });

  it("WATCH carries the id, the poll and the keys; nothing it cannot send", () => {
    expect(watchCommand(4, [0x12, 0x20], 20)).toBe("WATCH 4 20 18,32");
    expect(watchCommand(1, [], 20)).toBeNull();
    expect(watchCommand(1, [0], 20)).toBeNull();
    expect(watchCommand(1, [255], 20)).toBeNull();
    expect(watchCommand(1, [1.5], 20)).toBeNull();
    expect(watchCommand(1, [1, 2, 3, 4, 5, 6, 7, 8, 9], 20)).toBeNull();
  });

  it("the host script only reads key state: it never sends a key or a message", () => {
    const script = keyHostScript();
    expect(script).toContain("GetAsyncKeyState");
    expect(script).toContain("0x8000");
    expect(script).not.toMatch(/SendInput|keybd_event|PostMessage|SendMessage|SetWindowsHookEx/);
  });
});

describe("the key watcher (M41d)", () => {
  it("ready only after READY; a watch is sent with a fresh id; its samples come through", async () => {
    const { host, watcher } = await started();
    expect(watcher.isReady()).toBe(true);
    const seen: KeySample[] = [];
    watcher.watch([0x12, 0x20], (sample) => seen.push(sample));
    expect(host.written).toEqual(["WATCH 1 20 18,32"]);
    await host.send("WATCHING\nSAMPLE 1 1 3\nSAMPLE 1 0 1\n");
    expect(seen).toEqual([
      { first: true, down: 3 },
      { first: false, down: 1 },
    ]);
  });

  it("a sample from a stopped or replaced watch is dropped, even when it arrives after the next one began", async () => {
    const { host, watcher } = await started();
    const first: KeySample[] = [];
    const second: KeySample[] = [];
    watcher.watch([0x12, 0x20], (sample) => first.push(sample));
    watcher.stop();
    watcher.watch([0x11, 0x4d], (sample) => second.push(sample));
    const latest = host.written.at(-1) ?? "";
    expect(latest).toMatch(/^WATCH \d+ 20 17,77$/);
    const latestId = Number(latest.split(" ")[1]);
    // The first watch's last reading, still in the pipe.
    await host.send("SAMPLE 1 0 0\n");
    await host.send(`SAMPLE ${latestId} 1 3\n`);
    expect(first).toEqual([]);
    expect(second).toEqual([{ first: true, down: 3 }]);
  });

  it("not ready: a watch writes nothing", () => {
    const host = new FakeHost();
    const watcher = new WindowsKeyWatcher({ spawnHost: () => host, scriptDir });
    void watcher.prepare().catch(() => undefined);
    watcher.watch([0x12], () => undefined);
    expect(host.written).toEqual([]);
  });

  it("an exit before READY rejects prepare; nothing is reported to the listeners", async () => {
    const host = new FakeHost();
    const watcher = new WindowsKeyWatcher({ spawnHost: () => host, scriptDir });
    const reasons: string[] = [];
    watcher.onFailure((reason) => reasons.push(reason));
    const ready = watcher.prepare();
    host.exitNow();
    await expect(ready).rejects.toThrow("The key watcher did not start: it exited");
    expect(reasons).toEqual([]);
    expect(watcher.isReady()).toBe(false);
  });

  it("a failure after READY is told once, and it is no longer ready", async () => {
    const { host, watcher } = await started();
    const reasons: string[] = [];
    watcher.onFailure((reason) => reasons.push(reason));
    host.errorNow("pipe broke");
    host.exitNow();
    expect(reasons).toEqual(["it failed: pipe broke"]);
    expect(watcher.isReady()).toBe(false);
  });

  it("no READY in time: rejected, and the host killed", async () => {
    const host = new FakeHost();
    const watcher = new WindowsKeyWatcher({ spawnHost: () => host, scriptDir, startupTimeoutMs: 20 });
    await expect(watcher.prepare()).rejects.toThrow("did not start in time");
    expect(host.killed).toBe(true);
  });

  it("dispose sends QUIT and kills it; nothing is watched after", async () => {
    const { host, watcher } = await started();
    watcher.dispose();
    expect(host.written).toEqual(["QUIT"]);
    expect(host.killed).toBe(true);
    watcher.watch([0x12], () => undefined);
    expect(host.written).toEqual(["QUIT"]);
  });
});
