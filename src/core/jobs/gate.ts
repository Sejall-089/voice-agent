// Where a running instruction may have to WAIT (M23).
//
// Before M23 a planner run went from the model's answer to the last step without stopping for
// anything but a confirm dialog. A job can be told to stop in four more places: before it
// starts (three jobs are already executing), before a step that needs the user present, before
// a confirm nobody is there to answer, and when the user cancels it. The planner does not know
// about jobs, the pill or the cap — it asks this interface, generically, at those points, and
// does what it is told.
//
// THE DEFAULT IS AN OPEN GATE: every question answered "go", at once, without waiting. A
// planner built without one behaves exactly as every milestone before M23 did.

export type GateAnswer =
  | "go"
  // The user cancelled the job. The step is not run.
  | "cancelled"
  // The job waited for the user past its limit. The step is not run.
  | "expired";

export interface StepEntry {
  tool: string;
  // 1-based position in the plan, and the plan's length (1 and 1 for a lone call).
  index: number;
  total: number;
  // `Tool.background === "foreground-only"`: this step needs the user present.
  foregroundOnly: boolean;
  // M44c. A task's step: the run has no fixed length (it ends on `done`, at most 15 steps), so the notch says
  // "Step 3", never "Step 3 of 15", and `total` is not shown.
  openEnded?: boolean;
}

export interface JobGate {
  // Planning is over and steps are about to run. Resolves when this job may execute — at once,
  // or when one of the executing jobs finishes or pauses. `statusOnly`: the plan is a single
  // status question, which never waits and is never listed.
  admit(plan: { tools: readonly string[]; statusOnly: boolean }): Promise<GateAnswer>;
  // Execution has reached this step. For a foreground-only step in a job the user has walked
  // away from, this is where it waits to be resumed. Every `enterStep` that answers "go" is
  // followed by exactly one `leaveStep`.
  enterStep(step: StepEntry): Promise<GateAnswer>;
  leaveStep(): void;
  // This step resolved to a tier that needs a confirm. With the user present: "go", not
  // waited. Otherwise the job waits here — BEFORE the confirm summary is built — and `waited`
  // tells the planner to work out the tier again before it describes anything.
  beforeConfirm(): Promise<{ answer: GateAnswer; waited: boolean }>;
  // Written around the handler call, so a job cut off by the app closing can say whether its
  // step may have gone through or never ran.
  // M47b. What an "expired" answer says: how long this job waited, or that its routine's next run took its place.
  // Absent: the usual sentence (messages.ts EXPIRED).
  expiredText?(): string;
  handlerStarting(): void;
  handlerFinished(): void;
  // M44b. Aborted when the user stops the job (the jobs notch's ×). The task loop reads it before each round
  // and hands it to the model call, so a round in flight is cut off; a lone call has no use for it. Absent on
  // a gate that can never be stopped.
  readonly stopped?: AbortSignal;
  // M44c. What a task's step is showing, as its narration said it ("Step 3: Click View to open its menu."), for
  // the notch's row. In memory only; never logged. Absent on a gate with no row to show it in.
  stepSays?(text: string): void;
  // M44e. A task's run is under way (true) or over (false). While held, the job's row is in the jobs notch and its
  // words go there, it keeps the screen (a click elsewhere does not detach it; the hotkey still does), and a confirm
  // opens in its detached form. Released before the end is shown, so the end comes back to the island. Absent on a
  // gate with no notch.
  holdForTask?(held: boolean): void;
  // M45 F18. Has she paused this job (the hotkey, for something else)? Then it waits here, at "Needs you", until
  // Resume. Asked by the task loop before it looks at or touches a window, so the keyboard is never taken from the bar
  // she is typing in. `waited`: whatever was known before is old.
  waitIfPaused?(): Promise<{ answer: GateAnswer; waited: boolean }>;
  // The same question, answered at once.
  isPaused?(): boolean;
  // Aborted when she presses the hotkey during the step under way (JobManager.pauseAfterStep): a step that only waits
  // for her click ends its wait. One per step, asked for just before it.
  pausing?(): AbortSignal;
}

export const OPEN_GATE: JobGate = {
  admit: () => Promise.resolve("go"),
  enterStep: () => Promise.resolve("go"),
  leaveStep: () => undefined,
  beforeConfirm: () => Promise.resolve({ answer: "go", waited: false }),
  handlerStarting: () => undefined,
  handlerFinished: () => undefined,
};
