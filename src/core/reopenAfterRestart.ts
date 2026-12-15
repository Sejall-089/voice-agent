// M42 live finding F3. "Restart now" closed the Voice Agent window, and the new copy opened nothing:
// Settings opens by itself at start only while setup or the OpenAI key is missing. On a PC that was
// set up, the restart looked like nothing had happened.
//
// So the page says where it was when Restart now was pressed, and the next start opens the window
// there, once. The place comes from the renderer over IPC, so it is checked here like any other
// input: a known page and, if any, a known card. Anything else is not remembered.

import { SETTINGS_PAGES, type SettingsPage } from "./notch/look.ts";
import type { SettingsStore } from "./settings.ts";

export const REOPEN_AFTER_RESTART = "app.reopenAfterRestart";

// The cards a Restart now can be pressed from, and the ones a "Set up" button can light.
const CARDS = new Set(["voice", "chrome", "openai", "slack", "linear", "github", "calendar", "pointing", "spending"]);

export interface ReopenTarget {
  page: SettingsPage;
  card: string | null;
}

export function readReopenTarget(value: unknown): ReopenTarget | null {
  if (typeof value !== "object" || value === null) return null;
  const { page, card } = value as Record<string, unknown>;
  if (typeof page !== "string" || !(SETTINGS_PAGES as readonly string[]).includes(page)) return null;
  if (card !== undefined && card !== null && (typeof card !== "string" || !CARDS.has(card))) return null;
  return { page: page as SettingsPage, card: typeof card === "string" ? card : null };
}

export function rememberReopen(store: SettingsStore, value: unknown): void {
  const target = readReopenTarget(value);
  if (target !== null) store.set(REOPEN_AFTER_RESTART, JSON.stringify(target));
}

// Once: read and forgotten. A value that does not read back as a target (another version's, a
// broken one) is forgotten too, and opens nothing.
export function takeReopen(store: SettingsStore): ReopenTarget | null {
  const raw = store.get(REOPEN_AFTER_RESTART);
  if (raw === null || raw === "") return null;
  store.set(REOPEN_AFTER_RESTART, "");
  try {
    return readReopenTarget(JSON.parse(raw));
  } catch {
    return null;
  }
}
