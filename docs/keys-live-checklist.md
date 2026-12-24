# Keys: live checklist

> **FIRST PASS DONE, 2026-12-24, by Sejal: 9 of 12 ticked. Re-watch: 2 of 3** (1.3 and 3.3 seen fixed as R1 and R3). R2 is open: K5, at the end. A ticked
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
- [ ] **1.3** Google's home page, same browser. Type: **"put otters in the search box and press Enter"**
      **Expect:** the results, with no question. (Google's box is built differently from the others.)
  *(Sejal, 2026-12-24, open: It asked before Enter. Finding K1.)*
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
- [ ] **3.3** Copy any harmless word, then open two.txt again. Type: **"paste what I copied here"**
      **Expect:** the word appears, with no question.
  *(Sejal, 2026-12-24, open: It showed the words "paste what I copied here" and did nothing. Finding K3.)*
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

**K4, seen on the way, not fixed.** Windows' older dialogs (a Save window among them) give the app their buttons with no kind and no way to
press them ("Pane"). So a task points at Save there, and she presses it. Enter there asks, because it can't be told what it does.

---

## Re-watch: 3 boxes, about 3 minutes

Restart the app first. **Type these sentences. Don't copy them**, because copying one replaces what is on your clipboard.

- [x] **R1** Google's home page, in the browser with the extension: **"put otters in the search box and press Enter"**
      **Expect:** the results, with no question. Stay on that window until it says it's done: Google can take 10 seconds.
      Log: `key Enter | on TEXTAREA (search) | asks no`.
  *(Sejal, 2026-12-24: worked right. Log: `key Enter | on TEXTAREA (search) | asks no`. The task then waited out its 10 seconds for Google to
  finish loading, and ended with "You switched windows". Finding K6.)*
- [ ] **R2** A **new** Notepad note, never saved, with a few words in it: **"save it with Ctrl+S and close it with Alt+F4"**. When the Save window comes up,
      it points at Save. Give the note a name if it needs one, save it in your **keys test** folder, and press Save.
      **Expect:** it carries on after that and closes Notepad, with no question. Log: `[task] the window closed while it was read` (if that line isn't
      there, the fix wasn't reached, and I'll say so).
  *(Sejal, 2026-12-24, open: K2's fix was reached ("the window closed while it was read") and it carried on. Alt+F4 then did not close
  Notepad, and it stopped as going round. Finding K5.)*
- [x] **R3** Copy one harmless word, open two.txt, and type: **"paste what I copied here"**
      **Expect:** the word appears in the note, with no question. Log: `key Ctrl+V | on Document (text) | asks no`.
  *(Sejal, 2026-12-24: worked. Log: `[task for a paste]`, `key Ctrl+V | on Document (text) | asks no`.)*

## Findings of the re-watch

**K5 (R2). Alt+F4 doesn't close Notepad. Open.** The task sent it 8 times in 4 tries, Windows took it each time, and the window stayed as it was. There
is no record of it ever having been watched closing a real window. Ctrl+S goes the same way and works. The cause isn't known yet: `scripts/alt-f4-recon.ps1` compares
ways of sending it, on windows it opens itself.
In the same tries it asked before Enter in the Save window, as it should: nothing there says what Enter does (K4).

**K6 (R1). A page that never finishes loading holds a task for 10 seconds. Open.** Measured on Google's results in a throwaway Brave: its content
was in after about 1 second, and said it was still loading for 9.3. If she goes to another window meanwhile, the task ends.
