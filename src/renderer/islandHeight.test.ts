// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { observeIslandHeight } from "./islandHeight.ts";

// M38a. The page's report of the height the island needs.

function fakeObserver() {
  const instances: { fire: () => void; observed: Element[]; disconnected: boolean }[] = [];
  class Fake {
    observed: Element[] = [];
    disconnected = false;
    constructor(private readonly callback: () => void) {
      instances.push(this as unknown as (typeof instances)[number]);
    }
    fire(): void {
      this.callback();
    }
    observe(target: Element): void {
      this.observed.push(target);
    }
    disconnect(): void {
      this.disconnected = true;
    }
  }
  return { Fake, instances };
}

function elementOfHeight(): { element: HTMLElement; setHeight: (h: number) => void } {
  const element = document.createElement("div");
  let height = 0;
  element.getBoundingClientRect = () => ({ height, width: 640 }) as DOMRect;
  return { element, setHeight: (h) => (height = h) };
}

describe("observeIslandHeight", () => {
  it("reports the wrapper's height, rounded up, each time it changes — and only when it changes", () => {
    const { Fake, instances } = fakeObserver();
    const { element, setHeight } = elementOfHeight();
    const reports: number[] = [];
    observeIslandHeight(element, (h) => reports.push(h), Fake);
    expect(instances[0]?.observed).toEqual([element]);

    setHeight(120.2);
    instances[0]?.fire();
    instances[0]?.fire(); // the same size again: no second report
    setHeight(340);
    instances[0]?.fire();
    expect(reports).toEqual([121, 340]);
  });

  it("never reports a zero height (a hidden or not-yet-laid-out page)", () => {
    const { Fake, instances } = fakeObserver();
    const { element } = elementOfHeight();
    const reports: number[] = [];
    observeIslandHeight(element, (h) => reports.push(h), Fake);
    instances[0]?.fire();
    expect(reports).toEqual([]);
  });

  it("stops when asked", () => {
    const { Fake, instances } = fakeObserver();
    const stop = observeIslandHeight(elementOfHeight().element, () => undefined, Fake);
    stop();
    expect(instances[0]?.disconnected).toBe(true);
  });

  it("with no ResizeObserver (jsdom) it does nothing and does not throw", () => {
    const stop = observeIslandHeight(elementOfHeight().element, () => undefined, undefined);
    expect(() => stop()).not.toThrow();
  });
});
