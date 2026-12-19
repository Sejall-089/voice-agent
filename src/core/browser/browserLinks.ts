// M45e: which of her browsers have the Voice Agent extension connected, from what the bridge program says
// (bridge/Bridge.cs). Main gives it the bridge's bytes and sends what it writes; everything decided is here.
//
// A connection counts only when the program that started it is a browser (Windows' answer, not the extension's) and the
// extension has said which version it is. One that speaks another version of the messages is never used.
import { browserOf, type KnownBrowser } from "./known.ts";
import { FRAME, FrameReader, frameOf, type Frame } from "./bridgeFrames.ts";
import { ExtensionLink } from "./ExtensionBrowser.ts";
import { record } from "../web/snapshot.ts";

// extension/agent.js `PROTOCOL`.
export const PROTOCOL = 1;

export interface ConnectedBrowser {
  browser: KnownBrowser;
  // False: the extension in it is not this app's version. It was asked to load the new one, and hasn't.
  current: boolean;
}

interface Entry {
  browser: KnownBrowser;
  link: ExtensionLink;
  // Null until the extension says.
  said: { protocol: unknown; version: unknown } | null;
}

export interface LinksDeps {
  // To the bridge program.
  write(bytes: Buffer): void;
  // The version of the extension this app comes with.
  version: string;
  log(line: string): void;
}

export class BrowserLinks {
  private reader = new FrameReader();
  private readonly entries = new Map<number, Entry>();
  // The browsers already asked to load the newer extension: once each, so a copy that can't change is not asked forever.
  private readonly reloaded = new Set<string>();

  constructor(private readonly deps: LinksDeps) {}

  // The bridge's output. Throws when it can't be the bridge's.
  receive(bytes: Buffer): void {
    for (const frame of this.reader.push(bytes)) this.frame(frame);
  }

  // The bridge ended: so did every connection.
  ended(): void {
    this.reader = new FrameReader();
    for (const { link } of this.entries.values()) link.end();
    this.entries.clear();
  }

  // The connections a task can use, in the process that owns this window. More than one when two of her profiles have the
  // extension.
  forProcess(pid: number): ExtensionLink[] {
    return this.usable().filter((link) => link.pid === pid);
  }

  usable(): ExtensionLink[] {
    return [...this.entries.values()].filter(({ said }) => said?.protocol === PROTOCOL).map(({ link }) => link);
  }

  // For Settings: each browser once.
  connected(): ConnectedBrowser[] {
    const all = new Map<string, ConnectedBrowser>();
    for (const { browser, said } of this.entries.values()) {
      if (said === null) continue;
      const current = said.protocol === PROTOCOL && said.version === this.deps.version;
      all.set(browser.id, { browser, current: current && (all.get(browser.id)?.current ?? true) });
    }
    return [...all.values()];
  }

  private frame({ connection, kind, body }: Frame): void {
    switch (kind) {
      case FRAME.opened: {
        const { pid, program } = record(JSON.parse(body.toString("utf8")));
        const browser = typeof program === "string" ? browserOf(program) : null;
        if (browser === null || typeof pid !== "number") {
          this.deps.log("[browser] a connection that isn't a browser's was closed");
          this.deps.write(frameOf(connection, FRAME.closed, ""));
          return;
        }
        const link = new ExtensionLink(pid, (message) => this.deps.write(frameOf(connection, FRAME.message, message)));
        this.entries.set(connection, { browser, link, said: null });
        return;
      }
      case FRAME.closed: {
        const entry = this.entries.get(connection);
        this.entries.delete(connection);
        entry?.link.end();
        if (entry !== undefined) this.deps.log(`[browser] ${entry.browser.name} disconnected`);
        return;
      }
      case FRAME.message: {
        const entry = this.entries.get(connection);
        if (entry === undefined) return;
        const message = record(JSON.parse(body.toString("utf8")));
        if (message["event"] === "hello") this.hello(entry, message);
        else entry.link.receive(message);
        return;
      }
      case FRAME.busy:
        this.deps.log("[browser] another copy of the app has the browsers' connection");
        return;
    }
  }

  private hello(entry: Entry, { protocol, version }: Readonly<Record<string, unknown>>): void {
    entry.said = { protocol, version };
    const current = version === this.deps.version;
    this.deps.log(`[browser] ${entry.browser.name} connected${current ? "" : ", with another version of the extension"}`);
    if (current || this.reloaded.has(entry.browser.id)) return;
    this.reloaded.add(entry.browser.id);
    void entry.link.ask({ do: "reload" }, "reload").catch(() => undefined);
  }
}
