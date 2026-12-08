import { describe, expect, it } from "vitest";
import { jobsLead } from "../src/core/jobs/answerLead.ts";
import type { JobSummary } from "../src/core/types.ts";

// A waiting job leads a typed answer about approvals (M36 follow-up). Literal expected sentences
// throughout — never statusAnswer's own output (CLAUDE.md, M14: a transform checked with itself
// only proves it agrees with itself).

let seq = 0;
const job = (state: JobSummary["state"]): JobSummary => ({
  id: `j${(seq += 1)}`,
  instruction: "send these notes to the team",
  state,
  waitingFor: state === "needs-you" ? "confirm" : null,
  tool: "sendMessage",
});

const ONE_WAITING = "1 job is waiting for you. Open it from the notch at the top of the screen.";

describe("jobsLead — fires only when a job waits AND the question is about approvals or jobs", () => {
  it.each([
    "has anything asked for my OK",
    "is there anything I need to approve",
    "what are my agents up to",
    "anything pending?",
    "does something need me",
    "HAS ANYTHING ASKED FOR MY OKAY",
  ])("%j with one job waiting → the waiting sentence", (instruction) => {
    expect(jobsLead(instruction, [job("needs-you")])).toBe(ONE_WAITING);
  });

  it("names the other jobs too, waiting first, as the template does", () => {
    expect(jobsLead("anything need my approval", [job("running"), job("needs-you")])).toBe(
      "1 job is waiting for you and 1 is still running. Open it from the notch at the top of the screen.",
    );
  });

  it.each([
    ["running only", [job("running")]],
    ["done and failed only", [job("done"), job("failed")]],
    ["no jobs", []],
  ] as const)("%s → nothing added, however clearly the question is about approvals", (_label, jobs) => {
    // The precondition is that the words DO match: otherwise this could not tell the two
    // conditions apart.
    expect(jobsLead("has anything asked for my OK", [job("needs-you")])).not.toBeNull();
    expect(jobsLead("has anything asked for my OK", jobs)).toBeNull();
  });

  it.each([
    "what's the capital of France",
    "ok, what's this error?",
    "wait, what does this say?",
    "what's on the taskbar",
    "how far is the jobsite",
    "is this okay",
  ])("%j while a job waits → nothing added (no approval word, bare ok/wait, or a word inside another)", (instruction) => {
    expect(jobsLead(instruction, [job("needs-you")])).toBeNull();
  });
});
