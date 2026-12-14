// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { updateSentence, type RestartToUpdateReply, type UpdateState, type UpdateView } from "../../core/updates.ts";
import { UpdateRow } from "./UpdateRow.tsx";

// M42f. The version row on Status. What may be installed, and when, is main's (tests/updates.test.ts).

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

const view = (state: UpdateState): UpdateView => ({ version: "1.0.0-beta.1", state, sentence: updateSentence(state) });
const READY: UpdateState = { kind: "ready", version: "1.0.0-beta.2" };

async function mount(first: UpdateState, reply: RestartToUpdateReply = { restarting: true }, now: UpdateState = first) {
  const main = { now: view(now), calls: [] as string[] };
  (window as unknown as { settings: unknown }).settings = {
    updates: async () => (main.calls.push("updates"), main.now),
    checkForUpdates: async () => (main.calls.push("check"), main.now),
    restartToUpdate: async () => (main.calls.push("restart"), reply),
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<UpdateRow first={view(first)} />));
  return main;
}
const button = (): HTMLButtonElement | null => host!.querySelector("button");
const text = (): string => host!.querySelector("p")!.textContent ?? "";

describe("the version row", () => {
  it("names the version and what is known of the next one", async () => {
    await mount({ kind: "current" });
    expect(text()).toBe("Version 1.0.0-beta.1It's up to date.");
    expect(button()?.textContent).toBe("Check now");
  });

  it("from source: the version, and no button", async () => {
    await mount({ kind: "off" });
    expect(button()).toBeNull();
  });

  it("Check now, then follows the download until Restart to update can be pressed", async () => {
    vi.useFakeTimers();
    const main = await mount({ kind: "waiting" });
    main.now = view({ kind: "downloading", version: "1.0.0-beta.2" });
    await act(async () => button()!.click());
    expect(text()).toContain("Downloading version 1.0.0-beta.2…");
    expect(button()!.disabled).toBe(true);
    main.now = view(READY);
    await act(async () => void (await vi.advanceTimersByTimeAsync(2000)));
    expect(button()!.textContent).toBe("Restart to update");
    const asked = main.calls.length;
    await act(async () => void (await vi.advanceTimersByTimeAsync(10_000)));
    expect(main.calls).toHaveLength(asked);
    await act(async () => button()!.click());
    expect(main.calls).toContain("restart");
  });

  it("what main knows NOW, not what it knew when the window opened", async () => {
    vi.useFakeTimers();
    const main = await mount({ kind: "waiting" }, { restarting: true }, READY);
    expect(button()!.textContent).toBe("Restart to update");
    expect(main.calls).toEqual(["updates"]);
  });

  it("one that arrives while the page is open shows up by itself", async () => {
    vi.useFakeTimers();
    const main = await mount({ kind: "current" });
    expect(button()!.textContent).toBe("Check now");
    main.now = view(READY);
    await act(async () => void (await vi.advanceTimersByTimeAsync(16_000)));
    expect(button()!.textContent).toBe("Restart to update");
  });

  it("says why when it can't restart now", async () => {
    await mount(READY, { restarting: false, sentence: "Something is still running. Restart to update when it's finished." });
    await act(async () => button()!.click());
    expect(text()).toContain("Something is still running.");
    expect(button()!.textContent).toBe("Restart to update");
  });
});
