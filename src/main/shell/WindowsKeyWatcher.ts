import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { KeySample, KeyWatch } from "../../core/holdToTalk.ts";

// The real KeyWatch (M41d): a PERSISTENT PowerShell host, the same shape as WindowsPointerWatcher
// (the script written to a file and run with `-File`, `Add-Type` compiled once, one line per
// message), polling GetAsyncKeyState for the keys it is told to watch.
//
// BUILT THE WAY THE RECON MEASURED (scripts/key-hold-recon.cjs, her run 2026-12-12):
//   * GetAsyncKeyState's high bit, polled every 20 ms, saw every release, 6 of 6, while
//     RegisterHotKey owned the combination.
//   * Start-up is about 1.5 s, so it is prepared when the app starts, not at the press.
//
// It READS ONLY: it sends no keys, and it reads only the keys of the hotkey being held, only
// while a press is tracked. What else is typed is never read.
//
// It decides nothing: tap or hold, let go or not, is core/holdToTalk.ts.
//
// Protocol:
//   WATCH <id> <ms> <vk,vk,...> -> "WATCHING"  start polling those keys; the first read is sent
//                                              at once, marked first
//   STOP                        -> "STOPPED"   stop polling; the thread is joined
//   QUIT                                       exit
//   (async)                     -> "SAMPLE <id> <first 0|1> <down mask>"
//                                              for the first read, then whenever the mask changes
//
// THE ID: a reading still on its way from an earlier watch must never be credited to the next
// press (its last "all up" would let go of a hold that has only just begun). Only a sample
// carrying the current watch's id is passed on.

export const KEY_POLL_MS = 20;
const STARTUP_TIMEOUT_MS = 10_000;

export type KeyLine = { type: "ready" } | { type: "sample"; id: number; sample: KeySample } | { type: "other"; line: string };

// Only a well-formed SAMPLE is a sample: a garbled line can never let go of a hold.
export function parseKeyLine(raw: string): KeyLine {
  const line = raw.trim();
  if (line === "READY") return { type: "ready" };
  const match = /^SAMPLE (\d+) ([01]) (\d+)$/.exec(line);
  if (match) return { type: "sample", id: Number(match[1]), sample: { first: match[2] === "1", down: Number(match[3]) } };
  return { type: "other", line };
}

// A WATCH line, or null for keys that cannot be sent: only 1 to 8 codes, each 1 to 254.
export function watchCommand(id: number, keys: readonly number[], pollMs: number): string | null {
  if (keys.length === 0 || keys.length > 8) return null;
  if (!keys.every((key) => Number.isInteger(key) && key >= 1 && key <= 254)) return null;
  return `WATCH ${id} ${pollMs} ${keys.join(",")}`;
}

export function keyHostScript(): string {
  return `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Threading;

public static class VoiceAgentKeys {
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);

  static Thread worker;
  static volatile bool running;
  static int interval;
  static int id;
  static int[] keys = new int[0];

  public static void Start(int watchId, int ms, int[] vks) {
    Stop();
    id = watchId;
    interval = ms;
    keys = vks;
    running = true;
    worker = new Thread(Loop);
    worker.IsBackground = true;
    worker.Start();
  }

  public static void Stop() {
    running = false;
    if (worker != null) { worker.Join(); worker = null; }
  }

  // A SAMPLER, deciding nothing: which of the watched keys are down (the high bit), as a mask.
  // The first read is always sent; after it, only a change.
  static void Loop() {
    bool first = true;
    int prev = -1;
    while (running) {
      if (!first) {
        Thread.Sleep(interval);
        if (!running) break;
      }
      int down = 0;
      for (int i = 0; i < keys.Length; i++) {
        if ((GetAsyncKeyState(keys[i]) & 0x8000) != 0) down |= 1 << i;
      }
      if (first || down != prev) {
        Console.Out.WriteLine("SAMPLE " + id + " " + (first ? 1 : 0) + " " + down);
      }
      prev = down;
      first = false;
    }
  }
}
'@
[Console]::Out.WriteLine("READY")
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if ($line -eq "QUIT") { [VoiceAgentKeys]::Stop(); break }
  if ($line.StartsWith("WATCH ")) {
    $parts = $line.Split(" ")
    $vks = [int[]]($parts[3].Split(","))
    [VoiceAgentKeys]::Start([int]$parts[1], [int]$parts[2], $vks)
    [Console]::Out.WriteLine("WATCHING")
  } elseif ($line -eq "STOP") {
    [VoiceAgentKeys]::Stop()
    [Console]::Out.WriteLine("STOPPED")
  } else {
    [Console]::Out.WriteLine("ERR unknown-command")
  }
}
`;
}

export interface KeyHost {
  write(line: string): void;
  onData(listener: (chunk: string) => void): void;
  onExit(listener: () => void): void;
  onError(listener: (error: Error) => void): void;
  kill(): void;
}

export interface WindowsKeyWatcherOptions {
  spawnHost?: (scriptPath: string) => KeyHost;
  scriptDir?: () => string;
  startupTimeoutMs?: number;
  pollMs?: number;
}

function spawnPowerShell(scriptPath: string): KeyHost {
  const child = spawn(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptPath],
    { stdio: "pipe", windowsHide: true },
  );
  child.stdout.setEncoding("utf8");
  child.stderr.on("data", () => {
    // Diagnostic only; a failure surfaces as a missing READY or an exit.
  });
  // A write to a host that has exited (dispose writes QUIT, then kills) fails with EPIPE. With
  // no listener that error is thrown and takes the process down: found by
  // scripts/key-watcher-recon.ts on its first run. The exit itself is reported by onExit.
  child.stdin.on("error", () => {});
  return {
    write: (line) => void child.stdin.write(`${line}\n`),
    onData: (listener) => void child.stdout.on("data", listener),
    onExit: (listener) => void child.on("exit", listener),
    onError: (listener) => void child.on("error", listener),
    kill: () => void child.kill(),
  };
}

export class WindowsKeyWatcher implements KeyWatch {
  private host: KeyHost | null = null;
  private ready: Promise<void> | null = null;
  private started = false;
  private dead = false;
  private dir: string | null = null;
  private onSample: ((sample: KeySample) => void) | null = null;
  // The current watch's id; a sample with any other is from a watch that has ended.
  private watchId = 0;
  private readonly failureListeners: ((reason: string) => void)[] = [];
  private buffer = "";

  constructor(private readonly options: WindowsKeyWatcherOptions = {}) {}

  prepare(): Promise<void> {
    if (this.ready !== null) return this.ready;
    this.ready = new Promise<void>((resolve, reject) => {
      let host: KeyHost;
      try {
        this.dir = (this.options.scriptDir ?? (() => mkdtempSync(join(tmpdir(), "va-keys-"))))();
        const scriptPath = join(this.dir, "keys.ps1");
        writeFileSync(scriptPath, keyHostScript(), "utf8");
        host = (this.options.spawnHost ?? spawnPowerShell)(scriptPath);
      } catch (error) {
        this.cleanup();
        reject(new Error(`The key watcher could not start: ${error instanceof Error ? error.message : String(error)}`));
        return;
      }
      this.host = host;
      const timer = setTimeout(() => {
        if (this.started) return;
        this.dead = true;
        host.kill();
        reject(new Error("The key watcher did not start in time."));
      }, this.options.startupTimeoutMs ?? STARTUP_TIMEOUT_MS);

      host.onData((chunk) => {
        this.buffer += chunk;
        let at: number;
        while ((at = this.buffer.indexOf("\n")) >= 0) {
          const parsed = parseKeyLine(this.buffer.slice(0, at));
          this.buffer = this.buffer.slice(at + 1);
          if (parsed.type === "ready" && !this.started) {
            this.started = true;
            clearTimeout(timer);
            resolve();
          } else if (parsed.type === "sample") {
            // Only the current watch's: a reading sent before STOP belongs to a press that ended.
            if (parsed.id === this.watchId) this.onSample?.(parsed.sample);
          }
        }
      });
      host.onError((error) => {
        clearTimeout(timer);
        this.fail(`it failed: ${error.message}`, reject);
      });
      host.onExit(() => {
        clearTimeout(timer);
        this.fail("it exited", reject);
      });
    });
    return this.ready;
  }

  isReady(): boolean {
    return this.started && !this.dead && this.host !== null;
  }

  watch(keys: readonly number[], onSample: (sample: KeySample) => void): void {
    if (!this.isReady() || this.host === null) return;
    const command = watchCommand(this.watchId + 1, keys, this.options.pollMs ?? KEY_POLL_MS);
    if (command === null) return;
    this.watchId += 1;
    this.onSample = onSample;
    this.host.write(command);
  }

  stop(): void {
    this.onSample = null;
    // Nothing from the watch that is stopping may reach a later one.
    this.watchId += 1;
    if (!this.isReady() || this.host === null) return;
    this.host.write("STOP");
  }

  onFailure(listener: (reason: string) => void): void {
    this.failureListeners.push(listener);
  }

  dispose(): void {
    this.onSample = null;
    if (this.host !== null && !this.dead) {
      this.dead = true;
      this.host.write("QUIT");
      this.host.kill();
    }
    this.host = null;
    this.cleanup();
  }

  private fail(reason: string, reject: (error: Error) => void): void {
    const wasStarted = this.started;
    const alreadyDead = this.dead;
    this.dead = true;
    this.onSample = null;
    this.cleanup();
    if (!wasStarted) {
      reject(new Error(`The key watcher did not start: ${reason}`));
      return;
    }
    if (!alreadyDead) for (const listener of this.failureListeners) listener(reason);
  }

  private cleanup(): void {
    const dir = this.dir;
    this.dir = null;
    if (dir === null || this.options.scriptDir !== undefined) return;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // The OS clears %TEMP% eventually.
    }
  }
}
