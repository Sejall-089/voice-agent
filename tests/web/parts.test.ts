// M45c: the small parts an act in a page is made of: the dialog watch, the download stop, the settle wait, the keys as
// events, and the connection itself against a real local socket.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";
import { afterEach, describe, expect, it } from "vitest";
import { PortTransport } from "../../src/core/browser/PortTransport.ts";
import { KEY_RULES, parseKeys, type KeyCombo } from "../../src/core/task/keys.ts";
import { stopDownloads } from "../../src/core/web/downloads.ts";
import { keyEventsFor, NOT_IN_A_PAGE } from "../../src/core/web/keys.ts";
import { LOAD_LIMIT_MS, LOADING_QUIET_MS, settlePage } from "../../src/core/web/settle.ts";
import { CdpError } from "../../src/core/web/types.ts";
import { whatIsThere, type LiveReport } from "../../src/core/web/pageScripts.ts";
import { PageAsked, PageWatch } from "../../src/core/web/watch.ts";
import { FakeTab } from "../fakes/webAct.ts";

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe("the watch", () => {
  it("lets go of held work as soon as a dialog opens, and stays asked after it is answered", async () => {
    const tab = new FakeTab("dialogs");
    const watch = await PageWatch.start(tab);
    const held = watch.race(new Promise(() => undefined));
    tab.ask("alert");
    await expect(held).rejects.toBeInstanceOf(PageAsked);
    tab.answer();
    expect(watch.asked).toBe(true);
    await expect(watch.race(Promise.resolve("x"))).rejects.toBeInstanceOf(PageAsked);
  });

  it("a dialog already up when it starts: it does not wait for ever", async () => {
    const tab = new FakeTab("dialogs");
    tab.before.set("Page.enable", () => tab.ask("alert"));
    await expect(PageWatch.start(tab)).rejects.toBeInstanceOf(PageAsked);
    tab.answer();
  });

  it("follows the page's own loads, not its frames', and stops listening when told", async () => {
    const tab = new FakeTab("frames");
    const watch = await PageWatch.start(tab);
    tab.tell("Page.frameStartedLoading", { frameId: "another" });
    tab.tell("Page.frameNavigated", { frame: { id: "another", parentId: watch.frame } });
    expect([watch.loading, watch.navigations]).toEqual([false, 0]);
    tab.load("started");
    expect(watch.loading).toBe(true);
    tab.load("stopped");
    tab.goElsewhere();
    expect([watch.loading, watch.navigations]).toEqual([false, 1]);
    watch.stop();
    tab.ask("alert");
    expect(watch.asked).toBe(false);
    tab.answer();
  });
});

describe("downloads", () => {
  const behaviours = (tab: FakeTab): unknown[] => tab.sent.map(({ params }) => params["behavior"]);

  it("are stopped, counted, and put back", async () => {
    const tab = new FakeTab("links");
    const stopped = await stopDownloads(tab);
    expect(stopped.count()).toBe(0);
    tab.tell("Browser.downloadWillBegin", {});
    expect(stopped.count()).toBe(1);
    expect(behaviours(tab)).toEqual(["deny"]);
    await stopped.putBack();
    expect(behaviours(tab)).toEqual(["deny", "default"]);
    tab.tell("Browser.downloadWillBegin", {});
    expect(stopped.count()).toBe(1);
  });

  it("cannot be stopped: it says so, so the caller does nothing in the browser", async () => {
    const tab = new FakeTab("links");
    tab.failing.set("Browser.setDownloadBehavior", "rejected");
    await expect(stopDownloads(tab)).rejects.toBeInstanceOf(CdpError);
  });

  it("the browser not answering does not stop the end of a task", async () => {
    const tab = new FakeTab("links");
    const stopped = await stopDownloads(tab);
    tab.close();
    await stopped.putBack();
  });
});

describe("settling", () => {
  function timed(): { sleep(ms: number): Promise<void>; now(): number } {
    let clock = 0;
    return {
      sleep: async (ms) => {
        clock += ms;
        await sleep(1);
      },
      now: () => clock,
    };
  }

  it("waits for a page that keeps changing, then goes on", async () => {
    const tab = new FakeTab("form");
    // At its own speed: the changes go on for longer than the 300 ms of quiet, each well inside it even on a busy PC.
    tab.faster = 1;
    const watch = await PageWatch.start(tab);
    let changes = 0;
    const timer = setInterval(() => {
      changes += 1;
      tab.element("#previewed").textContent = String(changes);
      if (changes === 4) clearInterval(timer);
    }, 100);
    expect(await settlePage(tab, watch, timed())).toBe("settled");
    expect(changes).toBe(4);
  });

  it("a tab that has gone is not waited for", async () => {
    const tab = new FakeTab("form");
    const watch = await PageWatch.start(tab);
    tab.failing.set("Runtime.callFunctionOn", "closed");
    const time = timed();
    expect(await settlePage(tab, watch, time)).toBe("settled");
    expect([time.now(), tab.sent.filter(({ method }) => method === "Runtime.callFunctionOn").length]).toEqual([0, 1]);
  });

  it("a page that loads for ever is read as it is after the limit", async () => {
    const tab = new FakeTab("form");
    const watch = await PageWatch.start(tab);
    tab.load("started");
    const time = timed();
    expect(await settlePage(tab, watch, time)).toBe("settled");
    expect(time.now()).toBeGreaterThanOrEqual(LOAD_LIMIT_MS);
    expect(tab.sent.some(({ method }) => method === "Runtime.callFunctionOn")).toBe(false);
  });

  // Keys K6. Google's results were in after 1 s and still "loading" 9 s later. `state`: what the new document says of itself.
  async function stillLoading(state: string): Promise<{ tab: FakeTab; watch: PageWatch; asked: () => number[] }> {
    const tab = new FakeTab("form");
    const watch = await PageWatch.start(tab);
    tab.load("started");
    tab.goElsewhere();
    Object.defineProperty(tab.document, "readyState", { configurable: true, get: () => state });
    const asked = (): number[] =>
      tab.sent.flatMap(({ params }) => (params["awaitPromise"] === true ? [(params["arguments"] as { value: number }[])[0]!.value] : []));
    return { tab, watch, asked };
  }

  it("a new page whose content is in, but which never finishes loading, is read once it is quiet for a second", async () => {
    const { tab, watch, asked } = await stillLoading("interactive");
    const time = timed();
    expect(await settlePage(tab, watch, time)).toBe("settled");
    expect([watch.loading, time.now() < LOAD_LIMIT_MS, asked()]).toEqual([true, true, [LOADING_QUIET_MS]]);
  });

  it("a new page whose content is not in yet is waited for", async () => {
    const { tab, watch, asked } = await stillLoading("loading");
    const time = timed();
    expect(await settlePage(tab, watch, time)).toBe("settled");
    expect([time.now() >= LOAD_LIMIT_MS, asked()]).toEqual([true, []]);
  });

  it("another load that begins during that quiet: its page is waited for, not the one it replaces", async () => {
    const { tab, watch } = await stillLoading("interactive");
    const time = timed();
    let quiets = 0;
    const send = tab.send.bind(tab);
    tab.send = async (method, params) => {
      if (params?.["awaitPromise"] === true && (quiets += 1) === 1) tab.load("started");
      return await send(method, params);
    };
    expect(await settlePage(tab, watch, time)).toBe("settled");
    expect([quiets, time.now() >= LOAD_LIMIT_MS]).toEqual([1, true]);
  });

  it("a document that goes while it waits: the new one is waited for", async () => {
    const tab = new FakeTab("form");
    const watch = await PageWatch.start(tab);
    tab.before.set("Runtime.callFunctionOn", () => setTimeout(() => tab.goElsewhere(), 3));
    expect(await settlePage(tab, watch, timed())).toBe("settled");
    expect(tab.sent.filter(({ method }) => method === "Runtime.callFunctionOn")).toHaveLength(2);
  });

  it("a dialog ends it", async () => {
    const tab = new FakeTab("dialogs");
    const watch = await PageWatch.start(tab);
    // As the page is being read, not after a time: the page here is quiet for about 10 ms, and a busy PC opened it too late.
    tab.before.set("Runtime.callFunctionOn", () => tab.ask("alert"));
    expect(await settlePage(tab, watch, timed())).toBe("asked");
    tab.answer();
  });
});

describe("the path a click travels up", () => {
  it("is the page's own, whatever a form calls its fields", async () => {
    const tab = new FakeTab("acts");
    // In Chrome a form's fields hide its own properties of the same name (checked 2026-12-19). jsdom does not do it, and
    // its own selectors would then walk from the form to its field and back for ever, so those are answered here.
    const form = tab.element("#clobber");
    const button = tab.element("#keep");
    const elements = Object.getPrototypeOf(Object.getPrototypeOf(Object.getPrototypeOf(button))) as object;
    expect(Object.hasOwn(elements, "matches")).toBe(true);
    Object.defineProperty(elements, "matches", { value: () => false });
    Object.defineProperty(elements, "closest", { value: () => null });
    Object.defineProperty(elements, "querySelector", { value: () => null });
    for (const name of ["parentNode", "tagName", "getAttribute", "assignedSlot"]) {
      Object.defineProperty(form, name, { value: tab.element(`[name=${name}]`) });
    }
    const { frameId, backendNodeId } = tab.control("Keep typing").web!;
    const { executionContextId } = (await tab.send("Page.createIsolatedWorld", { frameId })) as { executionContextId: number };
    const { object } = (await tab.send("DOM.resolveNode", { backendNodeId, executionContextId })) as { object: { objectId: string } };
    const { result } = (await tab.send("Runtime.callFunctionOn", {
      functionDeclaration: whatIsThere.toString(), objectId: object.objectId, arguments: [{ value: null }], returnByValue: true,
    })) as { result: { value: LiveReport } };
    expect(result.value.path.map(({ tag }) => tag)).toEqual(["BUTTON", "FORM", "MAIN", "BODY", "HTML"]);
    expect(result.value.path[1]).toMatchObject({ id: "clobber", download: false, same: false });
  });
});

describe("keys as a page gets them", () => {
  const events = (keys: string) => keyEventsFor(parseKeys(keys) as KeyCombo);

  it("every key on the list has its events, but for the five that are the browser's", () => {
    for (const label of [...Object.keys(KEY_RULES)]) {
      expect(events(label) === null, label).toBe(NOT_IN_A_PAGE.includes(label));
    }
    expect([...NOT_IN_A_PAGE].sort()).toEqual(["Alt", "Alt+F4", "Ctrl+F", "Ctrl+Q", "Ctrl+W"]);
  });

  it("are what Chrome took in W4", () => {
    expect(events("Enter")).toEqual([
      { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 0, text: "\r" },
      { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 0 },
    ]);
    expect(events("Ctrl+A")![0]).toEqual({ type: "rawKeyDown", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 2 });
    expect(events("Shift+Tab")![0]).toMatchObject({ type: "rawKeyDown", key: "Tab", modifiers: 8 });
    // With a modifier, Enter is not a typed line.
    expect(events("Ctrl+Enter")![0]).not.toHaveProperty("text");
  });
});

// The real connection, to a socket that answers as Chrome's does.
describe("the port connection", () => {
  let server: Server | null = null;
  let sockets: WebSocketServer | null = null;
  afterEach(() => {
    for (const client of sockets?.clients ?? []) client.terminate();
    sockets?.close();
    server?.close();
  });

  async function browser(timeoutMs?: number): Promise<PortTransport> {
    server = createServer((request, response) => {
      const { port } = server!.address() as AddressInfo;
      response.end(JSON.stringify(request.url === "/json/version" ? { webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/x` } : {}));
    });
    sockets = new WebSocketServer({ server });
    sockets.on("connection", (socket) => {
      socket.on("message", (data) => {
        const { id, method, params, sessionId } = JSON.parse((data as Buffer).toString("utf8")) as Record<string, unknown>;
        if (method === "Echo") socket.send(JSON.stringify({ id, result: { params, sessionId } }));
        if (method === "Refuse") socket.send(JSON.stringify({ id, error: { code: -32000, message: "No node with the words of her page" } }));
        if (method === "Tell") {
          socket.send(JSON.stringify({ method: "Page.event", params: { a: 1 }, sessionId: "s" }));
          socket.send(JSON.stringify({ id, result: {} }));
        }
        if (method === "Hang up") socket.terminate();
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    return await PortTransport.toBrowser(`http://127.0.0.1:${(server!.address() as AddressInfo).port}`, timeoutMs);
  }
  const failure = async (work: Promise<unknown>): Promise<CdpError> => {
    const error: unknown = await work.then(() => null, (reason: unknown) => reason);
    expect(error).toBeInstanceOf(CdpError);
    return error as CdpError;
  };

  it("answers with the whole result, and passes a session on", async () => {
    const tab = await browser();
    expect(await tab.send("Echo", { x: 1 }, "s")).toEqual({ params: { x: 1 }, sessionId: "s" });
    tab.close();
  });

  it("tells of events until it is asked to stop", async () => {
    const tab = await browser();
    const told: unknown[] = [];
    const off = tab.on("Page.event", (params, session) => told.push([params, session]));
    await tab.send("Tell");
    off();
    await tab.send("Tell");
    expect(told).toEqual([[{ a: 1 }, "s"]]);
    tab.close();
  });

  it("every failure is a CdpError with its kind, and never the browser's words", async () => {
    const tab = await browser(200);
    const refused = await failure(tab.send("Refuse"));
    expect([refused.kind, refused.method]).toEqual(["rejected", "Refuse"]);
    expect(refused.message).not.toContain("her page");
    expect((await failure(tab.send("Silence"))).kind).toBe("timeout");
    expect((await failure(tab.send("Hang up"))).kind).toBe("closed");
    expect((await failure(tab.send("Echo"))).kind).toBe("closed");
  });

  it("closing it ends what is waiting", async () => {
    const tab = await browser();
    const waiting = failure(tab.send("Silence"));
    tab.close();
    expect((await waiting).kind).toBe("closed");
  });
});
