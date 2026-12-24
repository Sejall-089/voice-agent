# Old Windows dialogs: live checklist

> **OPEN: 1 of 3 ticked** (2026-12-25). Box 2 has to be done again: it began without a Save window, so it never reached what it checks. A ticked box means **a person at the keyboard watched it happen in the running app**. No test or script earns a tick.
> An open box means *not seen by a person*, not *failing*.
>
> A task can now press the buttons of older Windows dialogs (Save, Yes, No, OK) itself. In a desktop app it now also asks before "Place order",
> "Confirm" and the like, and before OK, Yes, No and Continue (`docs/dialogs-plan.md`; spec.md §2).

About 3 minutes. Each task costs about 1 to 3 cents. Do all three, then report them together. Stop at once only if something is pressed
that shouldn't be.

**Before you start**

- Close the app, then run it again, so it has the new code:

  ```powershell
  npm run dev
  ```

- In Documents, make a text file called **dialog test.txt** with the word **old** in it, then close it.
- **Type** each sentence in the bar (Alt+Space). Don't copy it from here.

---

- [x] **1** Open a **new** Notepad note, never saved, with a few words in it. Type: **"save it and close Notepad"**
      **Expect:** the Save window opens, and the task presses Save itself, without asking and without you clicking. Then Notepad closes. If the
      name it offers is already taken, Windows asks to replace it: then the app asks you first, and that is right.
  *(Sejal, 2026-12-25: it saved the file and closed Notepad. Log: Ctrl+S once, `another of its windows came up while it was read`, `pressControl | control
  Button | tier caution | outcome ok`, Alt+F4, `outcome closed`. The press on Save was the task's own.)*
- [ ] **2** Close **dialog test.txt** if it's open in Notepad. Then:
      1. In Notepad, press **Ctrl+N** for a new note, and write **new** in it.
      2. Press **Ctrl+S**. The **Save as** window must open. If it doesn't, the note is already a file: start again with Ctrl+N.
      3. In that window, choose **Documents** and type **dialog test** as the name. **Don't press Save.** Leave the window open.
      4. Press Alt+Space and type: **"press Save and replace the old file"**

      **Expect:** it presses Save, Windows asks whether to replace the file, and the app asks you before it presses Yes. **Say no.** The task
      stops there. Close Windows' question yourself with No, then Cancel. **dialog test.txt** still says **old**.
- [ ] **3** The same again, and this time **say yes.**
      **Expect:** **dialog test.txt** now says **new**.

Delete **dialog test.txt** and the note from box 1 when you're done.

**Checked by script, not seen by a person:** "Place order" asks in an app's window, a greyed-out button and an old tick are refused, and a button
in a window that isn't in front is refused (`scripts/dialog-check.ts`).

## Findings

**D1 (box 2, 2026-12-25). "Saved the file with its current contents", and nothing was asked.** Tried twice. The log shows no Save window in front when
either try began: the task read Notepad itself, opened a menu, pressed an item in it and said it was done. The likely cause is that the note was
already a file, so Save wrote it without asking; the log can't say for certain. The box's steps were too easy to do another way, so they are rewritten above.

Looking into it found a gap that gives the same words. After a press, a new window is looked for during the next read, about half a second, and
then the model takes about 2 seconds to answer. A Save window that came up in that time was not seen, and "done" was taken. **Fixed:** before
"done" or "can't" is taken, the task looks whether another of its own windows has come up, and if so reads it and goes on (`overtaken`,
`core/task/follow.ts` and `engine.ts`). Checked by tests, which fail on the code before; 5 rules broken, 5 caught. Not seen live. Log: `outcome overtaken`.
