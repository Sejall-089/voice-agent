// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { SettingsPayload, SpendLimitReply } from "../../core/settingsForm.ts";
import type { SpendView } from "../../core/spend.ts";
import { SpendingCard } from "./SpendingCard.tsx";

// M42d. The spending card on Status: what it says, and that it sends what was typed. What a limit may be
// is main's to decide (tests/settingsHandlers.test.ts).

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | null = null;
let root: Root | null = null;
afterEach(() => {
  if (root !== null) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
});

const SPEND: SpendView = { usd: 1.234, unpriced: 0, since: null, limit: null, reached: false };

async function mount(spend: Partial<SpendView> = {}, reply: SpendLimitReply = { ok: true, sentence: null }) {
  const calls: unknown[][] = [];
  let current = { ...SPEND, ...spend };
  (window as unknown as { settings: unknown }).settings = {
    setSpendLimit: (typed: string | null) => {
      calls.push(["setSpendLimit", typed]);
      return Promise.resolve(reply);
    },
    help: (id: string) => Promise.resolve(void calls.push(["help", id])),
  };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  const draw = (): void =>
    root!.render(
      <SpendingCard
        payload={{ spend: current } as unknown as SettingsPayload}
        spot={null}
        reload={async () => {
          calls.push(["reload"]);
          draw();
        }}
      />,
    );
  await act(async () => draw());
  return { calls, next: (view: Partial<SpendView>) => void (current = { ...current, ...view }) };
}

const text = (): string => host!.textContent ?? "";
const input = (): HTMLInputElement => host!.querySelector("input")!;
const button = (label: string): HTMLButtonElement | undefined =>
  [...host!.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const press = async (label: string): Promise<void> => act(async () => button(label)!.click());
const type = async (value: string): Promise<void> =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), value);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });

describe("the spending card", () => {
  it("says the amount is an estimate, for this PC, and where OpenAI's own figure is", async () => {
    const { calls } = await mount({ since: "15 December" });
    expect(text()).toContain("About $1.23 this month");
    expect(text()).toContain("own estimate, for this PC, counted since 15 December.");
    expect(text()).not.toContain("price isn't known");
    await press("See what OpenAI counts");
    expect(calls).toEqual([["help", "openai-usage"]]);
  });

  it("a fraction of a cent isn't nothing, and requests with no price are named", async () => {
    await mount({ usd: 0.004, unpriced: 2 });
    expect(text()).toContain("Less than $0.01 this month");
    expect(text()).toContain("2 requests aren't in it");
  });

  it("with no limit: nothing to turn off, and nothing to save until something is typed", async () => {
    const { calls } = await mount();
    expect(input().value).toBe("");
    expect(button("Turn off")).toBeUndefined();
    expect(button("Save")!.disabled).toBe(true);
    await type("5");
    await press("Save");
    expect(calls).toEqual([["setSpendLimit", "5"], ["reload"]]);
  });

  it("a refused amount stays in the box with main's sentence, and nothing is reloaded", async () => {
    const { calls } = await mount({}, { ok: false, sentence: "Type an amount in dollars, like 5 or 2.50." });
    await type("lots");
    await press("Save");
    expect(input().value).toBe("lots");
    expect(host!.querySelector('[role="status"]')!.textContent).toContain("Type an amount in dollars");
    expect(calls).toEqual([["setSpendLimit", "lots"]]);
  });

  it("a saved limit is shown as saved, says what it does, and can be turned off", async () => {
    const { calls, next } = await mount({ limit: 5 });
    expect(input().value).toBe("5.00");
    expect(text()).toContain("New instructions are refused once it's reached.");
    next({ limit: null });
    await press("Turn off");
    expect(calls).toEqual([["setSpendLimit", null], ["reload"]]);
    expect(input().value).toBe("");
  });

  it("reached: says so", async () => {
    await mount({ limit: 1, reached: true });
    expect(text()).toContain("Reached: new instructions are refused until next month");
  });

  it("reads the figure again when the window comes back to the front", async () => {
    const { calls, next } = await mount();
    next({ usd: 2 });
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(calls).toEqual([["reload"]]);
    expect(text()).toContain("About $2.00 this month");
  });
});
