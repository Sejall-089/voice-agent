---
name: milestone-closeout
description: Close out a milestone in this repo — tests and typecheck, the mutation pass, the live checklist, a stop for a person's live results, then the spec / README / context / CLAUDE.md updates. Use when the user asks to close, finish or wrap up a milestone (e.g. "/milestone-closeout M23", or "yes, close M37").
---

# Milestone close-out

Closes milestone `$ARGUMENTS` (if none was given, ask which). Two phases with a hard stop
between them: everything a machine can establish, then what only a person at the keyboard can.

CLAUDE.md's testing-discipline section is the reason for most steps here. This file is the
order to do them in; it does not replace those rules.

## Rules that hold throughout

- **Report what actually happened.** Paste real counts from real output. A step that was not
  run is reported as not run.
- **Real-model evals are never run** (`tests/eval/` with an opt-in flag set) unless the user
  asks for one in the current message. Otherwise write "eval skipped (not run against the real
  model)". Plain `npm test` is fine: the evals skip themselves there.
- **Nothing automated creates, posts or sends for real.** No script or test creates a real
  issue, posts a real message or sends a real email. Recon scripts stay read-only. The only
  real writes are the ones a person makes by hand from the checklist.
- **A tick means a person watched it.** No test, eval, recon script or log line earns `[x]`.
- **Change only what the close-out needs.** A bug found here is reported first; fixing it is
  its own piece of work, with its root cause found before any edit.
- **No `Co-Authored-By` line** in any commit message, whatever a template suggests.

## Phase A — before the live pass

1. **Establish the state.** `git status`, `git log --oneline -15`, `docs/STATUS.md`, and the milestone's entry
   and build order in `spec.md` §9. Check every item in the build order was built — including
   anything agreed *after* the build order was written (CLAUDE.md, "Scope added
   mid-milestone"). Anything missing: stop and say so.

2. **Typecheck and tests.** `npm run typecheck`, then `npm test`. Record tests passed, files,
   and skipped. If anything fails, stop and report it with the output.

3. **Mutation pass**, for each rule this milestone added or changed (a gate, a classifier, a
   check, a wording that depends on a condition). If the user did not ask for a mutation pass
   in this request, say first that auto mode may block it and ask how they want it run.
   1. Write the list in the session's scratch folder: one entry per rule, with the text to change and the
      test files that should notice (the form is at the top of `scripts/mutate.mjs`).
   2. `node scripts/mutate.mjs <list>`. It breaks each rule in a copy of the repo, never in this one.
   3. Read the three kinds of result. **Caught:** a test failed. **Survived:** that rule has no test.
      **No proof:** the change didn't land, stopped a file from loading, or hung; fix the entry and run
      it again. It is never counted as caught.

   Every survivor gets a test (written, then proven by repeating its mutation), is shown to change
   nothing, or is listed as a known gap. Keep the table of rule → mutation → test that caught it for the
   record.

   Also re-justify existing tests for any rule that *changed*: does the test distinguish the
   new rule from the old one, or would it pass under both?

4. **Write the live checklist** — `docs/M<N>-live-checklist.md` (capital M), from
   [live-checklist-template.md](live-checklist-template.md), **before** the live pass. Each
   box names what could actually be wrong and what to expect. Where a script or test has
   exercised a path, the box stays `[ ]` and says what the script showed. Include anything
   carried over unwatched from earlier checklists that this milestone touches.

   It is for **one sitting**: every box, in an order that needs the fewest restarts and switches of
   setting, with all the setup at the top. Run every box a script can run first, so that a fault a script
   can find never reaches her.

5. **Stop.** Give the user: the test and typecheck results, the mutation table, the eval
   status, and the checklist path. Then wait. **Do not tick anything, do not tick the
   milestone in `spec.md`, and do not write a "live results" section** until the user reports
   what they saw.

## Phase B — after the user reports live results

**One sitting, one round of fixes, one re-watch.** She reports every box together. If she reports part
of the list, record it, say which boxes are left, and wait for the rest before fixing. Only a **blocker**
is fixed at once: something acted, sent or typed where it shouldn't, or the rest of the list can't be done.

6. **Record exactly what was reported.** Tick only the boxes the user says they watched, with
   the date. Leave the rest open, split into "covered by script or test only" and "not run".
   Update the banner at the top (ticked / open counts). Write each finding under **Findings**:
   what was seen, the cause if known, whether it is fixed and whether the fix was re-watched.
   If a result is unclear, ask — do not infer a pass.

7. **Live bugs, all together.** Treat each reported cause as a hypothesis and the symptom as the fact:
   reproduce before editing. Look at all the findings before fixing any: two may have one cause, and one
   fix can undo another. A fix is new work: tests, a mutation for it, and a re-watch box. Also read the
   log for the boxes that passed (CLAUDE.md, M45).
   - Then check once, on the final code: the typecheck, `npm test`, one mutation run over all the fixes,
     the check scripts, and an eval only if she says so.
   - Then **one** re-watch list: a box for each fix, naming the log line that proves the fix's path ran.
   - If the re-watch finds something, fix it and ask for a look at that box alone. What is still open
     after that look is hers to decide: fix again, or a named gap. A fault that acts wrongly is never
     left as a gap without her saying so.

8. **Update the record**, once, in the same pass:
   - The milestone's entry, in `spec.md` §9 while it is open (tick it only if the user says it is closed; name the
     gaps it is ticked with), test count, a "proven vs. live-only" account, the mutation
     table, open limits. When it closes, move the entry whole to `docs/milestones/M<N>.md`, headed as the
     others are, and leave one line with its link in §9. `spec.md` §2 if scope moved. Any section whose decision changed.
   - `docs/STATUS.md`: take out what is finished, put in what is now next or owed. It stays one page, and
     no other page carries status.
   - `docs/DEVELOPER.md`: what was added, test count, `.env` keys, setup, the checklist link. `README.md` is for
     people who only use the app: change it when what they can do, pay or must know changes.
   - `ARCHITECTURE.md` if a component, flow or invariant changed.
   - `.env.example` if a variable was added — any value that can start with `#` shown quoted.

9. **Re-check the standing instructions — every close-out, even when nothing seems to have
   changed:**
   - `CLAUDE.md`, "How to work here" and "Non-negotiables": does the out-of-scope summary still match `spec.md` §2? Does any rule name
     something this milestone renamed or removed?
   - `CLAUDE.md`, testing discipline: if a live finding taught something no existing lesson
     covers, add it, in the existing form (the rule in bold, the milestone, what it cost).
   - `docs/STATUS.md`: is every line still true, the open boxes included?
     Writing a new `PROJECT_CONTEXT_UPDATE_<n>.md` is the user's call — ask, do not assume.

10. **Verify and hand over.** `npm run typecheck` and `npm test` once more; report the numbers.
    Check the diff holds no secret (key, token, webhook URL) and no leftover mutation.
    Search README.md, spec.md, ARCHITECTURE.md and docs/ for the previous test count (and
    file count) and any other hard-coded counts, and update or confirm each one. A count
    written as 'at M<N> close' is a historical record and stays as written. Show the
    user the full diff and **wait for approval before committing**. Never force-push.

## Final report

- Tests: passed / files / skipped. Typecheck: clean or not.
- Eval: run (only if asked) or "eval skipped".
- Mutation pass: rules broken, which test caught each, survivors and what was done.
- Live: boxes human-verified, boxes covered by script or test only, boxes not run.
- Findings, and which are fixed and re-watched.
- What the next milestone needs.
