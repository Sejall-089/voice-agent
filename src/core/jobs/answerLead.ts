import { statusAnswer } from "./statusAnswer.ts";
import type { JobSummary } from "../types.ts";

// A job waiting for the user leads any typed answer about approvals (M36 follow-up).
//
// The jobStatus routing fix (7253f7a) left one case the prompt could not close: asked "has
// anything asked for my OK" with request-like text on the clipboard ("needs a second pair of eyes
// before Friday"), the model answered in WORDS about the clipboard, 3 of 3 — "Nothing explicitly
// asks for your OK…". Two prompt edits traded one phrasing for another (M28), so this is code.
//
// The case that matters is a job that IS waiting: the notch is amber and has chimed, and a typed
// answer can say the opposite. So when one is, and the question uses approval or waiting words,
// the template's own sentence ("1 job is waiting for you. Open it from the notch at the top of the screen.") goes
// in FRONT of the model's answer. Nothing is replaced, and nothing a model wrote is in the lead.
//
// Firing by mistake costs one TRUE sentence, and only while something really waits. When nothing
// waits, nothing is added: a clipboard answer then contradicts nothing the app holds. That is the
// limit, and it is recorded in spec.md's M36 entry.

// Whole words, case-insensitive. Bare "ok" and "wait" are left out on purpose: "ok, what's this
// error?" and "wait, what does this say?" are not about approvals.
export const APPROVAL_WORDS =
  /\b(?:approve|approves|approved|approving|approval|approvals|confirm|confirmation|my ok|my okay|waiting|pending|stuck|needs? me|needs? my|jobs?|agents?|tasks?|background)\b/i;

// The sentence to put in front of a typed answer, or null to leave the answer alone.
export function jobsLead(instruction: string, jobs: readonly JobSummary[]): string | null {
  if (!jobs.some((job) => job.state === "needs-you")) return null;
  if (!APPROVAL_WORDS.test(instruction)) return null;
  return statusAnswer(jobs).spoken;
}
