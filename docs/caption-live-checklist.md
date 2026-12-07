# M37 finding 3 (the caption as written) — live verification checklist (by hand)

> **Written 2026-12-07; not run yet.** The caption under the island used to show each sentence
> as rewritten for the voice: "Simple math check:, 15/100 × 240 = 36." for the written "Simple
> math check: (15/100) × 240 = 36." Now it shows the sentence as written wherever one cleans to
> exactly what is being said, and the spoken sentence otherwise (spec.md §9, "M37 finding 3").
>
> A ticked box means **a person at the keyboard watched it happen in the running app**: no test,
> eval or recon script earns a tick here. An open box means *not seen by a person*, not *failing*.
>
> Before starting: restart `npm run dev` after pulling, with the voice on. The caption is the
> smaller line under the answer while the voice speaks; a one-sentence answer has no caption.

- [ ] **1.** Type **"what's 15 percentage of 240?"** (M37's H7). **Expect:** while the voice
      says the working, the caption shows it **with its brackets**, e.g. "Simple math check:
      (15/100) × 240 = 36.", never ":,". The model's wording may differ; what matters is that
      the caption matches the answer's own text.
- [ ] **2.** Type **"In two sentences: if a train leaves at 3:30 PM and takes 45 minutes, when
      does it arrive?"** **Expect:** each caption shows the times **with the colon** ("3:30 PM",
      "4:15 PM"), never "3 30". (A time question like "what time is it?" is no test here: that
      tool writes its own spoken line, and one sentence has no caption.)
- [ ] **3.** Ask for something long enough to be offered the rest (a summary of a long text).
      **Expect:** the written sentences are captioned as written, and the offer at the end is
      captioned as said ("There's more." / "Want me to read the rest?").
- [ ] **4.** Nothing else about the voice changed: it says the same words as before (the time as
      "three thirty", no "hash"), and the caption still goes when the voice stops.

## Findings

(none yet)
