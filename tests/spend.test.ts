import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { InMemorySettings, type SettingsStore } from "../src/core/settings.ts";
import { createUsageLog, reportUsage, type LLMUsage } from "../src/core/llm/usage.ts";
import { SPEND_LIMIT, SPEND_MONTH, SpendLedger, limitReachedSentence, parseLimit, usdLabel } from "../src/core/spend.ts";
import { createOverLimit } from "../src/main/overLimit.ts";
import { createOnDictateHotkey } from "../src/main/dictate.ts";
import type { ResultLook } from "../src/core/notch/look.ts";

// M42d. The month's total and the limit. The cases that matter are the ones that would let someone
// overspend: a restart, a save that failed, a month that never ends, a price that is missing.

const at = (year: number, month: number, day: number, hour = 12): Date => new Date(year, month - 1, day, hour);
const DEC_1 = at(2026, 12, 1);

function ledger(store: SettingsStore = new InMemorySettings(), start: Date = DEC_1) {
  const clock = { now: start };
  const lines: string[] = [];
  const open = (): SpendLedger => new SpendLedger(store, () => clock.now, (line) => lines.push(line));
  return { store, clock, lines, open, spend: open() };
}

describe("the month's total", () => {
  it("adds up, and is still there after a restart", () => {
    const w = ledger();
    w.spend.add(0.25);
    w.spend.add(0.5);
    const restarted = w.open();
    expect(restarted.view()).toEqual({ usd: 0.75, unpriced: 0, since: null, limit: null, reached: false });
    restarted.add(0.25);
    expect(w.open().view().usd).toBe(1);
  });

  it("starts again with the month, in this PC's own time, also when the app stayed open", () => {
    const w = ledger(undefined, at(2026, 12, 31, 23));
    w.spend.add(3);
    w.clock.now = at(2027, 1, 1, 0);
    expect(w.spend.view().usd).toBe(0);
    w.spend.add(1);
    expect(w.spend.view().usd).toBe(1);
    expect(w.open().view().usd).toBe(1);
  });

  it("a clock that was wrong for a while doesn't hold the total in another year", () => {
    const w = ledger(undefined, at(2031, 5, 2));
    w.spend.add(9);
    w.clock.now = DEC_1;
    expect(w.spend.view().usd).toBe(0);
    w.spend.add(1);
    expect(w.open().view().usd).toBe(1);
  });

  it("says the day counting began, only in the month it did", () => {
    const w = ledger(undefined, at(2026, 12, 15));
    expect(w.spend.view().since).toBe("15 December");
    w.spend.add(1);
    w.clock.now = at(2026, 12, 20);
    expect(w.open().view().since).toBe("15 December");
    w.clock.now = at(2027, 1, 9);
    expect(w.open().view().since).toBeNull();
    expect(ledger(undefined, DEC_1).spend.view().since).toBeNull();
  });

  it("a request with no known price is counted as one, never as free", () => {
    const w = ledger();
    w.spend.add(null);
    w.spend.add(0.1);
    expect(w.spend.view()).toMatchObject({ usd: 0.1, unpriced: 1 });
  });

  it("stores totals only", () => {
    const w = ledger();
    w.spend.add(0.25);
    expect(JSON.parse(w.store.get(SPEND_MONTH)!)).toEqual({ month: "2026-12", usd: 0.25, unpriced: 0, since: null });
  });

  it.each(["", "not json", "null", "7", "{}", '{"month":"2026-12","usd":-4,"unpriced":0}', '{"month":"2026-12","usd":"9","unpriced":0}'])(
    "a stored value it can't read (%s) starts from zero",
    (stored) => {
      const store = new InMemorySettings();
      store.set(SPEND_MONTH, stored);
      expect(ledger(store).spend.view().usd).toBe(0);
    },
  );
});

describe("the limit", () => {
  it("is off until one is set, whatever was spent", () => {
    const w = ledger();
    w.spend.add(5000);
    expect(w.spend.reached()).toBe(false);
  });

  it("is reached at the amount, not only past it; kept across a restart; gone with the month", () => {
    const w = ledger();
    w.spend.setLimit(1);
    w.spend.add(0.75);
    expect(w.spend.reached()).toBe(false);
    w.spend.add(0.25);
    expect(w.spend.reached()).toBe(true);
    expect(w.open().view()).toMatchObject({ limit: 1, reached: true });
    w.clock.now = at(2027, 1, 1);
    expect(w.open().view()).toMatchObject({ limit: 1, reached: false, usd: 0 });
  });

  it("raising it or turning it off applies at once", () => {
    const w = ledger();
    w.spend.add(2);
    w.spend.setLimit(1);
    expect(w.spend.reached()).toBe(true);
    w.spend.setLimit(3);
    expect(w.spend.reached()).toBe(false);
    w.spend.setLimit(1);
    w.spend.setLimit(null);
    expect(w.spend.view()).toMatchObject({ limit: null, reached: false });
    expect(w.store.get(SPEND_LIMIT)).toBe("");
  });

  it("still holds for this run when the total can't be saved, and the log says so", () => {
    // What better-sqlite3 throws on a locked or full disk: its own SqliteError.
    const inner = new InMemorySettings();
    const store: SettingsStore = {
      get: (key) => inner.get(key),
      set: (key, value) => {
        if (key === SPEND_MONTH) throw Object.assign(new Error("database or disk is full"), { name: "SqliteError", code: "SQLITE_FULL" });
        inner.set(key, value);
      },
    };
    const w = ledger(store);
    w.spend.setLimit(1);
    w.spend.add(2);
    expect(w.spend.reached()).toBe(true);
    expect(w.lines).toHaveLength(1);
  });

  it.each([["5", 5], ["$5", 5], [" 2.50 ", 2.5], ["$ 0.01", 0.01], ["99999.99", 99_999.99]])("reads %s", (typed, value) => {
    expect(parseLimit(typed)).toBe(value);
  });

  it.each(["", "0", "0.00", "-5", "5,50", "1.234", "five", "1e3", "Infinity", "100000", "5 dollars", "٥"])("refuses %s", (typed) => {
    expect(parseLimit(typed)).toBeNull();
  });

  it("amounts are written as money, and a fraction of a cent isn't called nothing", () => {
    expect([usdLabel(0), usdLabel(0.004), usdLabel(0.01), usdLabel(1.5)]).toEqual(["$0.00", "less than $0.01", "$0.01", "$1.50"]);
  });
});

describe("what the app's own usage log adds up", () => {
  const PRICES = readFileSync(new URL("../llm-prices.json", import.meta.url), "utf8");
  const call = (model: string): LLMUsage => ({ purpose: "planning", model, promptTokens: 1_000_000, cachedTokens: 0, reasoningTokens: 0, outputTokens: 0 });

  it("every call reaches the month: priced, and not", () => {
    const { spend } = ledger();
    const sink = createUsageLog(PRICES, () => undefined, (cost) => spend.add(cost));
    reportUsage(sink, call("gpt-6.1-terra"));
    reportUsage(sink, { ...call("gpt-transcribe"), promptTokens: 0, audioSeconds: 60 });
    reportUsage(sink, call("gpt-99"));
    expect(spend.view().usd).toBeCloseTo(1.0045, 10);
    expect(spend.view().unpriced).toBe(1);
  });

  it("is counted before it is logged, so a log that fails loses no money", () => {
    const { spend } = ledger();
    const sink = createUsageLog(PRICES, () => { throw new Error("EPIPE"); }, (cost) => spend.add(cost));
    reportUsage(sink, call("gpt-6.1-terra"));
    expect(spend.view().usd).toBeCloseTo(1, 10);
  });
});

describe("at the limit, a press", () => {
  function guard(limit: number | null, usd: number, speech = true) {
    const { spend } = ledger();
    spend.setLimit(limit);
    spend.add(usd);
    const shown: [string, ResultLook | undefined][] = [];
    const spoken: string[] = [];
    const lines: string[] = [];
    const clock = { now: 10_000 };
    const overLimit = createOverLimit({
      spend,
      shell: { showResult: (text, look) => void shown.push([text, look]) },
      speech: speech ? { speak: (text) => void spoken.push(text) } : null,
      now: () => clock.now,
      log: (line) => void lines.push(line),
    });
    return { spend, overLimit, shown, spoken, lines, clock };
  }

  it("is let through with no limit, and below one", () => {
    for (const g of [guard(null, 50), guard(5, 4.99)]) {
      expect(g.overLimit("instruction hotkey")).toBe(false);
      expect([g.shown, g.spoken, g.lines]).toEqual([[], [], []]);
    }
  });

  it("is refused, with the limit's own look, aloud, and in the log", () => {
    const g = guard(5, 5);
    expect(g.overLimit("instruction hotkey")).toBe(true);
    expect(g.shown).toEqual([["You've reached your $5.00 limit for this month.", { kind: "overLimit" }]]);
    expect(limitReachedSentence(5)).toBe(g.shown[0]![0]);
    expect(g.spoken).toHaveLength(1);
    expect(g.lines).toEqual(["[main] instruction hotkey refused - the monthly limit is reached"]);
  });

  it("a held hotkey repeats: refused each time, said once", () => {
    const g = guard(5, 5, false);
    for (let i = 0; i < 20; i += 1) {
      expect(g.overLimit("instruction hotkey")).toBe(true);
      g.clock.now += 500;
    }
    expect(g.shown).toHaveLength(1);
    g.clock.now += 5000;
    expect(g.overLimit("instruction hotkey")).toBe(true);
    expect(g.shown).toHaveLength(2);
  });

  it("dictation: refused before it starts, and only when asked to be", () => {
    const begun: string[] = [];
    const dictation = { begin: () => Promise.resolve(void begun.push("begin")) };
    const accepted: string[] = [];
    const press = (over: boolean): void =>
      createOnDictateHotkey(dictation, null, (who) => void accepted.push(who), undefined, () => over)();
    press(true);
    expect([begun, accepted]).toEqual([[], []]);
    press(false);
    expect([begun, accepted]).toEqual([["begin"], ["dictation"]]);
  });
});
