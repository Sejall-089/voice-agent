// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { HistoryItem } from "../core/history.ts";
import { HISTORY_PAGE_SIZE } from "../core/historyPageSize.ts";
import { HistoryThread } from "./HistoryThread.tsx";

// M38b. The island's history thread, drawn into a real DOM: what it shows when the island opens,
// what "Earlier" reveals and asks for, the marks on each turn, and that an answer's links are
// still only the links the app would open.
//
// WHAT THIS CANNOT SHOW: the 3-line clamp, the thread's height or its scroll position. jsdom does
// no layout. Those are the screenshots (scripts/caption-recon.cjs, look-recon.cjs) and a person.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const item = (id: string, createdAt: number, over: Partial<HistoryItem> = {}): HistoryItem => ({
  id,
  instruction: `instruction ${id}`,
  result: `answer ${id}`,
  state: "done",
  input: "typed",
  createdAt,
  followUp: false,
  recent: true,
  ...over,
});

let host: HTMLDivElement;
let root: Root;
const openResultLink = vi.fn<(url: string) => void>();

beforeEach(() => {
  openResultLink.mockReset();
  (window as unknown as { api: { openResultLink: (url: string) => void } }).api = { openResultLink };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

// Draw the thread and let its first read land.
async function show(
  load: (before?: number) => Promise<HistoryItem[]>,
  refreshKey = 0,
): Promise<void> {
  await act(async () => root.render(<HistoryThread refreshKey={refreshKey} load={load} />));
}

const instructions = (): string[] =>
  [...host.querySelectorAll(".turn-instruction")].map((el) => el.textContent ?? "");
const earlierButton = (): HTMLButtonElement | null =>
  [...host.querySelectorAll("button")].find((b) => b.textContent === "Earlier") ?? null;

describe("what the thread shows when the island opens", () => {
  it("nothing at all when there is no history", async () => {
    await show(() => Promise.resolve([]));
    expect(host.innerHTML).toBe("");
  });

  it("the recent turns, oldest at the top and the newest last (just above the input)", async () => {
    // Main pages newest first.
    await show(() => Promise.resolve([item("c", 3000), item("b", 2000), item("a", 1000)]));
    expect(instructions()).toEqual(["instruction a", "instruction b", "instruction c"]);
    expect(host.textContent).toContain("answer b");
  });

  it("older turns wait behind Earlier, and are not drawn until it is pressed", async () => {
    await show(() =>
      Promise.resolve([item("new", 3000), item("old2", 2000, { recent: false }), item("old1", 1000, { recent: false })]),
    );
    expect(instructions()).toEqual(["instruction new"]);
    expect(earlierButton()).not.toBeNull();
    expect(host.textContent).not.toContain("not used for follow-ups");
  });

  it("with only older turns, only the Earlier button", async () => {
    await show(() => Promise.resolve([item("old", 1000, { recent: false })]));
    expect(instructions()).toEqual([]);
    expect(earlierButton()).not.toBeNull();
  });

  it("with only recent turns and a short page, no Earlier button", async () => {
    await show(() => Promise.resolve([item("a", 1000)]));
    expect(earlierButton()).toBeNull();
  });
});

describe("Earlier", () => {
  it("first reveals the older turns already read, under the divider, oldest at the top, without asking main", async () => {
    const load = vi.fn((_before?: number) =>
      Promise.resolve([item("new", 3000), item("old2", 2000, { recent: false }), item("old1", 1000, { recent: false })]),
    );
    await show(load);
    await act(async () => earlierButton()?.click());

    expect(instructions()).toEqual(["instruction old1", "instruction old2", "instruction new"]);
    expect(host.querySelector(".history-divider")?.textContent).toBe("Older — not used for follow-ups");
    expect(load).toHaveBeenCalledTimes(1);
    // A short page: nothing more to ask for.
    expect(earlierButton()).toBeNull();
  });

  it("after a full page, asks main for the page before the oldest item shown, and adds it above", async () => {
    const first = Array.from({ length: HISTORY_PAGE_SIZE }, (_, n) => item(`r${n}`, 100_000 - n));
    const older = [item("x", 50, { recent: false })];
    const load = vi.fn((before?: number) => Promise.resolve(before === undefined ? first : older));
    await show(load);

    expect(earlierButton()).not.toBeNull();
    await act(async () => earlierButton()?.click());

    expect(load).toHaveBeenLastCalledWith(100_000 - (HISTORY_PAGE_SIZE - 1));
    expect(instructions()[0]).toBe("instruction x");
    expect(earlierButton()).toBeNull();
  });
});

describe("each turn", () => {
  it("says how it was asked", async () => {
    await show(() =>
      Promise.resolve([item("s", 3000, { input: "spoken" }), item("t", 2000, { input: "typed" }), item("u", 1000, { input: null })]),
    );
    const words = [...host.querySelectorAll(".turn-input")].map((el) => el.textContent);
    expect(words).toEqual(["asked", "typed", "said"]);
  });

  it("says how it ended when it did not simply finish, and says nothing for a finished one", async () => {
    await show(() =>
      Promise.resolve([
        item("f", 5000, { state: "failed" }),
        item("c", 4000, { state: "cancelled", result: null }),
        item("i", 3000, { state: "interrupted" }),
        item("e", 2000, { state: "expired" }),
        item("d", 1000, { state: "done" }),
      ]),
    );
    const states = [...host.querySelectorAll(".turn")].map((turn) => turn.querySelector(".turn-state")?.textContent ?? null);
    expect(states).toEqual([null, "timed out", "interrupted", "cancelled", "didn't work"]);
  });

  it("carries the follow-up cue only where main marked it", async () => {
    await show(() => Promise.resolve([item("yes", 2000, { followUp: true }), item("no", 1000, { followUp: false })]));
    const cues = [...host.querySelectorAll(".turn")].map((turn) => turn.querySelector(".turn-followup") !== null);
    expect(cues).toEqual([false, true]);
  });

  it("a click on an answer opens it, and another closes it", async () => {
    await show(() => Promise.resolve([item("a", 1000)]));
    const answer = (): Element => host.querySelector(".turn-answer") as Element;
    expect(answer().classList.contains("clamped")).toBe(true);
    act(() => (answer() as HTMLElement).click());
    expect(answer().classList.contains("clamped")).toBe(false);
    act(() => (answer() as HTMLElement).click());
    expect(answer().classList.contains("clamped")).toBe(true);
  });
});

describe("an answer's text", () => {
  const GITHUB = "https://github.com/example-user/example-repo/issues/3";

  it("links only what the app would open; a click asks main and does not open or close the answer", async () => {
    await show(() =>
      Promise.resolve([item("a", 1000, { result: `Created #3\n${GITHUB}\nalso http://github.com/x and https://evil.example/y` })]),
    );
    const links = [...host.querySelectorAll("a")];
    expect(links.map((a) => a.textContent)).toEqual([GITHUB]);

    act(() => links[0]?.click());
    expect(openResultLink).toHaveBeenCalledWith(GITHUB);
    expect(host.querySelector(".turn-answer")?.classList.contains("clamped")).toBe(true);
  });

  it("is never parsed as markup — an instruction's or an answer's", async () => {
    await show(() =>
      Promise.resolve([item("a", 1000, { instruction: "<b>hi</b>", result: '<img src=x onerror="alert(1)">' })]),
    );
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector("b")).toBeNull();
    expect(host.textContent).toContain('<img src=x onerror="alert(1)">');
  });
});

describe("reading again", () => {
  it("a new refreshKey reads the thread again and closes what was opened", async () => {
    let pages = [[item("a", 1000)], [item("b", 2000), item("a", 1000)]];
    const load = vi.fn(() => Promise.resolve(pages.shift() ?? []));
    await show(load, 0);
    await show(load, 1);
    expect(load).toHaveBeenCalledTimes(2);
    expect(instructions()).toEqual(["instruction a", "instruction b"]);
    pages = [];
  });

  it("an earlier read answering late never overwrites a later one", async () => {
    // The real read crosses IPC to main, so the fake is async, with the first read slower than
    // the second (CLAUDE.md: a fake must be async where the real thing is, or ordering is untested).
    let resolveSlow: (page: HistoryItem[]) => void = () => undefined;
    const slow = new Promise<HistoryItem[]>((resolve) => (resolveSlow = resolve));
    const reads = [slow, new Promise<HistoryItem[]>((resolve) => setTimeout(() => resolve([item("new", 2000)]), 5))];
    const load = vi.fn(() => reads.shift() ?? Promise.resolve([]));

    await show(load, 0);
    await show(load, 1);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(instructions()).toEqual(["instruction new"]);

    await act(async () => resolveSlow([item("stale", 1000)]));
    expect(instructions()).toEqual(["instruction new"]);
  });

  it("a read that fails shows nothing, and throws nothing", async () => {
    await show(() => Promise.reject(new Error("no handler")));
    expect(host.innerHTML).toBe("");
  });
});
