// Every sentence the job machinery says about itself (M23). Fixed text built from counts and
// tool NAMES from the registry — never from an instruction, an argument or a result, all of
// which can carry words someone else wrote.

export const EXPIRY_MS = 30 * 60 * 1000;
export const MAX_RUNNING = 3;

// What an expired pause leaves as the step's result, in the log and in the job record.
export const EXPIRED = expiredAfter(EXPIRY_MS);

// M47b. A routine's run waits longer than a job she asked for: she may be out when it is due, and nothing else brings
// it back (the same routine's next run replaces it sooner).
export const ROUTINE_EXPIRY_MS = 24 * 60 * 60 * 1000;

export function expiredAfter(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  const waited = minutes >= 120 ? `${Math.round(minutes / 60)} hours` : `${minutes} minutes`;
  return `That waited ${waited} for you and nobody answered, so it expired. It was not run.`;
}

// M47b. A routine's run that was still waiting for her yes when the next one came.
export const REPLACED_BY_NEXT_RUN = "This was still waiting for you when the routine's next run came, so it was dropped. Nothing was sent.";

export const CANCELLED_BEFORE_START = "Cancelled before it started. Nothing was run.";
export const CANCELLED_BY_YOU = "You cancelled that, so I stopped there.";
// M39d. A lone send or create cancelled while it waited for the user's OK: its handler never
// started, so nothing went out. Said only where that is true (`cancelledWording`).
export const CANCELLED_NOTHING_SENT = "Cancelled. Nothing was sent.";
export const CANCELLED_NOTHING_CREATED = "Cancelled. Nothing was created.";
export const CANCELLED_NOTHING_SAVED = "Cancelled. Nothing was saved.";

// M39d. What a job cancelled at the gate says, chosen by code from the tool's own fixed fields,
// never by a model (CLAUDE.md, M21: say which phase).
//
//   chained      a step of a chain: earlier steps may have done things, so the general
//                "You cancelled that, so I stopped there." stands.
//   confirmLabel the tool's approve button, a fixed string in its code. "Send…" is a send and
//                "Create…" a create. A gated tool with no label gets the shell's default
//                button, "Send", so it is a send too: the dialog it would have shown said so.
//   anything else (a move, a memory change, a tool with no confirm) keeps the general wording.
//
// Only reached where no handler of this run had started (planner.ts `gateStopped`), which is
// what makes "Nothing was sent" true.
export function cancelledWording(input: {
  chained: boolean;
  confirmLabel: string | undefined;
  confirmGated: boolean;
}): string {
  if (input.chained) return CANCELLED_BY_YOU;
  const label = input.confirmLabel ?? (input.confirmGated ? "Send" : "");
  if (/^Send\b/.test(label)) return CANCELLED_NOTHING_SENT;
  if (/^Create\b/.test(label)) return CANCELLED_NOTHING_CREATED;
  if (/^Save\b/.test(label)) return CANCELLED_NOTHING_SAVED;
  return CANCELLED_BY_YOU;
}

export const QUEUED_NOTICE =
  "Three jobs are already running, so this one is queued. It starts when one of them finishes.";

// A detached job reached something that needs the user's screen. Said when the pill's resume
// is refused because the user is in the middle of something else.
export const FOREGROUND_BUSY = "Finish what's open in the bar first, then resume this.";

// What a job cut off by the app closing says. WHICH sentence depends on whether a handler had
// been started and not finished — the only case in which a side effect could have happened
// (CLAUDE.md, M21: "it may have gone through" belongs only where it could have).
export function interruptedText(record: {
  step: number;
  total: number;
  tool: string | null;
  inFlightTool: string | null;
  inFlightStep: number | null;
}): string {
  if (record.inFlightTool !== null && record.inFlightStep !== null) {
    return (
      `Interrupted: the app closed while step ${record.inFlightStep}${ofTotal(record.total)} ` +
      `(${record.inFlightTool}) was running. It may or may not have gone through. ` +
      "Check before trying again."
    );
  }
  if (record.step === 0 || record.tool === null) {
    return "Interrupted: the app closed before anything was run. Nothing was sent.";
  }
  const earlier = record.step > 1 ? " The steps before it had finished." : "";
  return (
    `Interrupted: the app closed before step ${record.step}${ofTotal(record.total)} ` +
    `(${record.tool}) ran. Nothing was sent by that step.${earlier}`
  );
}

// M44c. A task's steps have no fixed count (total 0): "step 3", never "step 3 of 0".
function ofTotal(total: number): string {
  return total > 0 ? ` of ${total}` : "";
}
