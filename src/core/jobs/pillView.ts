// The shape the jobs notch is drawn from (M23's status pill; the jobs notch since M39d). On its
// own in this file, importing nothing, because BOTH sides of the process boundary need it: main
// builds one (core/jobs/pill.ts) and the jobs notch's page draws one (src/renderer/pill/), and
// the page must not pull the job machinery — or anything that knows what SQLite is — into the
// renderer's build to learn a few types.

// The colour, from the most urgent job shown. "notice": no job is shown, only a sentence for a
// moment ("Cancelled. Nothing was sent.").
export type PillMode = "hidden" | "running" | "needs-you" | "failed" | "done" | "notice";

// What a row's button asks main to do. NONE OF THEM APPROVES ANYTHING: "review" opens the
// confirm dialog, where the yes or no is given. "open" (M39d) shows a finished job's result in
// the island.
export type PillAction = "review" | "resume" | "start" | "cancel" | "dismiss" | "open";

// Which app a job is about, for its icon (core/jobs/pill.ts `serviceOfTool`). "app": none of the
// services, or no step yet: the app's own mark.
export type JobService = "gmail" | "calendar" | "slack" | "notion" | "linear" | "github" | "pointing" | "app";

// The status word's colour (docs/M39-plan.md, the colour rule): working is the plain light text
// with a spinner, amber needs you, blue an answer, red didn't work, grey a passing sentence.
export type CompactTone = "working" | "amber" | "blue" | "red" | "grey";

// The compact notch (M39d): one icon and one word for the most urgent job, and "+N" for the rest.
export interface PillCompact {
  // Null for a notice, which has no job and so no icon.
  service: JobService | null;
  word: string;
  tone: CompactTone;
  spinner: boolean;
  // How many other jobs are shown besides this one.
  more: number;
  // The full label, for 4 s after it changed. False: just the icon and a dot.
  full: boolean;
}

export interface PillItem {
  id: string;
  title: string;
  // A job state ("running", "needs-you", …), used only to style the row.
  state: string;
  // One line under the title: what it is waiting for, where it has got to, or how it ended.
  detail: string;
  actions: PillAction[];
  service: JobService;
}

export interface PillView {
  mode: PillMode;
  // What the compact notch says. Null exactly when the mode is hidden.
  compact: PillCompact | null;
  pulse: boolean;
  expanded: boolean;
  muted: boolean;
  items: PillItem[];
  // Is "Clear all" offered at the top-left of the open list (M27's "Dismiss all")? Only while
  // the list is open with at least one done, failed, expired or shown cancelled row in it.
  dismissAll?: boolean;
  // A sentence shown for a moment (a resume that could not happen yet, a cancel), or null/absent.
  notice?: string | null;
  // How tall the window must be for the open list, in CSS pixels, once the page has measured it
  // and main has accepted the figure. Main sizes the window from it; absent until then.
  contentHeight?: number;
}
