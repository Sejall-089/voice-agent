// What the clipboard held at the previous request, for the M36 "not copied since the previous
// request" label (core/llm/prompt.ts, CLIPBOARD_LABEL_UNCHANGED). A sha256, never the text, and
// memory only: never persisted or logged.
//
// ITS OWN OBJECT, OWNED BY THE APP, NOT BY A PLANNER (M37b fix, found while reproducing Sejal's
// live H1). Through M36 this was a field on the planner. The app has built a planner PER JOB since
// M23, so each one started with nothing to compare against, and the label was never sent in the
// app. Every test reused one planner, so none could see it. Now the job runner makes one of these
// and hands the same one to every job's planner (main/jobs/JobRunner.ts).
export class ClipboardMemory {
  private last: string | null = null;

  // Records this request's clipboard hash (null: nothing was on it), and returns the previous
  // request's. Every request swaps, whatever its outcome: an answer, a miss and a refusal are all
  // "the previous request".
  swap(hash: string | null): string | null {
    const previous = this.last;
    this.last = hash;
    return previous;
  }
}
