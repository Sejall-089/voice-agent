// M45e: her browsers, as the app holds them: the setup (BrowserSetup), the bridge (BridgeHost) and who is connected
// (core/browser/browserLinks.ts), and what the Settings card says of them.
import { BrowserLinks } from "../../core/browser/browserLinks.ts";
import { installedBrowsers } from "../../core/browser/known.ts";
import type { BrowsersReply, BrowsersView } from "../../core/settingsForm.ts";
import { describeFailure } from "../runInstruction.ts";
import { BridgeHost, type BridgeHostDeps } from "./BridgeHost.ts";
import type { BrowserSetup } from "./BrowserSetup.ts";

export const ADD_FAILED = "That didn't work. Try again, and if it keeps failing, restart Windows first.";
export const REMOVED = "Removed from this PC. Now remove Voice Agent on each browser's extensions page too.";
export const REMOVE_FAILED = "Not everything could be removed: a browser is still using it. Close your browsers and press Remove again.";

export interface BrowsersDeps {
  setup: Pick<BrowserSetup, "isOn" | "turnOn" | "turnOff" | "program" | "extension">;
  // The version of the extension this app comes with.
  version: string;
  // Where programs install themselves, and whether a file is there.
  folders: readonly (string | undefined)[];
  exists(path: string): boolean;
  log(line: string): void;
  now(): number;
  start?: BridgeHostDeps["start"];
}

export class Browsers {
  readonly links: BrowserLinks;
  private readonly bridge: BridgeHost;
  // One at a time: adding, removing, and bringing the copy up to date.
  private turn: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: BrowsersDeps) {
    const { log, now, setup, start } = deps;
    this.links = new BrowserLinks({ write: (bytes) => this.bridge.write(bytes), version: deps.version, log });
    this.bridge = new BridgeHost({
      program: setup.program, receive: (bytes) => this.links.receive(bytes), ended: () => this.links.ended(), log, now,
      ...(start === undefined ? {} : { start }),
    });
  }

  // At the app's start: only when she has added it, and with the copy made this version's. Never rejects.
  start(): Promise<void> {
    return this.inTurn(async () => {
      if (!this.deps.setup.isOn()) return;
      try {
        await this.deps.setup.turnOn();
      } catch (error) {
        // The old copy still works, or says its version isn't this one.
        this.deps.log(`[browser] the extension's files could not be brought up to date: ${describeFailure(error)}`);
      }
      this.bridge.start();
    });
  }

  add(): Promise<BrowsersReply> {
    return this.inTurn(async () => {
      this.bridge.stop();
      let sentence: string | null = null;
      try {
        await this.deps.setup.turnOn();
      } catch (error) {
        this.deps.log(`[browser] could not be added: ${describeFailure(error)}`);
        sentence = ADD_FAILED;
      }
      if (this.deps.setup.isOn()) this.bridge.start();
      return { view: this.view(), sentence };
    });
  }

  remove(): Promise<BrowsersReply> {
    return this.inTurn(async () => {
      this.bridge.stop();
      let sentence = REMOVED;
      try {
        await this.deps.setup.turnOff();
      } catch (error) {
        this.deps.log(`[browser] could not be removed: ${describeFailure(error)}`);
        sentence = REMOVE_FAILED;
      }
      return { view: this.view(), sentence };
    });
  }

  view(): BrowsersView {
    const connected = this.links.connected();
    const here = installedBrowsers(this.deps.folders, this.deps.exists);
    const also = connected.map(({ browser }) => browser).filter(({ id }) => !here.some((entry) => entry.id === id));
    return {
      on: this.deps.setup.isOn(),
      folder: this.deps.setup.extension,
      browsers: [...here, ...also].map(({ id, name, extensions }) => {
        const entry = connected.find(({ browser }) => browser.id === id);
        return { id, name, extensions, state: entry === undefined ? "none" : entry.current ? "connected" : "old" };
      }),
    };
  }

  dispose(): void {
    this.bridge.stop();
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const done = this.turn.then(work);
    this.turn = done.catch(() => undefined);
    return done;
  }
}
