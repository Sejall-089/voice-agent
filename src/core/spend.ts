import type { SettingsStore } from "./settings.ts";

// M42d. What this month has cost, as this app estimates it (core/llm/usage.ts), kept across restarts,
// and an optional monthly limit that is off by default.
//
// ONLY TOTALS ARE STORED: a month, an amount, a count of requests with no known price, and the day
// counting began. Never what was asked, which model, or when each request was made.
//
// The total is also held in memory, so a write that fails can't quietly lift the limit for this run.

export const SPEND_MONTH = "spend.month";
export const SPEND_LIMIT = "spend.limit";

export const MAX_LIMIT_USD = 99_999.99;

export interface SpendView {
  usd: number;
  // Requests whose model has no price here: not in `usd`.
  unpriced: number;
  // The day counting began, when that is inside this month ("15 December"); null once a whole month
  // has been counted from its start.
  since: string | null;
  // USD a month, or null for no limit.
  limit: number | null;
  reached: boolean;
}

interface Month {
  // "2026-12", in this PC's own time.
  month: string;
  usd: number;
  unpriced: number;
  // "2026-12-15", only in the month the app first counted.
  since: string | null;
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December",
] as const;

const two = (n: number): string => String(n).padStart(2, "0");
const monthOf = (date: Date): string => `${date.getFullYear()}-${two(date.getMonth() + 1)}`;

// "$1.50", "less than $0.01", "$0.00".
export function usdLabel(usd: number): string {
  if (usd > 0 && usd < 0.01) return "less than $0.01";
  return `$${usd.toFixed(2)}`;
}

// What was typed as a limit: dollars, with at most two decimals. Null for anything else, and for nothing
// ("0" would refuse every instruction: turning the limit off is its own button).
export function parseLimit(text: string): number | null {
  const match = /^\$?\s*(\d{1,5}(?:\.\d{1,2})?)$/.exec(text.trim());
  if (match === null) return null;
  const value = Number(match[1]);
  return value >= 0.01 ? value : null;
}

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

function readMonth(text: string | null): Month | null {
  if (text === null) return null;
  try {
    const { month, usd, unpriced, since } = JSON.parse(text) as Record<string, unknown>;
    if (typeof month !== "string" || !/^\d{4}-\d{2}$/.test(month) || !isCount(usd) || !isCount(unpriced)) return null;
    return { month, usd, unpriced, since: typeof since === "string" && /^\d{4}-\d{2}-\d{2}$/.test(since) ? since : null };
  } catch {
    return null;
  }
}

export class SpendLedger {
  private held: Month | null;

  constructor(
    private readonly store: SettingsStore,
    private readonly now: () => Date = () => new Date(),
    private readonly log: (line: string) => void = () => undefined,
  ) {
    this.held = readMonth(store.get(SPEND_MONTH));
  }

  // One request. `costUsd` is null when its model has no price.
  add(costUsd: number | null): void {
    const month = this.current();
    this.held = {
      ...month,
      usd: month.usd + (costUsd ?? 0),
      unpriced: month.unpriced + (costUsd === null ? 1 : 0),
    };
    try {
      this.store.set(SPEND_MONTH, JSON.stringify(this.held));
    } catch {
      this.log("[spend] this month's total couldn't be saved: it is kept until the app closes");
    }
  }

  limit(): number | null {
    return parseLimit(this.store.get(SPEND_LIMIT) ?? "");
  }

  setLimit(limit: number | null): void {
    this.store.set(SPEND_LIMIT, limit === null ? "" : limit.toFixed(2));
  }

  reached(): boolean {
    const limit = this.limit();
    return limit !== null && this.current().usd >= limit;
  }

  view(): SpendView {
    const { usd, unpriced, since } = this.current();
    return { usd, unpriced, since: since === null ? null : dayLabel(since), limit: this.limit(), reached: this.reached() };
  }

  // This month's totals. A different month is a new one, whichever way the clock moved: a total that
  // only ever followed the clock forward would be stuck for years after one wrong date.
  private current(): Month {
    const now = this.now();
    const month = monthOf(now);
    if (this.held !== null && this.held.month === month) return this.held;
    const first = this.held === null && now.getDate() > 1;
    return { month, usd: 0, unpriced: 0, since: first ? `${month}-${two(now.getDate())}` : null };
  }
}

function dayLabel(day: string): string {
  const [, month, date] = day.split("-");
  return `${Number(date)} ${MONTHS[Number(month) - 1] ?? ""}`.trim();
}

// What a refused press says. The button beside it opens the limit (core/notch/look.ts).
export function limitReachedSentence(limit: number): string {
  return `You've reached your ${usdLabel(limit)} limit for this month.`;
}
