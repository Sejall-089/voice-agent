// What the app says about its own updates (M42f). The decisions are in src/main/updates.ts.

export type UpdateState =
  // Run from source: there is nothing to install over.
  | { kind: "off" }
  // Not looked yet, this run.
  | { kind: "waiting" }
  | { kind: "checking" }
  | { kind: "current" }
  | { kind: "downloading"; version: string }
  // Downloaded and checked. Installed only when the person restarts or quits.
  | { kind: "ready"; version: string }
  | { kind: "failed" };

export interface UpdateView {
  // The version running now.
  version: string;
  state: UpdateState;
  sentence: string;
}

export function updateSentence(state: UpdateState): string {
  switch (state.kind) {
    case "off":
      return "Updates are off when it runs from source.";
    case "waiting":
      return "It looks for updates by itself, once a day.";
    case "checking":
      return "Looking for an update…";
    case "current":
      return "It's up to date.";
    case "downloading":
      return `Downloading version ${state.version}…`;
    case "ready":
      return `Version ${state.version} is ready. It installs when you restart or quit Voice Agent.`;
    case "failed":
      return "I couldn't get an update just now. I'll try again by myself.";
  }
}

// The notch's line, shown once a run.
export function updateNotice(version: string): string {
  return `Version ${version} is ready.`;
}

// Once, at the first start of a new version: it came back with no window, so something has to say so.
export function updatedNotice(version: string): string {
  return `Updated to version ${version}.`;
}

// The version that ran last, in the settings table.
export const LAST_VERSION = "app.lastVersion";

export const RESTART_TO_UPDATE = "Restart to update";
export const UPDATE_BUSY = "Something is still running. Restart to update when it's finished.";
// M47c. The commonest of them, by name: a routine's message can wait a day, and a restart would lose it.
export const UPDATE_ROUTINE_WAITING = "A routine is waiting for your OK. Answer it in the jobs notch, then restart to update.";
export const UPDATE_NOT_READY = "That update isn't ready any more. I'll get it again.";

export type RestartToUpdateReply = { restarting: true } | { restarting: false; sentence: string } | null;
