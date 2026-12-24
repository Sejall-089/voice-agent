// M45c: what a task must notice about a page while it works in it, from the browser's events: a dialog of the page's own,
// and the page going somewhere.
//
// A DIALOG HOLDS EVERYTHING. While an alert, a confirm or a "leave this page?" is up, Chrome answers no command at all,
// not even for the page's address (probed 2026-12-19), and the click that opened it does not return (W4). So every
// command of an act is raced against the dialog event (`race`), and the run ends there ("The page asked you something").
// Nothing here ever answers one: that is hers.
//
// ONCE ASKED, ALWAYS ASKED. When she answers the dialog, the held commands go on. An act that then carried on would press
// something after the run had ended, so `asked` stays true for this watch's whole life and nothing more is sent.
import { readableFrames } from "./page.ts";
import { record } from "./snapshot.ts";
import type { CdpTransport } from "./types.ts";

// The page opened a dialog of its own.
export class PageAsked extends Error {
  constructor() {
    super("The page opened a dialog.");
    this.name = "PageAsked";
  }
}

export class PageWatch {
  private dialog = false;
  private tell: (() => void)[] = [];
  private topFrame = "";
  private topLoading = false;
  private arrived = false;
  private went = 0;
  private offs: (() => void)[] = [];

  private constructor() {}

  // Listens first, then turns the events on, so none is missed between the two.
  static async start(cdp: CdpTransport): Promise<PageWatch> {
    const watch = new PageWatch();
    const frameOf = (params: unknown): unknown => record(params)["frameId"];
    watch.offs = [
      cdp.on("Page.javascriptDialogOpening", () => {
        watch.dialog = true;
        for (const tell of watch.tell.splice(0)) tell();
      }),
      cdp.on("Page.frameStartedLoading", (params) => {
        if (frameOf(params) !== watch.topFrame) return;
        watch.topLoading = true;
        watch.arrived = false;
      }),
      cdp.on("Page.frameStoppedLoading", (params) => {
        if (frameOf(params) === watch.topFrame) watch.topLoading = false;
      }),
      cdp.on("Page.frameNavigated", (params) => {
        const frame = record(record(params)["frame"]);
        if (frame["parentId"] !== undefined || typeof frame["id"] !== "string") return;
        watch.topFrame = frame["id"];
        watch.went += 1;
        watch.arrived = true;
      }),
    ];
    try {
      await watch.race(cdp.send("Page.enable"));
      const tree = record(await watch.race(cdp.send("Page.getFrameTree")))["frameTree"];
      if (watch.topFrame === "") watch.topFrame = readableFrames(tree)[0]!.id;
    } catch (error) {
      watch.stop();
      throw error;
    }
    return watch;
  }

  get asked(): boolean {
    return this.dialog;
  }

  // The page's own frame.
  get frame(): string {
    return this.topFrame;
  }

  // The page itself (not a frame in it) is loading.
  get loading(): boolean {
    return this.topLoading;
  }

  // Keys K6. While it loads: has the document it is loading taken the old one's place yet?
  get newDocument(): boolean {
    return this.arrived;
  }

  // How many times the page has gone to another document.
  get navigations(): number {
    return this.went;
  }

  // The work's own answer, or PageAsked as soon as the page opens a dialog (or has already opened one).
  async race<T>(work: Promise<T>): Promise<T> {
    let told = (): void => undefined;
    const asked = new Promise<never>((_, reject) => {
      told = () => reject(new PageAsked());
      if (this.dialog) told();
      else this.tell.push(told);
    });
    try {
      return await Promise.race([asked, work]);
    } finally {
      this.tell = this.tell.filter((entry) => entry !== told);
    }
  }

  stop(): void {
    for (const off of this.offs.splice(0)) off();
  }
}
