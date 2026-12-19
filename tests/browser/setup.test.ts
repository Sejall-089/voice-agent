// M45e: adding the extension to this PC and taking it away again (BrowserSetup, on real files in a temporary folder, with a
// made-up reg.exe), the bridge program's comings and goings (BridgeHost), and what Settings says (Browsers).
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FRAME, frameOf } from "../../src/core/browser/bridgeFrames.ts";
import { BridgeHost, BRIDGE_RESTART_MS, type BridgeProcess } from "../../src/main/browser/BridgeHost.ts";
import { Browsers, ADD_FAILED, REMOVED, REMOVE_FAILED } from "../../src/main/browser/Browsers.ts";
import { BrowserSetup, comesWith, extensionIdOf, HOST_KEYS, HOST_NAME } from "../../src/main/browser/BrowserSetup.ts";

const BRAVE = "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe";
let home = "";
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "va-browser-"));
  mkdirSync(join(home, "comes", "extension"), { recursive: true });
  writeFileSync(join(home, "comes", "extension", "manifest.json"), readFileSync("extension/manifest.json"));
  writeFileSync(join(home, "comes", "extension", "agent.js"), "one");
  writeFileSync(join(home, "comes", "bridge.exe"), "bridge one");
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(home, { recursive: true, force: true });
});

function setupIn(over: { regFails?: (args: readonly string[]) => boolean; sleep?: (ms: number) => Promise<void> } = {}) {
  const registry = new Map<string, string>();
  const folder = join(home, "data", "browser");
  const waits: boolean[] = [];
  const setup = new BrowserSetup({
    extension: join(home, "comes", "extension"),
    bridge: join(home, "comes", "bridge.exe"),
    folder,
    reg: async (args) => {
      await new Promise((resolve) => setImmediate(resolve));
      if (over.regFails?.(args) === true) throw new Error("reg.exe failed");
      if (args[0] === "add") registry.set(args[1]!, args[args.indexOf("/d") + 1]!);
      else if (!registry.delete(args[1]!)) throw new Error("reg.exe failed");
    },
    sleep: over.sleep ?? (async () => void waits.push(existsSync(join(folder, "leave")))),
  });
  return { setup, registry, folder, waits };
}

describe("adding it to this PC", () => {
  it("copies the extension and the bridge, and tells Chrome and Edge where the bridge is, for our extension only", async () => {
    const { setup, registry, folder } = setupIn();
    expect(setup.isOn()).toBe(false);
    await setup.turnOn();
    expect(setup.isOn()).toBe(true);
    expect(readFileSync(join(setup.extension, "agent.js"), "utf8")).toBe("one");
    expect(readFileSync(setup.program, "utf8")).toBe("bridge one");
    expect([...registry]).toEqual(HOST_KEYS.map((key) => [key, join(folder, "host.json")]));
    const { key } = JSON.parse(readFileSync("extension/manifest.json", "utf8")) as { key: string };
    expect(JSON.parse(readFileSync(join(folder, "host.json"), "utf8"))).toEqual({
      name: HOST_NAME, description: "Voice Agent", path: setup.program, type: "stdio", allowed_origins: [`chrome-extension://${extensionIdOf(key)}/`],
    });
  });

  it("in an install both come from beside the app's files, where electron-builder puts them", () => {
    const app = { resources: "C:\\VA\\resources", appPath: "C:\\VA\\resources\\app.asar" };
    expect(comesWith({ ...app, packaged: true })).toEqual({ extension: "C:\\VA\\resources\\browser\\extension", bridge: "C:\\VA\\resources\\browser\\voice-agent-bridge.exe" });
    expect(comesWith({ resources: "", appPath: "C:\\repo", packaged: false })).toEqual({ extension: "C:\\repo\\extension", bridge: "C:\\repo\\out\\bridge\\voice-agent-bridge.exe" });
    expect(readFileSync("electron-builder.yml", "utf8")).toMatch(/- from: extension\s+to: browser\/extension/);
  });

  it("the extension's id is the one Chrome gave it", () => {
    // Seen on Chrome 159 (2026-12-19). A changed key would be a new extension to every browser that has this one.
    const { key } = JSON.parse(readFileSync("extension/manifest.json", "utf8")) as { key: string };
    expect(extensionIdOf(key)).toBe("bmdhpagaehflajkgcdapiojobgkejjgb");
  });

  it("the bridge and the background script call the host by the same name", () => {
    expect(readFileSync("extension/background.js", "utf8")).toContain(`"${HOST_NAME}"`);
  });

  it("a newer app's files replace the old ones, with the browsers' bridges asked to let go first", async () => {
    const { setup, folder } = setupIn();
    await setup.turnOn();
    writeFileSync(join(home, "comes", "extension", "agent.js"), "two");
    writeFileSync(join(home, "comes", "bridge.exe"), "bridge two");
    await setup.turnOn();
    expect([readFileSync(join(setup.extension, "agent.js"), "utf8"), readFileSync(setup.program, "utf8")]).toEqual(["two", "bridge two"]);
    expect(existsSync(join(folder, "leave"))).toBe(false);
  });

  it("a bridge that is in use is waited for, then given up on, and never left asking them to leave", async () => {
    const { setup, folder, waits } = setupIn();
    await setup.turnOn();
    // A file that can be read and not written, as a running program is.
    chmodSync(setup.program, 0o444);
    writeFileSync(join(home, "comes", "bridge.exe"), "bridge two");
    await expect(setup.turnOn()).rejects.toThrow();
    expect(waits.length).toBeGreaterThan(10);
    expect(waits.every((asked) => asked)).toBe(true);
    expect(existsSync(join(folder, "leave"))).toBe(false);
    chmodSync(setup.program, 0o666);
  });

  it("is not on when Windows could not be told", async () => {
    const { setup } = setupIn({ regFails: (args) => args[1]!.includes("Edge") });
    await expect(setup.turnOn()).rejects.toThrow();
    expect(setup.isOn()).toBe(false);
  });
});

describe("removing it", () => {
  it("takes the keys and the folder away, and can be repeated", async () => {
    const { setup, registry, folder } = setupIn();
    await setup.turnOn();
    await setup.turnOff();
    expect([registry.size, existsSync(folder), setup.isOn()]).toEqual([0, false, false]);
    await setup.turnOff();
  });

  // build/installer.nsh does the same when the app is uninstalled.
  it("the uninstaller names the same keys, folder and files, and only takes what is this app's", () => {
    const nsh = readFileSync("build/installer.nsh", "utf8");
    for (const key of HOST_KEYS) expect(nsh).toContain(`DeleteRegKey HKCU "${key.replace("HKCU\\", "")}"`);
    for (const key of HOST_KEYS) expect(nsh).toContain(`ReadRegStr $R9 HKCU "${key.replace("HKCU\\", "")}" ""`);
    expect(nsh).toContain('RMDir /r "$APPDATA\\${APP_PACKAGE_NAME}\\browser"');
    expect(nsh).toContain('FileOpen $R9 "$APPDATA\\${APP_PACKAGE_NAME}\\browser\\leave" w');
    const uninstall = nsh.slice(nsh.indexOf("!macro customUnInstall"), nsh.indexOf("!macroend"));
    expect(uninstall.indexOf("DeleteRegKey")).toBeGreaterThan(uninstall.indexOf("${ifNot} ${isUpdated}"));
    expect(readFileSync("electron-builder.yml", "utf8")).toContain("to: browser/voice-agent-bridge.exe");
  });
});

class FakeBridge implements BridgeProcess {
  readonly written: Buffer[] = [];
  killed = false;
  data: (bytes: Buffer) => void = () => undefined;
  private end: () => void = () => undefined;
  write = (bytes: Buffer): void => void this.written.push(bytes);
  onData = (listener: (bytes: Buffer) => void): void => void (this.data = listener);
  onEnd = (listener: () => void): void => void (this.end = listener);
  // As a real process: its end comes after the kill, not in it.
  kill = (): void => {
    this.killed = true;
    setTimeout(() => this.end(), 1);
  };
  crash = (): void => this.end();
}

describe("the bridge program", () => {
  function host() {
    vi.useFakeTimers();
    const started: FakeBridge[] = [];
    const got: string[] = [];
    let ends = 0;
    const lines: string[] = [];
    const bridge = new BridgeHost({
      program: "bridge.exe",
      receive: (bytes) => {
        if (bytes.toString() === "nonsense") throw new Error("not a frame");
        got.push(bytes.toString());
      },
      ended: () => void (ends += 1),
      log: (line) => void lines.push(line),
      now: () => Date.now(),
      start: () => {
        const next = new FakeBridge();
        started.push(next);
        return next;
      },
    });
    return { bridge, started, got, lines, ends: () => ends };
  }

  it("is started once, and carries bytes both ways", () => {
    const { bridge, started, got } = host();
    bridge.start();
    bridge.start();
    expect(started.length).toBe(1);
    started[0]!.data(Buffer.from("hello"));
    bridge.write(Buffer.from("back"));
    expect([got, started[0]!.written.map(String)]).toEqual([["hello"], ["back"]]);
  });

  it("is started again when it ends by itself, three times at most", async () => {
    const { bridge, started, lines, ends } = host();
    bridge.start();
    for (let time = 1; time <= 4; time += 1) {
      started.at(-1)!.crash();
      await vi.advanceTimersByTimeAsync(BRIDGE_RESTART_MS);
    }
    expect([started.length, ends()]).toEqual([4, 4]);
    expect(lines.at(-1)).toContain("too often");
  });

  it("stopped, it stays stopped, and every connection is over at once", async () => {
    const { bridge, started, ends, got } = host();
    bridge.start();
    bridge.stop();
    expect([started[0]!.killed, ends()]).toEqual([true, 1]);
    await vi.advanceTimersByTimeAsync(BRIDGE_RESTART_MS * 2);
    expect([started.length, ends()]).toEqual([1, 1]);
    bridge.start();
    // The old one's last words are not the new one's.
    started[0]!.data(Buffer.from("late"));
    expect([started.length, got]).toEqual([2, []]);
  });

  it("one that says what can't be read is ended, and its words aren't logged", async () => {
    const { bridge, started, lines } = host();
    bridge.start();
    started[0]!.data(Buffer.from("nonsense"));
    expect(started[0]!.killed).toBe(true);
    await vi.advanceTimersByTimeAsync(BRIDGE_RESTART_MS + 5);
    expect(started.length).toBe(2);
    expect(lines.join()).not.toContain("nonsense");
  });
});

describe("what Settings shows and does", () => {
  function browsers(over: { on?: boolean; fails?: boolean } = {}) {
    let on = over.on ?? false;
    const calls: string[] = [];
    const started: FakeBridge[] = [];
    const act = (name: string, after: boolean) => async (): Promise<void> => {
      calls.push(`${name}, the bridge ${started.length > 0 && !started.at(-1)!.killed ? "running" : "stopped"}`);
      await new Promise((resolve) => setImmediate(resolve));
      if (over.fails === true) throw new Error("no");
      on = after;
    };
    const it = new Browsers({
      setup: { isOn: () => on, turnOn: act("on", true), turnOff: act("off", false), program: "C:\\data\\bridge.exe", extension: "C:\\data\\extension" },
      version: "1.0.0", folders: ["C:\\Program Files"], exists: (path) => path === BRAVE, log: () => undefined, now: () => 0,
      start: () => {
        const next = new FakeBridge();
        started.push(next);
        return next;
      },
    });
    return { it, calls, started };
  }

  it("nothing is written and nothing runs until she adds it", async () => {
    const { it, calls, started } = browsers();
    await it.start();
    expect([calls, started.length]).toEqual([[], 0]);
    expect(it.view()).toEqual({ on: false, folder: "C:\\data\\extension", browsers: [{ id: "brave", name: "Brave", extensions: "brave://extensions", state: "none" }] });
  });

  it("at the next start it is brought up to date before the bridge runs; a copy that can't be is still used", async () => {
    for (const fails of [false, true]) {
      const { it, calls, started } = browsers({ on: true, fails });
      await it.start();
      expect([calls, started.length]).toEqual([["on, the bridge stopped"], 1]);
      it.dispose();
      expect(started[0]!.killed).toBe(true);
    }
  });

  it("adding starts the bridge; a browser that connects is said, one that isn't in the usual place too", async () => {
    const { it, started } = browsers();
    expect(await it.add()).toMatchObject({ sentence: null, view: { on: true } });
    const { data } = started[0]!;
    data(frameOf(1, FRAME.opened, JSON.stringify({ pid: 5, program: BRAVE })));
    data(frameOf(1, FRAME.message, JSON.stringify({ event: "hello", protocol: 1, version: "1.0.0" })));
    data(frameOf(2, FRAME.opened, JSON.stringify({ pid: 6, program: "D:\\Portable\\msedge.exe" })));
    data(frameOf(2, FRAME.message, JSON.stringify({ event: "hello", protocol: 1, version: "0.9.0" })));
    expect(it.view().browsers.map(({ name, state }) => [name, state])).toEqual([["Brave", "connected"], ["Edge", "old"]]);
    // Added again: the bridge is out of the way while the files are put in place.
    const again = await it.add();
    expect([started[0]!.killed, started.length, again.view.browsers.map(({ state }) => state)]).toEqual([true, 2, ["none"]]);
  });

  it("removing stops the bridge first, and says what is left for her to do", async () => {
    const { it, calls, started } = browsers({ on: true });
    await it.start();
    expect(await it.remove()).toMatchObject({ sentence: REMOVED, view: { on: false } });
    expect([calls.at(-1), started.length]).toEqual(["off, the bridge stopped", 1]);
  });

  it("a failure says so, and an add that failed starts nothing", async () => {
    const { it, started } = browsers({ fails: true });
    expect((await it.add()).sentence).toBe(ADD_FAILED);
    expect(started.length).toBe(0);
    expect((await it.remove()).sentence).toBe(REMOVE_FAILED);
  });
});
