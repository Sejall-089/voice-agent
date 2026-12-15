import { describe, expect, it } from "vitest";
import { ConnectTiming } from "../src/core/llm/realtime/connectTiming.ts";

// M42 live finding F4: the log says which connect step stalled, and how long each took.
function clock(start = 1_000) {
  const c = { t: start, now: () => c.t };
  return c;
}

describe("ConnectTiming", () => {
  it("names the socket when it never opened", () => {
    const c = clock();
    const timing = new ConnectTiming(c.now);
    c.t += 5_003;
    expect(timing.failed("timeout")).toBe("(timeout) after 5003 ms: the socket hadn't opened");
  });

  it("names the session set-up when the socket opened and the session didn't come", () => {
    const c = clock();
    const timing = new ConnectTiming(c.now);
    c.t += 4_120;
    timing.socketOpened();
    c.t += 883;
    expect(timing.failed("timeout")).toBe("(timeout) after 5003 ms: the socket opened at 4120 ms, the session wasn't set up");
  });

  it("says how long a connection took, each step once", () => {
    const c = clock();
    const timing = new ConnectTiming(c.now);
    c.t += 640;
    timing.socketOpened();
    c.t += 100;
    timing.socketOpened();
    c.t += 72;
    timing.sessionReady();
    c.t += 5_000;
    expect(timing.connected()).toBe("connected in 812 ms (socket open at 640 ms)");
  });

  it("keeps the error's code as given", () => {
    const c = clock();
    const timing = new ConnectTiming(c.now);
    c.t += 230;
    expect(timing.failed("http_401")).toBe("(http_401) after 230 ms: the socket hadn't opened");
  });
});
