// M39b. A chain's steps, as the notch lists them: each step's line (the preview's own words), a
// hand on a step that may ask for your OK, a tick when one has finished, and a spinner on the one
// running. Until M39 the plan was one block of narration text and each step replaced it; the list
// keeps the whole plan in view and moves through it.
//
// Built by the planner from what it already knows, never from a model's text: the labels are the
// preview's (core/chain.ts previewLabels), and whether a step may ask is its tool's risk tier as
// declared in code (core/risk.ts).

import { previewLabels } from "../chain.ts";
import type { PlannedStep, Tool } from "../types.ts";

export interface StepsView {
  // Each step's line, in order, without its number.
  labels: string[];
  // Whether each step's tool may ask for your OK (its declared tiers include `dangerous`).
  asksOk: boolean[];
  // The step running now, from 0; null before the first starts and after the last ends.
  running: number | null;
  // How many steps have finished, from the first.
  done: number;
}

type StepSource = Pick<Tool, "name" | "planPhrase" | "risk">;

function mayAsk(tool: StepSource | undefined): boolean {
  if (tool === undefined) return false;
  return typeof tool.risk === "string" ? tool.risk === "dangerous" : tool.risk.tiers.includes("dangerous");
}

// The list as the preview shows it: nothing running, nothing done.
export function stepsView(steps: readonly PlannedStep[], tools: readonly StepSource[]): StepsView {
  return {
    labels: previewLabels(steps, tools),
    asksOk: steps.map((step) => mayAsk(tools.find((tool) => tool.name === step.tool))),
    running: null,
    done: 0,
  };
}

// Step `index` (from 0) has started: every step before it has finished.
export function stepStarted(view: StepsView, index: number): StepsView {
  return { ...view, running: index, done: index };
}

// Step `index` has finished: it and every step before it are done, and nothing runs until the next
// starts.
export function stepFinished(view: StepsView, index: number): StepsView {
  return { ...view, running: null, done: index + 1 };
}
