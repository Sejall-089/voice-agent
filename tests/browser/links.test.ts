// M45e: the bridge's bytes, which browsers are connected, and which one a task works in.
import { describe, expect, it } from "vitest";
import { FRAME, FrameReader, frameOf } from "../../src/core/browser/bridgeFrames.ts";
import { BrowserLinks, PROTOCOL } from "../../src/core/browser/browserLinks.ts";
import { ExtensionBrowser } from "../../src/core/browser/ExtensionBrowser.ts";
import { browserOf, installedBrowsers } from "../../src/core/browser/known.ts";
import { pickBrowser, type PickDeps } from "../../src/core/browser/pickBrowser.ts";
import { UserFixableError } from "../../src/core/errors.ts";
import type { OpenWindow } from "../../src/core/task/open.ts";
import type { TaskBrowser } from "../../src/core/web/tabs.ts";

const BRAVE = "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe";
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

describe("the bridge's frames", () => {
  it("as bytes", () => {
    expect([...frameOf(7, FRAME.message, "é")]).toEqual([7, 0, 0, 0, 7, 0, 0, 0, 3, 0xc3, 0xa9]);
  });

  it("are put together from any pieces", () => {
    const bytes = Buffer.concat([frameOf(1, FRAME.ready, ""), frameOf(2, FRAME.message, "hello"), frameOf(-3, FRAME.closed, "")]);
    for (const size of [1, 3, 10, bytes.length]) {
      const reader = new FrameReader();
      const got = [];
      for (let at = 0; at < bytes.length; at += size) got.push(...reader.push(bytes.subarray(at, at + size)));
      expect(got.map(({ connection, kind, body }) => [connection, kind, body.toString()])).toEqual([[1, 4, ""], [2, 3, "hello"], [-3, 2, ""]]);
    }
  });

  it("a length no frame has is refused", () => {
    for (const length of [0, 4, 0xffffffff]) {
      const bytes = Buffer.alloc(4);
      bytes.writeUInt32LE(length, 0);
      expect(() => new FrameReader().push(bytes)).toThrow("not a frame");
    }
  });
});

function connections(version = "1.0.0") {
  const written: { connection: number; kind: number; body: string }[] = [];
  const lines: string[] = [];
  const out = new FrameReader();
  const links = new BrowserLinks({
    write: (bytes) => void written.push(...out.push(bytes).map(({ connection, kind, body }) => ({ connection, kind, body: body.toString() }))),
    version,
    log: (line) => void lines.push(line),
  });
  const say = (connection: number, kind: number, body: unknown = ""): void =>
    links.receive(frameOf(connection, kind, body === "" ? "" : JSON.stringify(body)));
  const join = (connection: number, pid: number, program: string, hello: object = { protocol: PROTOCOL, version }): void => {
    say(connection, FRAME.opened, { pid, program });
    say(connection, FRAME.message, { event: "hello", ...hello });
  };
  return { links, written, lines, say, join };
}

describe("which browsers are connected", () => {
  it("one counts once its extension has said its version, and no longer once it goes", async () => {
    const { links, say } = connections();
    say(0, FRAME.ready);
    say(1, FRAME.opened, { pid: 50, program: BRAVE });
    expect([links.connected(), links.forProcess(50)]).toEqual([[], []]);
    say(1, FRAME.message, { event: "hello", protocol: PROTOCOL, version: "1.0.0" });
    expect(links.connected()).toMatchObject([{ browser: { name: "Brave" }, current: true }]);
    const [link] = links.forProcess(50);
    expect([links.forProcess(51), link!.pid]).toEqual([[], 50]);
    const asked = link!.ask({ do: "tabs" }, "tabs");
    say(1, FRAME.message, { id: 1, result: ["it"] });
    expect(await asked).toEqual(["it"]);
    say(1, FRAME.closed);
    expect([links.connected(), links.forProcess(50), link!.gone]).toEqual([[], [], true]);
  });

  it("a program that is no browser is closed and never counts", () => {
    const { links, written, join } = connections();
    join(1, 50, "C:\\Temp\\brave-helper.exe");
    join(2, 51, "");
    expect(links.connected()).toEqual([]);
    expect(written).toEqual([
      { connection: 1, kind: FRAME.closed, body: "" },
      { connection: 2, kind: FRAME.closed, body: "" },
    ]);
  });

  it("another version of the extension is asked once to load the new one; another version of the messages isn't used", () => {
    const { links, written, join, say } = connections("1.1.0");
    join(1, 50, BRAVE, { protocol: PROTOCOL, version: "1.0.0" });
    say(1, FRAME.closed);
    join(2, 50, BRAVE, { protocol: PROTOCOL, version: "1.0.0" });
    expect(written.map(({ body }) => (JSON.parse(body) as { do: string }).do)).toEqual(["reload"]);
    expect(links.connected()).toMatchObject([{ current: false }]);
    expect(links.usable().length).toBe(1);
    join(3, 60, EDGE, { protocol: 2, version: "1.1.0" });
    expect(links.forProcess(60)).toEqual([]);
    expect(links.connected()).toMatchObject([{ current: false }, { browser: { name: "Edge" }, current: false }]);
  });

  it("two profiles of one browser are one row and two connections; one old is old", () => {
    const { links, join } = connections();
    join(1, 50, BRAVE, { protocol: PROTOCOL, version: "0.9.0" });
    join(2, 50, BRAVE);
    expect(links.forProcess(50).length).toBe(2);
    expect(links.connected()).toMatchObject([{ current: false }]);
  });

  it("the bridge ended: every connection did, and the next bridge starts afresh", () => {
    const { links, join } = connections();
    join(1, 50, BRAVE);
    const [link] = links.usable();
    links.receive(frameOf(1, FRAME.message, "{}").subarray(0, 5));
    links.ended();
    expect([links.connected(), link!.gone]).toEqual([[], true]);
    join(1, 52, BRAVE);
    expect(links.usable().length).toBe(1);
  });

  it("the log names browsers, and nothing a page says", () => {
    const { lines, join, say } = connections();
    join(1, 50, BRAVE);
    say(1, FRAME.message, { event: "cdp", tab: 1, method: "Page.frameNavigated", params: { url: "https://secret.example" } });
    say(0, FRAME.busy);
    say(1, FRAME.closed);
    expect(lines).toEqual(["[browser] Brave connected", "[browser] another copy of the app has the browsers' connection", "[browser] Brave disconnected"]);
  });
});

describe("the browsers it knows", () => {
  it("by the program's own name, not a part of it", () => {
    const names = [BRAVE, "C:\\X\\CHROME.EXE", "C:\\X\\notchrome.exe", "C:\\chrome.exe\\a.exe"].map((program) => browserOf(program)?.name ?? null);
    expect(names).toEqual(["Brave", "Chrome", null, null]);
  });

  it("on this PC, wherever they install themselves", () => {
    const there = [BRAVE, EDGE];
    const found = installedBrowsers(["C:\\Program Files", "C:\\Program Files (x86)", undefined, ""], (path) => there.includes(path));
    expect(found.map(({ name }) => name)).toEqual(["Brave", "Edge"]);
  });
});

describe("which browser a task works in", () => {
  const rect = { x: 40, y: 40, width: 1100, height: 820 };
  const windowOf = (pid: number, title = "A page - Brave"): OpenWindow => ({ handle: pid, pid, title, image: "", rect });
  const agents = { pid: 900 } as TaskBrowser;

  // Connections, each with one tab showing, under the title given. Says which was picked, by its tab.
  function open(windows: OpenWindow[], agent: PickDeps["agent"], ...browsers: { pid: number; title: string }[]) {
    const { links, written, join, say } = connections();
    browsers.forEach(({ pid }, at) => join(at + 1, pid, BRAVE));
    return async (window: OpenWindow | null): Promise<string> => {
      const answering = setInterval(() => {
        for (const { connection, body } of written.splice(0)) {
          const { id } = JSON.parse(body) as { id: number };
          const tab = { id: connection, showing: true, title: browsers[connection - 1]!.title, url: "https://a.example", bounds: rect };
          say(connection, FRAME.message, { id, result: [tab] });
        }
      }, 1);
      try {
        const browser = await pickBrowser(window, { links, agent, windows: async () => windows, toDip: (at) => at });
        return browser instanceof ExtensionBrowser ? (await browser.tabs())[0]!.id : "the agent's";
      } catch (error) {
        return error instanceof UserFixableError ? error.message : "broke";
      } finally {
        clearInterval(answering);
      }
    };
  }

  it("her browser's window: that browser, through the extension", async () => {
    expect(await open([], async () => agents, { pid: 50, title: "A page" })(windowOf(50))).toBe("1");
  });

  it("a window of a browser without it: the agent's Chrome, which says whether it is its own", async () => {
    expect(await open([windowOf(50)], async () => agents, { pid: 50, title: "A page" })(windowOf(60))).toBe("the agent's");
    expect(await open([windowOf(50)], null, { pid: 50, title: "A page" })(windowOf(60))).toBe("I have no browser I can open that in.");
  });

  it("two profiles in one browser: the one whose window it is", async () => {
    const two = [{ pid: 50, title: "Other" }, { pid: 50, title: "A page" }];
    expect(await open([], null, ...two)(windowOf(50))).toBe("2");
    expect(await open([], null, ...two)(windowOf(50, "Something private - Brave"))).toBe("1");
  });

  it("from the desktop: the one nearest the front, then the agent's, then one with no window open", async () => {
    const both = [{ pid: 50, title: "A page" }, { pid: 60, title: "A page" }];
    expect(await open([windowOf(10), windowOf(60), windowOf(50)], async () => agents, ...both)(null)).toBe("2");
    expect(await open([windowOf(10)], async () => agents, ...both)(null)).toBe("the agent's");
    expect(await open([windowOf(10)], () => Promise.reject(new UserFixableError("Open it.")), ...both)(null)).toBe("1");
    expect(await open([windowOf(10)], null, ...both)(null)).toBe("1");
    expect(await open([], () => Promise.reject(new UserFixableError("Open it.")))(null)).toBe("Open it.");
    expect(await open([], null)(null)).toBe("I have no browser I can open that in.");
  });
});
