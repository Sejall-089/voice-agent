import { losesWhatWasRead } from "./chain.ts";
import type { PlannedStep, Tool, ToolChoice } from "./types.ts";

// When an answer is worth asking for once more (the 50-task test, 2026-12-27).
//
// The planner already asks twice in two cases: several calls at once (core/llm/toolChoice.ts) and a request for later planned for now
// (tools/createRoutine.ts, FOR_LATER). This is the third: the answer plainly isn't what she asked for, by a rule in code, and the model
// gets it right most of the time. One fixed sentence is added after her own words, naming what was missing.
//
// ONE EXTRA ASK PER REQUEST, whichever of the three applies: the planner never asks a third time. Whatever comes back the second time goes
// down the ordinary path, with every check and gate. So this can only cost a second, and can never let anything through.
export type AskAgain = { why: "not what was read"; sentence: string };

export const SEND_WHAT_WAS_READ =
  "(The message must hold what the earlier step reads. Put {step1} in `notes`, or the number of the step that reads it; don't describe it in your own words.)";

export function askAgain(
  instruction: string,
  choice: ToolChoice,
  tools: readonly Pick<Tool, "name" | "risk" | "askedWithCreateBy">[],
  canonical: (name: string) => string,
): AskAgain | null {
  if (choice.kind === "plan") {
    const steps: PlannedStep[] = choice.steps.map((step) => ({ ...step, tool: canonical(step.tool) }));
    return losesWhatWasRead(instruction, steps, tools) ? { why: "not what was read", sentence: SEND_WHAT_WAS_READ } : null;
  }
  return null;
}
