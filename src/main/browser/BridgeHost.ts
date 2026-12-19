// M45e: runs the app's end of the bridge to her browsers (bridge/Bridge.cs `--serve`): starts it, passes its bytes to
// core/browser/browserLinks.ts and back, and starts it again when it ends. It ends by itself when this app does.
import { spawn } from "node:child_process";
import { RestartBudget } from "../../core/recovery.ts";

export interface BridgeProcess {
  write(bytes: Buffer): void;
  onData(listener: (bytes: Buffer) => void): void;
  // Once, whether it ended or never started.
  onEnd(listener: () => void): void;
  kill(): void;
}

export interface BridgeHostDeps {
  // The program, where the browsers find it too: the two ends must be the same file.
  program: string;
  receive(bytes: Buffer): void;
  ended(): void;
  log(line: string): void;
  now(): number;
  start?: (program: string) => BridgeProcess;
}

export const BRIDGE_RESTART_MS = 1_000;

export class BridgeHost {
  private running: BridgeProcess | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly budget = new RestartBudget();

  constructor(private readonly deps: BridgeHostDeps) {}

  start(): void {
    clearTimeout(this.timer);
    if (this.running !== null) return;
    const bridge = (this.deps.start ?? startBridge)(this.deps.program);
    this.running = bridge;
    bridge.onData((bytes) => {
      if (this.running !== bridge) return;
      try {
        this.deps.receive(bytes);
      } catch {
        // Not what the bridge writes. Never the bytes: they can hold a page.
        this.deps.log("[browser] the bridge said something that can't be read");
        bridge.kill();
      }
    });
    bridge.onEnd(() => {
      if (this.running !== bridge) return;
      this.running = null;
      this.deps.ended();
      const again = this.budget.take(this.deps.now());
      this.deps.log(`[browser] the bridge ended${again ? "; starting it again" : ", too often to start it again"}`);
      if (again) this.timer = setTimeout(() => this.start(), BRIDGE_RESTART_MS);
    });
  }

  write(bytes: Buffer): void {
    this.running?.write(bytes);
  }

  stop(): void {
    clearTimeout(this.timer);
    const bridge = this.running;
    this.running = null;
    if (bridge === null) return;
    bridge.kill();
    this.deps.ended();
  }
}

function startBridge(program: string): BridgeProcess {
  const child = spawn(program, ["--serve"], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  // Its exit says it: a write to one that is gone must not be an error of the app's.
  child.stdin.on("error", () => undefined);
  return {
    write: (bytes) => void child.stdin.write(bytes),
    onData: (listener) => void child.stdout.on("data", listener),
    onEnd: (listener) => {
      let told = false;
      const end = (): void => {
        if (!told) listener();
        told = true;
      };
      child.on("exit", end);
      child.on("error", end);
    },
    kill: () => void child.kill(),
  };
}
