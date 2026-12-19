// M45e: a browser of hers, reached through the Voice Agent extension (extension/agent.js), as a browser a task can work in
// (core/web/tabs.ts `TaskBrowser`). It asks and reports; which tab is hers, and where a task may go, is judged in core/web.
//
// NOTHING IT IS TOLD IS TRUSTED TO BE WELL SHAPED: every answer is read field by field.
//
// CANCEL ON THE BROWSER'S BAR is her stopping the task. From then on this browser does nothing more: not in that tab, not
// in another, and it never connects to a tab again (`cancelled`). The next task gets a new ExtensionBrowser.
import type { StoppedDownloads } from "../web/downloads.ts";
import { list, numeric, record } from "../web/snapshot.ts";
import type { BrowserTab, TaskBrowser } from "../web/tabs.ts";
import { CdpError, type CdpTransport } from "../web/types.ts";

// The largest pages measured took 7 s to be read this way.
export const ANSWER_LIMIT_MS = 20_000;
// A browser takes no longer message than this from a program.
const LONGEST_MESSAGE = 1024 * 1024;

type Listener = (params: unknown) => void;
type Happened = (event: Readonly<Record<string, unknown>>) => void;

// The messages to and from one browser's extension: each thing asked has a number, and its answer carries it.
export class ExtensionLink {
  private next = 1;
  private readonly waiting = new Map<number, { method: string; resolve: (value: unknown) => void; reject: (error: CdpError) => void; timer: ReturnType<typeof setTimeout> }>();
  private readonly listeners = new Set<Happened>();
  private open = true;

  constructor(
    readonly pid: number,
    private readonly post: (message: string) => void,
  ) {}

  get gone(): boolean {
    return !this.open;
  }

  // Rejects with a CdpError, and nothing else. `method` names the request in it.
  ask(what: Readonly<Record<string, unknown>>, method: string): Promise<unknown> {
    if (!this.open) return Promise.reject(new CdpError("closed", method));
    const id = this.next++;
    const message = JSON.stringify({ ...what, id });
    if (Buffer.byteLength(message) > LONGEST_MESSAGE) return Promise.reject(new CdpError("rejected", method));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new CdpError("timeout", method));
      }, ANSWER_LIMIT_MS);
      this.waiting.set(id, { method, resolve, reject, timer });
      this.post(message);
    });
  }

  onEvent(listener: Happened): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // One message from the extension.
  receive(message: Readonly<Record<string, unknown>>): void {
    if (typeof message["event"] === "string") {
      for (const listener of [...this.listeners]) listener(message);
      return;
    }
    const asked = typeof message["id"] === "number" ? this.waiting.get(message["id"]) : undefined;
    if (asked === undefined) return;
    this.waiting.delete(message["id"] as number);
    clearTimeout(asked.timer);
    if (message["error"] === undefined) asked.resolve(message["result"]);
    else asked.reject(new CdpError(message["error"] === "closed" ? "closed" : "rejected", asked.method));
  }

  // The browser closed, or the extension or the bridge went.
  end(): void {
    this.open = false;
    for (const { method, reject, timer } of this.waiting.values()) {
      clearTimeout(timer);
      reject(new CdpError("closed", method));
    }
    this.waiting.clear();
    for (const listener of [...this.listeners]) listener({ event: "ended" });
    this.listeners.clear();
  }
}

export class ExtensionBrowser implements TaskBrowser {
  readonly pid: number;
  // The extension is told of no private window, and of no window of another profile.
  readonly seesEveryWindow = false;
  private readonly cancel = new AbortController();
  private readonly off: () => void;
  private readonly attached = new Map<string, TabTransport>();
  private begun = 0;

  constructor(private readonly link: ExtensionLink) {
    this.pid = link.pid;
    this.off = link.onEvent((event) => this.happened(event));
  }

  // Aborted when she pressed Cancel on the browser's bar.
  get cancelled(): AbortSignal {
    return this.cancel.signal;
  }

  async tabs(): Promise<readonly BrowserTab[]> {
    return (await this.read()).map(({ tab }) => tab);
  }

  async showing(id: string): Promise<boolean> {
    return (await this.read()).some(({ tab, showing }) => tab.id === id && showing);
  }

  async attach(id: string): Promise<CdpTransport> {
    await this.ask({ do: "attach", tab: Number(id) }, "attach");
    const tab = new TabTransport(
      (method, params) => this.ask({ do: "cdp", tab: Number(id), method, params }, method),
      () => {
        if (this.attached.get(id) !== tab) return;
        this.attached.delete(id);
        void this.link.ask({ do: "detach", tab: Number(id) }, "detach").catch(() => undefined);
      },
    );
    this.attached.set(id, tab);
    return tab;
  }

  async newTab(): Promise<string> {
    const id = await this.ask({ do: "new-tab" }, "new-tab");
    if (typeof id !== "number") throw new CdpError("rejected", "new-tab");
    return String(id);
  }

  async show(id: string): Promise<void> {
    await this.ask({ do: "show", tab: Number(id) }, "show");
  }

  async closeTab(id: string): Promise<void> {
    await this.ask({ do: "close", tab: Number(id) }, "close");
  }

  async stopDownloads(): Promise<StoppedDownloads> {
    // Downloads work again whatever became of the task: she may have pressed Cancel.
    const putBack = async (): Promise<void> => void (await this.link.ask({ do: "put-back" }, "put-back").catch(() => undefined));
    try {
      await this.ask({ do: "stop-downloads" }, "stop-downloads");
    } catch (error) {
      await putBack();
      throw error;
    }
    return { count: () => this.begun, putBack };
  }

  close(): void {
    for (const tab of [...this.attached.values()]) tab.close();
    this.off();
  }

  private ask(what: Readonly<Record<string, unknown>>, method: string): Promise<unknown> {
    return this.cancelled.aborted ? Promise.reject(new CdpError("closed", method)) : this.link.ask(what, method);
  }

  private async read(): Promise<{ tab: BrowserTab; showing: boolean }[]> {
    return list(await this.ask({ do: "tabs" }, "tabs")).map(record).map((tab) => {
      const bounds = record(tab["bounds"]);
      return {
        showing: tab["showing"] === true,
        tab: {
          id: String(tab["id"]),
          title: String(tab["title"] ?? ""),
          url: String(tab["url"] ?? ""),
          openedBy: typeof tab["openedBy"] === "number" ? String(tab["openedBy"]) : null,
          privateWindow: false,
          bounds: { x: numeric(bounds["x"]), y: numeric(bounds["y"]), width: numeric(bounds["width"]), height: numeric(bounds["height"]) },
          minimized: tab["minimized"] === true,
        },
      };
    });
  }

  private happened(event: Readonly<Record<string, unknown>>): void {
    const tab = this.attached.get(String(event["tab"]));
    switch (event["event"]) {
      case "cdp":
        tab?.hear(String(event["method"]), event["params"]);
        break;
      case "download":
        this.begun += 1;
        break;
      case "detached":
        if (tab === undefined) break;
        this.attached.delete(String(event["tab"]));
        tab.end();
        if (event["cancelled"] === true) this.cancel.abort();
        break;
      case "ended":
        for (const each of this.attached.values()) each.end();
        this.attached.clear();
        break;
    }
  }
}

// One tab's connection.
class TabTransport implements CdpTransport {
  private readonly listeners = new Map<string, Set<Listener>>();
  private open = true;

  constructor(
    private readonly ask: (method: string, params: Readonly<Record<string, unknown>>) => Promise<unknown>,
    private readonly letGo: () => void,
  ) {}

  send(method: string, params: Readonly<Record<string, unknown>> = {}): Promise<unknown> {
    return this.open ? this.ask(method, params) : Promise.reject(new CdpError("closed", method));
  }

  on(event: string, listener: Listener): () => void {
    const heard = this.listeners.get(event) ?? new Set();
    this.listeners.set(event, heard.add(listener));
    return () => heard.delete(listener);
  }

  hear(event: string, params: unknown): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) listener(params);
  }

  // The connection is over already.
  end(): void {
    this.open = false;
    this.listeners.clear();
  }

  close(): void {
    if (!this.open) return;
    this.end();
    this.letGo();
  }
}
