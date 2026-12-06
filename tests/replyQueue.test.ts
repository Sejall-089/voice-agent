import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReplyQueue } from "../src/main/uia/replyQueue.ts";

// The UIA host's replies matched to their requests (taskbar pointing, live finding 0.1).
//
// Sejal's 0.1: "where's the file menu?" in Notepad answered "I can't point inside this window yet"
// and the terminal said "[pointing] taskbar not read". Driven by hand
// (scripts/taskbar-host-repro.ts) the same host read Notepad (26) and the taskbar (34) every time.
// The difference was load (Piper took 9.3 s for one line in that run): a request timed out, was
// removed from the queue, and its late line went to the next request.

const late = (): Error => new Error("took too long");

describe("the host's replies reach the request that asked", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("in order, one line each", async () => {
    const replies = new ReplyQueue();
    const a = replies.next(5000, late);
    const b = replies.next(5000, late);
    replies.deliver("PROBE 26 Tm90ZXBhZA==");
    replies.deliver("ENUM e30=");
    await expect(a).resolves.toBe("PROBE 26 Tm90ZXBhZA==");
    await expect(b).resolves.toBe("ENUM e30=");
  });

  it("a request that timed out keeps its place: its late line never goes to the next request", async () => {
    const replies = new ReplyQueue();
    const probe = replies.next(5000, late);
    vi.advanceTimersByTime(5000);
    await expect(probe).rejects.toThrow("took too long");

    // The taskbar read is sent at once, before the probe's late line arrives (0.1's order).
    const tray = replies.next(20_000, late);
    let got: string | null = null;
    void tray.then((line) => (got = line));
    replies.deliver("PROBE 26 Tm90ZXBhZA==");
    await Promise.resolve();
    expect(got).toBeNull();

    replies.deliver("TRAY e30=");
    await expect(tray).resolves.toBe("TRAY e30=");
    expect(replies.owed).toBe(0);
  });

  it("the live run's order: snapshot late, then probe and taskbar each get their own", async () => {
    const replies = new ReplyQueue();
    const fg = replies.next(5000, late);
    vi.advanceTimersByTime(5000);
    await expect(fg).rejects.toThrow();
    const probe = replies.next(5000, late);
    const tray = replies.next(20_000, late);
    replies.deliver("FG 327914");
    replies.deliver("PROBE 26 Tm90ZXBhZA==");
    replies.deliver("TRAY e30=");
    await expect(probe).resolves.toBe("PROBE 26 Tm90ZXBhZA==");
    await expect(tray).resolves.toBe("TRAY e30=");
  });

  it("a late line with nobody else waiting is taken and dropped, and the next request is not shifted", async () => {
    const replies = new ReplyQueue();
    const probe = replies.next(5000, late);
    vi.advanceTimersByTime(5000);
    await expect(probe).rejects.toThrow();
    expect(replies.owed).toBe(1);
    replies.deliver("PROBE 26 Tm90ZXBhZA==");
    expect(replies.owed).toBe(0);
    const next = replies.next(5000, late);
    replies.deliver("CHECK 1 0 0 10 10");
    await expect(next).resolves.toBe("CHECK 1 0 0 10 10");
  });

  it("a host that dies fails everything still waiting, and an abandoned request is not told twice", async () => {
    const replies = new ReplyQueue();
    const timedOut = vi.fn(late);
    const a = replies.next(5000, timedOut);
    vi.advanceTimersByTime(5000);
    await expect(a).rejects.toThrow("took too long");
    const b = replies.next(5000, late);
    replies.failAll(new Error("stopped"));
    await expect(b).rejects.toThrow("stopped");
    expect(timedOut).toHaveBeenCalledTimes(1);
    expect(replies.owed).toBe(0);
  });
});
