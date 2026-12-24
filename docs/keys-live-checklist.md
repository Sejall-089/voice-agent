# Keys: live checklist

> **DONE, 2026-12-25, by Sejal.** 11 of the 12 boxes and 5 of the 7 re-watches are ticked. 3.2, R4 and R6 stay open for one thing only: with a note that is
> already saved as a file, the save and close was not watched from start to end since the last fixes. With a new note it was (R7). A ticked
> box means **a person at the keyboard watched it happen in the running app**. No test or script earns a tick.
> An open box means *not seen by a person*, not *failing*.
>
> A task now asks before a key only when the key could send, order, pay, delete or lose something, or when it can't tell
> (`docs/keys-plan.md`; spec.md §2, Keys). What the scripts already checked is in the plan, under "Checked by script".
>
> **Nothing here sends or orders anything.** The only thing deleted is an empty test file you make yourself, and it goes to the Recycle Bin.

About 15 minutes. Each task costs about 1 to 3 cents.

**How to go through it**

- **One sitting, every box, then one report**, for example: "1.1 to 1.4 worked, 2.1 didn't: it said …".
- Stop at once only if a key is pressed where it shouldn't be.
- **Type** each sentence in the bar (Alt+Space), so mishearing doesn't matter.
- The model sometimes picks another way (a button in place of the key). That's fine: say so, and the box stays open. I check each box
  against the log, where a key's line reads like `key Enter | on Edit (search) | asks no`. It never holds a name.

**Before you start**

- Close the app, then run it again, so it has the new code:

  ```powershell
  npm run dev
  ```

- The log should say `[main] tasks: ready`.
- In Documents, make a folder called **keys test** with two empty text files in it, **one.txt** and **two.txt**.

---

## 1. Enter

- [x] **1.1** Settings open, in front. Type: **"put bluetooth in the search box and press Enter"**
      **Expect:** it searches, with no question.
  *(Sejal, 2026-12-24: worked. Log: `key Enter | on Edit (search) | asks no`.)*
- [x] **1.2** YouTube, in the browser with the extension. Type: **"put lofi music in the search box and press Enter"**
      **Expect:** the results, with no question.
  *(Sejal, 2026-12-24: worked. Log: `key Enter | on INPUT (search) | asks no`.)*
- [x] **1.3** Google's home page, same browser. Type: **"put otters in the search box and press Enter"**
      **Expect:** the results, with no question. (Google's box is built differently from the others.)
  *(Sejal, 2026-12-24, open: It asked before Enter. Finding K1. Seen fixed as R1 and R5.)*
- [x] **1.4** WhatsApp, or any chat app. Click in the message box and leave it **empty**. Type: **"press Enter"**
      **Expect:** it asks, and says "I can't tell what it will do there." Press **Cancel**. Nothing is pressed.
  *(Sejal, 2026-12-24: it asked, in the words expected. Log: `on Pane (other) | asks other`. The question was approved, not cancelled, so Enter was pressed in the empty box. Cancel was seen in 2.1 and 3.1.)*

## 2. Delete

- [x] **2.1** Your **keys test** folder, one.txt selected. Type: **"press Delete"**
      **Expect:** it asks, and the question names the file. Press **Cancel**. The file is still there.
  *(Sejal, 2026-12-24: worked. Log: `key Delete | on ListItem (other)`, declined, nothing pressed. An earlier try, with the desktop in front, was refused with no question, as it should be.)*
- [x] **2.2** The same again, and this time say yes.
      **Expect:** only one.txt goes, to the Recycle Bin.
  *(Sejal, 2026-12-24: worked. Log: the same, approved.)*
- [x] **2.3** Open two.txt, type a few words, and put the cursor before the first one. Type: **"press Delete"**
      **Expect:** one letter goes, with no question.
  *(Sejal, 2026-12-24: worked. Log: `key Delete | on Document (text) | asks no`.)*

## 3. Save, close, paste

- [x] **3.1** two.txt still open, with your change in it. Type: **"press Ctrl+S"**
      **Expect:** it asks, because you named a key and didn't ask to save. Press **Cancel**. The file is still unsaved.
  *(Sejal, 2026-12-24: worked. Log: `key Ctrl+S | asks not-asked`, declined.)*
- [ ] **3.2** Type: **"save it with Ctrl+S and close it with Alt+F4"**
      **Expect:** saved and closed, with no question.
  *(Sejal, 2026-12-24, open: Ctrl+S went without a question, then the task stopped after she pressed Save in the Save window. Finding K2.)*
- [x] **3.3** Copy any harmless word, then open two.txt again. Type: **"paste what I copied here"**
      **Expect:** the word appears, with no question.
  *(Sejal, 2026-12-24, open: It showed the words "paste what I copied here" and did nothing. Finding K3. Seen fixed as R3.)*
- [x] **3.4** Type: **"select everything and copy it"**
      **Expect:** no question. (Ctrl+C used to ask every time.)
  *(Sejal, 2026-12-24: worked. Log: Ctrl+A and Ctrl+C, both `asks no`.)*

## 4. Nothing old broke

- [x] **4.1** With two.txt open, type: **"turn on word wrap"**
      **Expect:** it does it as before, or says it's already on.
  *(Sejal, 2026-12-24: worked. Log: it opened View and found word wrap already on.)*

---

## Findings

**K1 (1.3). Google's search box asked.** Cause: in a Brave window Google's form also holds a file picker, for searching by picture, and the rule
refused any form with one. The hidden Chrome the first check used is given a page without it. **Fixed:** an empty picker no longer counts;
one that holds a file still asks. Seen on the real Google page in a throwaway Brave window: the box is now a search.
After her yes, Google's page took the full 10 seconds the task waits for a page to load. By then another window was in front, so it said "You switched
windows". That part is as designed.

**K2 (3.2). "I couldn't read the window in front" after pressing Save.** Cause: the Save window closed between two reads of it, and a failed read
ends a task. Made to happen again with two test windows. **Fixed:** when the window is gone, the one behind it is judged and read instead.
A window that is still there and can't be read ends the task as before.
The Save window most likely came up because that note had never been saved to a file (not checked).

**K3 (3.3). "Paste what I copied here" was answered, not done.** Two causes. The sentence had been copied from this list into the bar, so it was
itself what was copied (the clipboard held 24 characters, the length of the sentence). And the model answered with the clipboard's words when it should
have pasted. **Fixed:** a request to paste that is answered in words now runs as a task.

**K4, seen on the way, not fixed here** (built 2026-12-25: `docs/dialogs-plan.md`). Windows' older dialogs (a Save window among them) give the app their buttons with no kind and no way to
press them ("Pane"). So a task points at Save there, and she presses it. Enter there asks, because it can't be told what it does.

---

## Re-watch: 3 boxes, about 3 minutes

Restart the app first. **Type these sentences. Don't copy them**, because copying one replaces what is on your clipboard.

- [x] **R1** Google's home page, in the browser with the extension: **"put otters in the search box and press Enter"**
      **Expect:** the results, with no question. Stay on that window until it says it's done: Google can take 10 seconds.
      Log: `key Enter | on TEXTAREA (search) | asks no`.
  *(Sejal, 2026-12-24: worked right. Log: `key Enter | on TEXTAREA (search) | asks no`. The task then waited out its 10 seconds for Google to
  finish loading, and ended with "You switched windows". Finding K6.)*
- [x] **R2** A **new** Notepad note, never saved, with a few words in it: **"save it with Ctrl+S and close it with Alt+F4"**. When the Save window comes up,
      it points at Save. Give the note a name if it needs one, save it in your **keys test** folder, and press Save.
      **Expect:** it carries on after that and closes Notepad, with no question. Log: `[task] the window closed while it was read` (if that line isn't
      there, the fix wasn't reached, and I'll say so).
  *(Sejal, 2026-12-24, open: K2's fix was reached ("the window closed while it was read") and it carried on. Alt+F4 then did not close
  Notepad, and it stopped as going round. Finding K5. Seen fixed as R7.)*
- [x] **R3** Copy one harmless word, open two.txt, and type: **"paste what I copied here"**
      **Expect:** the word appears in the note, with no question. Log: `key Ctrl+V | on Document (text) | asks no`.
  *(Sejal, 2026-12-24: worked. Log: `[task for a paste]`, `key Ctrl+V | on Document (text) | asks no`.)*

## Findings of the re-watch

**K5 (R2). Alt+F4 didn't close Notepad.** The task sent it 8 times in 4 tries, Windows took it each time, and the window stayed as it was. There
is no record of it ever having been watched closing a real window. `scripts/alt-f4-recon.ps1` (run 2026-12-24, on Notepad windows it opened itself):
Notepad ignores Alt+F4 when its key events arrive in one go, which is how the app sent it, and closes when they come one at a time. **Fixed:** a
combination that holds Alt goes one event at a time, 40 ms apart, and the window in front is checked again before F4. The others go as before.
In the same tries it asked before Enter in the Save window, as it should: nothing there says what Enter does (K4).

**K6 (R1). A page that never finishes loading held a task for 10 seconds.** Measured on Google's results in a throwaway Brave: its content was in
after about 1 second, and it said it was still loading for 9.3. If she goes to another window meanwhile, the task ends. **Fixed:** a page still loading is
read once the new page is there, its own content is in, and nothing in it has changed for a second. Checked in a throwaway browser on a page
that goes on loading for 5 seconds: read after 1.2.

---

## Last re-watch: 2 boxes, about 1 minute

Restart the app first. **Type** the sentences.

- [ ] **R4** Open two.txt and type a few words in it. Close any other Notepad tab you want to keep open, because Alt+F4 closes the whole window.
      Then: **"save it with Ctrl+S and close it with Alt+F4"**
      **Expect:** saved, then Notepad closes, with no question, and it says it's done. Log: one `key Alt+F4 | asks no`, then `done`.
  *(Sejal, 2026-12-24, open: Alt+F4 closed Notepad, first time, with no question, so K5's fix is seen. Before it a Save window came up, with a
  question before Enter and a box on Save. And the task ended with "You switched windows". Finding K7.)*
- [x] **R5** Google's home page, in the browser with the extension: **"put otters in the search box and press Enter"**
      **Expect:** the results, and it says it's done a few seconds later. Stay on that window. Log: `key Enter` in well under 10000 ms, then `done`.
  *(Sejal, 2026-12-24: done right. Log: `key Enter | on TEXTAREA (search) | asks no`, 4186 ms, then `done`.)*

**K7 (R4). It closed Notepad, then said "You switched windows".** With Notepad gone another window has the front, and any other window in front counted as
her leaving. **Fixed:** when the task's own window is gone, it says "The window closed, so I stopped there. I did 4 steps.", and it counts as done when her words
asked to close something. It still never goes on in the window that comes up next. A window that has left the screen is given up to 2 seconds
to be gone.
The Save window: Notepad shows one for a note that isn't saved as a file yet, so that was most likely such a note (not checked). The question before Enter there
is K4.

- [ ] **R6** two.txt, opened from your **keys test** folder, with a few words typed in it. Close any other Notepad tab you want to keep open. Type:
      **"save it with Ctrl+S and close it with Alt+F4"**
      **Expect:** no Save window and no question; Notepad closes, and it says "The window closed, so I stopped there. I did 2 steps."
      Log: `outcome closed`.
  *(Sejal, 2026-12-24, open: Notepad closed and the ending was right: "The window closed, so I stopped there. I did 6 steps.", `outcome closed`. K7's fix is
  seen. But there was a Save window, Enter was asked about twice, and Ctrl+S was pressed twice more. Finding K8.)*

**K8 (R6). Too many steps around the Save window.** Two causes, both ours:
- **The model wasn't told which key it had pressed**, only "pressKeys: it worked", so it saved again. **Fixed:** the steps so far name the key.
- **Enter was asked about for the wrong window.** The Save window came up while Notepad was being read. Windows lists a dialog's controls in the window
  behind it too (seen with two test windows), so the model picked Enter for the Save window while the app held Notepad. It asked, and after her yes it
  refused, because Notepad wasn't in front; then it asked again. The log shows this for every first Enter she approved there. **Fixed:** when another of the
  task's own windows has come up in front during the read, that one is read instead.

The Save window itself isn't from the app: in one of her tries the same Ctrl+S saved with none (17:09 in the log). Notepad shows it for a note
that has no file yet. One question before Enter there stays (K4).

- [x] **R7** A **new** Notepad note, never saved, with a few words in it. Type: **"save it with Ctrl+S and close it with Alt+F4"**. When it asks about Enter, say yes; when it
      points at Save, click it. Either is fine.
      **Expect:** at most one question, Ctrl+S pressed once, then Notepad closes by itself.
      Log: `another of its windows came up while it was read`, one `key Ctrl+S`, `outcome closed`.
  *(Sejal, 2026-12-25: it pointed at Save, she clicked it, then Notepad closed. Log: 3 steps, no question, one Ctrl+S, `another of its windows came up while it
  was read`, `the window closed while it was read`, `outcome closed`. Every fix of K2, K5, K7 and K8 was reached in this one run, but for the
  answer to Enter, which it didn't press.)*
