# M47 part 2: the record

Moved from `spec.md` §9 when it closed, 2026-12-27. A § number means a section of `spec.md`. This is a record: what is open now is in
[STATUS.md](../STATUS.md).

---

  - [x] **M47 part 2 — routines, finished.** Plan: `docs/M47-part2-plan.md`. §2 has its scope.
        Before M46, on Sejal's say (2026-12-25).
        - **Closed 2026-12-27, with 1.0.0-beta.6 published by her** (`docs/M47-part2-live-checklist.md`: 12 of 12, two findings fixed).
          - **At the close:** 8,296 tests passed, 248 skipped, 306 files; typecheck clean; `routine-check` passed in all four parts and `google-check` passed; GitHub installed the build and its smoke test passed.
          - **It closes M47's gaps:** a late run after a real sleep, the uninstaller taking the start entry away, a time-zone change, and Google Calendar in an installed copy.
          - **Gaps:** "In 10 minutes, tell me…" isn't known as a later time, so it may be done at once. "Add a meeting … at 11:30 pm" gets a question about its end. "Every 10 minutes…" sometimes
            gets a question instead of "every hour at most". The last fix to dates ("today" given tomorrow's date) was tested with the model's reply, not with the model again.
            `routine-check` once ended half-way with no reason (2026-12-27; four clean runs after); it now says when a part was cut off. What happens at Google's 100 people is tested
            against a stand-in only.
      - [x] **A. Schedules**: more than once a day, every other week, by the month, once only.
      - [x] **B. Asking and the page.** Code reads the kind of schedule from her words
            (`request.ts`, `whatSheAsked` and `agrees`), and a plan with a routine in it keeps only
            the routine.
      - [x] **C. The warning when quitting.**
      - [x] **D. The screen**: volume and media alone, the rest after Start. The check at saving finds which
            one a routine is (`needsYou`). A task she starts gets no picture of her screen.
      - [x] **E. Sign in with Google** (ARCHITECTURE.md §4q). Built against a stand-in Google; a real sign-in
            is hers, on the checklist.
      - [x] **F. Reading email** (ARCHITECTURE.md §4r). The open email in Chrome is read as before.
      - [x] **G. Checks, the paid eval on her say, the live checklist.** Done 2026-12-25: the check scripts, the mutations, and an install and
            uninstall of a renamed copy (`scripts/uninstall-check.mjs`): a real uninstall takes the start entry away, an update keeps
            it, and another folder's entry is left alone.
            - **Eval, on her say (2026-12-26; about $0.95 in all, the repeats included):** 34 phrases, twice each on both models. Nothing was made a
              routine that wasn't one; email, hours, months, dates and opening apps were planned right. Two faults, both fixed. The voice model gave no
              days, "daily" or "every day" for a routine her words say runs every day, a few times in each run, and it was refused: code now fills in all seven
              (`saysEveryDay`), and nothing when any day is named. "Turn the volume down to 10" was saved although the app can only turn it down
              *by* an amount: a routine whose check used no tool now says so in the question ("It will only answer in words…"). Left as it is:
              "every 10 minutes…" sometimes gets a question back instead of "every hour at most".
            - **Mutations** for these: 15, all caught.
            - **The real Gmail** (`scripts/gmail-recon.ts`, run by her 2026-12-27; counts and times only). As the tests assumed: a name or an address finds a
              sender, an empty list has no `messages`, a missing email is a 404, a wrong token a 401. Not as assumed: `internalDate`, which the app took for
              the arrival time, is the sender's date, 7 of 99 out of order and by up to 15 hours. Gmail's list and `after:` go by arrival. The app sorted
              its emails, and told the model their times, by the wrong one; now by the first `Received` line (5 mutations, all caught). Her Google project was also
              still in "Testing", and publishing it needed links Google doesn't ask for: in `docs/google-setup.md` now.
            - **Her sitting (2026-12-27):** 8 of 11 boxes. One fault, F3: "Today at 1:48 PM, tell me…" was done at once by the voice model, 3 times in 3.
              Now, when a day and a time come first and then something to do (`isForLater`), the model is asked once more, and if it still would do it now,
              nothing is done and it says so. "At 5 PM, tell me…", with no day, is for later too: the next 5 PM, today or tomorrow (`timeFirst`, `dateSaid`).
            - **Second eval, on her say (2026-12-27; the voice model, 14 phrases twice each, about $0.25):** none of the 14 requests for a later time was done at once,
              and nothing had to be asked twice. But 8 of the 14 were refused, because the model wrote the time after the date, gave no date, or gave the day she
              asked about. Where her words settle the date, code now says it, and a date with the routine's own time after it is read. Run
              again after that (7 phrases twice, about $0.10): 13 of 14. The miss was tomorrow's date for "today", refused; code's date now holds there too.
            - **Mutations** for these: 23. 19 were caught at once; three got a test and were caught; one line changed nothing and was taken out.
            - **Her re-watch (2026-12-27):** a run after a real sleep, by Windows' own record, and one after a changed time zone both worked. The first was 4 minutes late and
              didn't say so, since late began after 5: now from 2 (F4).
            - **The 1.0.0-beta.6 draft (2026-12-27):** she installed it; both Google sign-ins through the app's own project, the two readers and the word "Late" worked.
            - **The voice in an installed copy (2026-12-27):** she heard nothing, because it had no voice files: an optional download. She then said "voice works now". Not confirmed from the PC: two minutes
              after she published there were no voice files there, and the app had not been restarted.
      - [x] **H. Release 1.0.0-beta.6.** Published by her 2026-12-27. It carries M43 to M45, M47 and this. New in how a release is made: `docs/releases/<version>.md` goes into its notes, and the build asks
            Google whether the ID and secret it was given are a real pair (`scripts/google-project-check.mjs`). The public download matches the SHA-512 the updater reads.
