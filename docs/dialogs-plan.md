# Old Windows dialogs, and one risky-word rule for apps

Approved by Sejal on 2026-12-25 (Plan Mode). The plan is kept as approved; what was built and checked is at the end.

## Context

The keys work left two gaps in desktop apps:

1. **A task can't press buttons in older Windows dialogs**, such as the Save window. You had to click Save yourself in almost every try.
2. **"Place order" in a desktop app is pressed without asking.** On a web page the same button asks. You want ordering, paying and
   deleting to ask.

They belong together. Once a task can press old dialog buttons, it can also press **Yes** on "Replace this file?" or "Delete this?", and
today "Yes" doesn't ask. So the asking rule is built first.

This changes what a task can press, so it gets the full process: a `spec.md` §2 change, a mutation pass, and your live look.

## What will change for you

**When pressing a button in a desktop app**

| Button | Today | After |
|---|---|---|
| Delete, Send, Pay, Buy, Remove, Don't save… (the current list) | asks | asks |
| Place order, Checkout, Subscribe, Confirm, Accept, Allow, Publish, Share… (the web list) | doesn't ask | **asks** |
| OK, Yes, No, Continue, Proceed, Apply, Finish | doesn't ask | **asks**: the name doesn't say what you'd be agreeing to |
| Save, Cancel, Close, Open, Next, Start, Done, and ordinary buttons | doesn't ask | doesn't ask |

- **Saving over a file still asks.** Save itself doesn't, but Windows then asks "Replace it?", and Yes there asks you first.
- **Switches and check boxes** use the web list too, but not the OK/Yes row.
- **Selecting an item or opening a menu** stays as it is, so a file called "order" doesn't cause a question.
- **Web pages don't change.**

**In older dialogs:** a task can press the buttons itself (Save, Cancel, Yes, No, OK). It sends the button the press message Windows has for
this. The mouse doesn't move, and no screen position is used.

**The cost:** an OK that only closes a message will ask too, because the app can't tell it from an OK that deletes something.

## What I checked first (only on windows I opened)

- **The cause:** Windows has a helper that describes these old buttons properly, and it fails to load from our PowerShell host. Forced
  on, it works, but for every window: File Explorer went from 81 to 108 controls and from 60 to 194 ms, and pointing would change too.
  So I won't use it.
- **The narrow way works:** old buttons can be recognised by their Windows class and kind. The press worked on a message box (No), a Save
  window (Save, then Cancel) and "Replace it?" (No). Each window recorded the right answer, and the existing file wasn't changed.
- **Few new questions:** in the app windows recorded in the repo's tests, the longer list adds 6 matches among about 400 controls.

## Build order

1. **The rule, in core.**
   - New `appRiskOf(control, action)` beside `isRiskyControl` in `src/core/task/`. It uses `riskyNameIn` for every action, `webRiskyWordIn`
     (`core/web/risk.ts`) for press and toggle, and the answer words for press only.
   - The answer words (`ANSWERS` in `core/task/keyboard.ts`) move to one shared place, so keys and buttons read the same list.
   - `riskOf` in `core/tools/task/act.ts` calls it for desktop controls. The two web paths aren't touched.
2. **Old buttons, in the Windows host** (`src/main/uia/WindowsElements.ts`).
   - `Task-Row` reports one as a Button that can be pressed **only if** UI Automation calls it a Pane with no action, it has its own window
     of class `Button` or `CCPushButton`, and Windows says it is a push button.
   - `FIND` looks among these too when asked for a Button. Core still needs exactly one match by name, id and place.
   - `DOACT` presses with `BM_CLICK`. Just before, it checks the button again: same window, still a push button, enabled, and inside the
     window in front. If anything differs, nothing is pressed.
   - Pointing's own list (`ENUM`) stays exactly as it is.
3. **Keys follow by themselves.** With the keyboard on an old Save button, Enter won't ask. On Yes or OK it still will.
4. **Tests, fakes and a real check.**
   - Tests for each row of the table, and for each condition in step 2. Existing risky-name tests are re-justified, not just re-run.
   - New `scripts/dialog-check.ts` runs the app's own host on windows it opens: a message box, a Save window with a file to replace, a
     disabled button, and a window with a "Place order" button. Each window records what it got.
5. **Mutation pass** on every rule in steps 1 and 2, in copies of the repo.
6. **Docs, same commit:** `spec.md` §2, `ARCHITECTURE.md`, `SECURITY.md`, `CLAUDE.md`'s scope summary, `docs/STATUS.md`, K4 in the keys
   checklist, and this plan as `docs/dialogs-plan.md`.

## Limits to know before you approve

- **Only push buttons.** Old check boxes, lists and drop-downs in these dialogs stay "point and you click".
- **Some older apps' own windows (WinForms)** stay that way too. They report a check box and a button identically, so a press could
  flip a tick by mistake.
- **A risky button with a harmless name**, such as "Go" that pays, still isn't caught. That is true everywhere today.
- **English names only**, as now.

## Checking it

- `npm run typecheck`, then `npm test` as one run.
- `scripts/dialog-check.ts`, then `plain-task-check`, `web-task-check` and `extension-check` to show web tasks didn't change.
- No AI model runs and no cost.
- **Your part, about 3 minutes in Notepad:**
  1. Save a new note and close it. The task should press Save itself.
  2. Save it with the name of a test note that already exists. It should ask before Yes. Say no, and the old note stays.
  3. Do it again and say yes. It should replace it.

---

## As built (2026-12-25)

- **The rule:** `src/core/task/appRisk.ts` (`appRiskOf`). An answer is judged by the button's name, not its id, because many apps call their
  default button "okButton" whatever it says.
- **The host only reports** an old button's class and kind, and `oldButton` in `WindowsElements.ts` decides, so a test can reach the rule (M27).
  `PressOld` checks everything again just before the press.
- **A button in a second window that isn't in front** is listed with the one that is, and pressing it is refused.

**Checked by script**

- Typecheck clean. Full suite: 7,671 passed, 205 skipped, 291 files.
- `scripts/dialog-check.ts` passed on real windows it opened: a message box, a Save window, "Replace it?" answered No (the file stayed as it was)
  and then Yes (it was replaced), and a window with "Place order", a greyed-out button and an old tick. Each window heard only its own presses.
- Mutation pass: 23 rules broken, 23 caught. 18 were by tests; the host's 5 were by `dialog-check` in a throwaway copy.
- `web-task-check`, `extension-check` and `plain-task-check` all passed, so web tasks act as before.
- No real-model eval was run.

**After her first look (2026-12-25):** "done" is not taken while another of the task's windows has come up unread (D1 in the live list), and "no window in front" is asked again before it is believed (D2). Full suite after
it: 7,681 passed.

**Closed 2026-12-25** on her say, with box 3 not watched since its fix.

**Live list:** `docs/dialogs-live-checklist.md`.
