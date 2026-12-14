import type { SettingsStore } from "./settings.ts";

// M42c. THE GUIDED SETUP a new person sees in the Voice Agent window: their OpenAI key, a microphone
// check, one instruction, privacy. (core/setup.ts is something else: "Slack isn't set up yet".)
//
// Where they are is written down, because saving the key restarts the app and it has to carry on at the
// microphone. Once it is finished or skipped it doesn't come back by itself; Status can open it again.

export const SETUP_STEPS = ["key", "microphone", "try", "privacy"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

const STORED_AS = "setup.step";
const DONE = "done";

const isStep = (value: unknown): value is SetupStep => (SETUP_STEPS as readonly unknown[]).includes(value);

// The step to open on, or null for none. `noKey`: nothing can be planned without one, so with no key the
// only step to be on is the first. Someone who had a key before this existed is never shown it.
export function setupStep(store: SettingsStore, noKey: boolean): SetupStep | null {
  const stored = store.get(STORED_AS);
  if (stored === DONE) return null;
  if (noKey) return "key";
  // Asked for again with no key, which was then added in Accounts: the key step has nothing left to do.
  if (stored === "key") return "microphone";
  return isStep(stored) ? stored : null;
}

// Null when `step` is not one this app has.
export function readSetupStep(step: unknown): SetupStep | "done" | null {
  return step === DONE || isStep(step) ? step : null;
}

export function saveSetupStep(store: SettingsStore, step: SetupStep | "done"): void {
  store.set(STORED_AS, step);
}
