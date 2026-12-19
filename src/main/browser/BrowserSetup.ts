// M45e: "Add to your browser" (Settings, Browsers). Puts the extension and the bridge program in the app's data folder, and
// tells Windows where the program is, so that the browsers can start it. Nothing is written until she presses the button,
// and Remove takes it all away again; so does uninstalling the app (build/installer.nsh).
//
// WHY A COPY. A browser keeps the bridge program running while it is open. From the app's own folder that would stand in
// the way of every update, and the installer would ask her to close it. The extension is loaded from a folder that must
// stay where it is, too.
//
// ONE ENTRY SERVES SEVERAL BROWSERS. Brave reads Chrome's (X1), and so do most browsers built on Chromium; Edge reads its
// own first. The entry names a file that lets in our extension's id and no other.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";

export const HOST_NAME = "io.github.voiceagent.browser";
export const HOST_KEYS: readonly string[] = [
  `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${HOST_NAME}`,
  `HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${HOST_NAME}`,
];
export const BRIDGE_PROGRAM = "voice-agent-bridge.exe";

// The bridge looks for a file called "leave" every half second (bridge/Bridge.cs `WaitForApp`).
const LEAVE_WAIT_MS = 200;
const LEAVE_TRIES = 25;

export interface BrowserSetupDeps {
  // What this version of the app comes with.
  extension: string;
  bridge: string;
  // The folder of its own inside the app's data folder.
  folder: string;
  keys?: readonly string[];
  // Runs Windows' reg.exe; rejects when it fails.
  reg?: (args: readonly string[]) => Promise<void>;
  sleep?: (ms: number) => Promise<void>;
}

// Where this version's own copy of both is: beside the app's files in an install (electron-builder.yml), in the repository
// from source.
export function comesWith(app: { packaged: boolean; resources: string; appPath: string }): { extension: string; bridge: string } {
  return app.packaged
    ? { extension: join(app.resources, "browser", "extension"), bridge: join(app.resources, "browser", BRIDGE_PROGRAM) }
    : { extension: join(app.appPath, "extension"), bridge: join(app.appPath, "out", "bridge", BRIDGE_PROGRAM) };
}

// The id a browser gives an extension with this key: the first 32 hex digits of its SHA-256, written a to p.
export function extensionIdOf(key: string): string {
  const hex = createHash("sha256").update(Buffer.from(key, "base64")).digest("hex").slice(0, 32);
  return [...hex].map((digit) => String.fromCharCode(97 + parseInt(digit, 16))).join("");
}

export class BrowserSetup {
  readonly program: string;
  // The folder "Load unpacked" is given.
  readonly extension: string;
  private readonly host: string;
  private readonly leave: string;

  constructor(private readonly deps: BrowserSetupDeps) {
    this.program = join(deps.folder, BRIDGE_PROGRAM);
    this.extension = join(deps.folder, "extension");
    this.host = join(deps.folder, "host.json");
    this.leave = join(deps.folder, "leave");
  }

  isOn(): boolean {
    return existsSync(this.host);
  }

  // Safe to repeat. The bridge must not be running as this app's own end: the caller stops it first.
  async turnOn(): Promise<void> {
    await this.putInPlace();
    const { key } = JSON.parse(await readFile(join(this.extension, "manifest.json"), "utf8")) as { key: string };
    const host = { name: HOST_NAME, description: "Voice Agent", path: this.program, type: "stdio", allowed_origins: [`chrome-extension://${extensionIdOf(key)}/`] };
    for (const at of this.keys()) await this.reg(["add", at, "/ve", "/t", "REG_SZ", "/d", this.host, "/f"]);
    // Last: it is what says that everything is in place.
    await writeFile(this.host, JSON.stringify(host, null, 2));
  }

  async turnOff(): Promise<void> {
    await rm(this.host, { force: true });
    // One that is already gone is no failure.
    for (const at of this.keys()) await this.reg(["delete", at, "/f"]).catch(() => undefined);
    if (!existsSync(this.deps.folder)) return;
    await writeFile(this.leave, "");
    await this.patiently(() => rm(this.deps.folder, { recursive: true, force: true }));
  }

  private keys(): readonly string[] {
    return this.deps.keys ?? HOST_KEYS;
  }

  private reg(args: readonly string[]): Promise<void> {
    return (this.deps.reg ?? runReg)(args);
  }

  private async putInPlace(): Promise<void> {
    await mkdir(this.extension, { recursive: true });
    for (const name of await readdir(this.deps.extension)) await copyFile(join(this.deps.extension, name), join(this.extension, name));
    try {
      if (await same(this.deps.bridge, this.program)) return;
      await writeFile(this.leave, "");
      await this.patiently(() => copyFile(this.deps.bridge, this.program));
    } finally {
      // Left there, no bridge would ever stay.
      await rm(this.leave, { force: true });
    }
  }

  // Until the browsers' bridges have let the file go.
  private async patiently(work: () => Promise<void>): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await work();
      } catch (error) {
        if (attempt === LEAVE_TRIES) throw error;
        await (this.deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))))(LEAVE_WAIT_MS);
      }
    }
  }
}

async function same(a: string, b: string): Promise<boolean> {
  if (!existsSync(b)) return false;
  const [one, other] = await Promise.all([readFile(a), readFile(b)]);
  return one.equals(other);
}

function runReg(args: readonly string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile("reg.exe", [...args], { windowsHide: true, timeout: 10_000 }, (error) => (error === null ? resolve() : reject(new Error("reg.exe failed"))));
  });
}
