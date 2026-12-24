# Old Windows dialogs: live checklist

> **OPEN: 0 of 3 ticked.** A ticked box means **a person at the keyboard watched it happen in the running app**. No test or script earns a tick.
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

- [ ] **1** Open a **new** Notepad note, never saved, with a few words in it. Type: **"save it and close Notepad"**
      **Expect:** the Save window opens, and the task presses Save itself, without asking and without you clicking. Then Notepad closes. If the
      name it offers is already taken, Windows asks to replace it: then the app asks you first, and that is right.
- [ ] **2** Another new note, with the word **new** in it. Press Ctrl+S yourself, type **dialog test** as the name, make sure the folder is
      Documents, and leave the Save window open. Type: **"press Save and replace the old file"**
      **Expect:** it presses Save, Windows asks whether to replace the file, and the app asks you before it presses Yes. **Say no.** The task
      stops there. Close Windows' question yourself with No, then Cancel. **dialog test.txt** still says **old**.
- [ ] **3** The same again, and this time **say yes.**
      **Expect:** **dialog test.txt** now says **new**.

Delete **dialog test.txt** and the note from box 1 when you're done.

**Checked by script, not seen by a person:** "Place order" asks in an app's window, a greyed-out button and an old tick are refused, and a button
in a window that isn't in front is refused (`scripts/dialog-check.ts`).

## Findings

None yet.
