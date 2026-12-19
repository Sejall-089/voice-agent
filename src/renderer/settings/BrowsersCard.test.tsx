// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { BrowsersReply, BrowsersView } from "../../core/settingsForm.ts";
import { BrowsersCard } from "./BrowsersCard.tsx";

// M45e. The browsers card: what it says before and after it is added, and that it only ever asks main. What adding does is
// tests/browser/setup.test.ts.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | null = null;
let root: Root | null = null;
afterEach(() => {
  if (root !== null) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.useRealTimers();
});

const OFF: BrowsersView = {
  on: false, folder: "C:\\data\\browser\\extension",
  browsers: [{ id: "brave", name: "Brave", extensions: "brave://extensions", state: "none" }],
};
const ON: BrowsersView = { ...OFF, on: true };
const connected: BrowsersView = { ...ON, browsers: [{ ...ON.browsers[0]!, state: "connected" }] };

async function mount(first: BrowsersView, reply: BrowsersReply | null = { view: ON, sentence: null }) {
  const calls: string[] = [];
  const now = { view: first };
  (window as unknown as { settings: unknown }).settings = {
    browsers: () => Promise.resolve((calls.push("look"), now.view)),
    browsersAdd: () => Promise.resolve((calls.push("add"), reply)),
    browsersRemove: () => Promise.resolve((calls.push("remove"), { view: OFF, sentence: "Removed." })),
    browsersCopy: (what: string) => Promise.resolve((calls.push(`copy ${what}`), { copied: what !== "msedge" })),
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<BrowsersCard first={first} spot={{ card: "browsers", n: 1 }} />));
  return { calls, now };
}

const text = (): string => host!.textContent ?? "";
const button = (label: string): HTMLButtonElement | undefined => [...host!.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const press = (label: string): Promise<void> => act(async () => button(label)!.click());

describe("the browsers card", () => {
  it("before: what it does and what it means, one button, and nothing looked for", async () => {
    vi.useFakeTimers();
    const { calls } = await mount(OFF);
    expect(text()).toContain("Cancel on that bar stops it");
    expect(text()).toContain("another program running as you on this PC could use it too");
    expect(text()).toContain("Not set up");
    expect([button("Load unpacked"), button("Remove"), host!.querySelector("ol")]).toEqual([undefined, undefined, null]);
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(calls).toEqual([]);
  });

  it("added: the steps, with each address to copy", async () => {
    const { calls } = await mount(OFF);
    await press("Add to your browser");
    expect(host!.querySelectorAll("ol li").length).toBe(3);
    expect(text()).toContain("Brave: Not added");
    await press("Copy for Brave");
    expect(button("Copied")).toBeDefined();
    await press("Copy the folder's address");
    expect(calls).toEqual(["add", "copy brave", "copy folder"]);
  });

  it("a browser that connects is shown without another press", async () => {
    vi.useFakeTimers();
    const { now } = await mount(ON);
    now.view = connected;
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(text()).toContain("Connected: Brave");
    expect(text()).toContain("Brave: Connected");
    now.view = { ...ON, browsers: [{ ...ON.browsers[0]!, state: "old" }] };
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(text()).toContain("an older version");
  });

  it("removed: the steps go, and it says what is left to do; a failure is said", async () => {
    const { calls } = await mount(connected);
    await press("Remove");
    expect(calls).toEqual(["remove"]);
    expect([text().includes("Removed."), button("Add to your browser") !== undefined, host!.querySelector("ol")]).toEqual([true, true, null]);
    await act(() => root!.unmount());
    root = null;
    await mount(OFF, null);
    await press("Add to your browser");
    expect(text()).toContain("That didn't work.");
  });
});
