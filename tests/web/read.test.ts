// M45b: reading a page over a CDP connection (core/web/read.ts), against what Chrome really answered.
import { describe, expect, it } from "vitest";
import { PageRefused } from "../../src/core/web/pages.ts";
import { readWebPage } from "../../src/core/web/read.ts";
import { CdpError, WebReadFailed } from "../../src/core/web/types.ts";
import { capture, FakeCdp } from "../fakes/web.ts";

function reading(cdp: FakeCdp, privateWindow = false) {
  const waits: number[] = [];
  const sleep = async (ms: number): Promise<void> => void waits.push(ms);
  return { waits, result: readWebPage(cdp, { privateWindow, sleep }) };
}

const READS = [
  "Page.getFrameTree",
  "Accessibility.enable",
  "Accessibility.getFullAXTree",
  "DOMSnapshot.captureSnapshot",
  "Page.getLayoutMetrics",
  "Page.getFrameTree",
];

function at(cdp: FakeCdp, url: string): FakeCdp {
  (cdp.page.frameTree as { frame: { url: string } }).frame.url = url;
  return cdp;
}

describe("a page that may be read", () => {
  it("is read with these commands and no others, and no waiting", async () => {
    const cdp = new FakeCdp(capture("search"));
    const { waits, result } = reading(cdp);
    const page = await result;
    expect(page.host).toBe("127.0.0.1:8745");
    expect(page.title).toBe("Search the test site");
    expect(page.elements.map(({ name }) => name)).toEqual(["Search for", "Search", "Back to the start"]);
    expect(cdp.methods()).toEqual(READS);
    expect(waits).toEqual([]);
  });

  it("asks for the trees of this site's frames only", async () => {
    const cdp = new FakeCdp(capture("frames"));
    await reading(cdp).result;
    const { frameTree } = capture("frames") as {
      frameTree: { childFrames: { frame: { id: string; securityOrigin: string } }[] };
    };
    const other = frameTree.childFrames.find(({ frame }) => frame.securityOrigin.endsWith(":8746"))!.frame.id;
    const asked = cdp.sent
      .filter(({ method }) => method === "Accessibility.getFullAXTree")
      .map(({ params }) => params["frameId"]);
    expect(asked).toHaveLength(2);
    expect(asked).not.toContain(other);
  });
});

describe("a page that may not be read", () => {
  it.each([
    ["https://accounts.google.com/signin", "google-account"],
    ["chrome://settings/", "browser-page"],
    ["https://chromewebstore.google.com/", "extension-store"],
  ])("%s ends before anything of it is asked for", async (url, kind) => {
    const cdp = at(new FakeCdp(capture("search")), url);
    const error = await reading(cdp).result.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PageRefused);
    expect((error as PageRefused).kind).toBe(kind);
    expect(cdp.methods()).toEqual(["Page.getFrameTree"]);
  });

  it("is any page of a private window", async () => {
    const cdp = new FakeCdp(capture("search"));
    await expect(reading(cdp, true).result).rejects.toMatchObject({ kind: "private" });
    expect(cdp.methods()).toEqual(["Page.getFrameTree"]);
  });
});

describe("a page that is not ready or does not stay", () => {
  it("waits for a tree that is tiny beside its page, then reads where things are again", async () => {
    const cdp = new FakeCdp(capture("long"));
    cdp.slowTrees = 3;
    const { waits, result } = reading(cdp);
    expect((await result).elements).toHaveLength(200);
    expect(waits).toEqual([250, 250, 250]);
    expect(cdp.methods().filter((method) => method === "DOMSnapshot.captureSnapshot")).toHaveLength(4);
  });

  it("waits 3 seconds at most", async () => {
    const cdp = new FakeCdp(capture("long"));
    cdp.slowTrees = 1000;
    const { waits, result } = reading(cdp);
    expect((await result).elements).toHaveLength(0);
    expect(waits.reduce((sum, ms) => sum + ms, 0)).toBe(3000);
  });

  it("reads it all again when it went to another document meanwhile", async () => {
    const cdp = new FakeCdp(capture("search"));
    cdp.navigations = 1;
    const page = await reading(cdp).result;
    expect(cdp.methods()).toEqual([...READS, ...READS]);
    expect(page.elements.every(({ facts }) => facts.loaderId.endsWith("-next"))).toBe(true);
  });

  it("gives up when it keeps changing", async () => {
    const cdp = new FakeCdp(capture("search"));
    cdp.navigations = 100;
    const error = await reading(cdp).result.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(WebReadFailed);
    expect((error as WebReadFailed).why).toBe("changed");
    expect(cdp.methods()).toHaveLength(READS.length * 2);
  });

  it("judges the address again when the document it went to is a refused one", async () => {
    const cdp = new FakeCdp(capture("search"));
    cdp.navigations = 1;
    const send = cdp.send.bind(cdp);
    cdp.send = async (method, params) => {
      if (method === "Page.getLayoutMetrics") at(cdp, "https://accounts.google.com/");
      return send(method, params);
    };
    await expect(reading(cdp).result).rejects.toBeInstanceOf(PageRefused);
    expect(cdp.methods()).toEqual([...READS, "Page.getFrameTree"]);
  });

  it("reads again when a frame went away", async () => {
    const cdp = new FakeCdp(capture("frames"));
    cdp.failing.set("Accessibility.getFullAXTree", "rejected");
    expect((await reading(cdp).result).elements).toHaveLength(1);
  });

  it.each(["timeout", "closed"] as const)("passes a %s connection on as it is, and does not read again", async (kind) => {
    const cdp = new FakeCdp(capture("frames"));
    cdp.failing.set("Accessibility.getFullAXTree", kind);
    const error = await reading(cdp).result.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CdpError);
    expect((error as CdpError).kind).toBe(kind);
    expect(cdp.methods()).toHaveLength(3);
  });

  it("fails as unreadable when the answer is not a page", async () => {
    const cdp = new FakeCdp({ ...capture("search"), snapshot: { documents: [], strings: [] } });
    const error = await reading(cdp).result.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(WebReadFailed);
    expect((error as WebReadFailed).why).toBe("unreadable");
  });
});

it("a failed command's message names the command and nothing of the page", () => {
  expect(new CdpError("timeout", "Page.getFrameTree").message).toBe(
    "The browser command Page.getFrameTree failed (timeout).",
  );
});
