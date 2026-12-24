# Keys: live checklist

> **NOT YET RUN.** A ticked box means **a person at the keyboard watched it happen in the running app**. No test or script earns a tick.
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

- [ ] **1.1** Settings open, in front. Type: **"put bluetooth in the search box and press Enter"**
      **Expect:** it searches, with no question.
- [ ] **1.2** YouTube, in the browser with the extension. Type: **"put lofi music in the search box and press Enter"**
      **Expect:** the results, with no question.
- [ ] **1.3** Google's home page, same browser. Type: **"put otters in the search box and press Enter"**
      **Expect:** the results, with no question. (Google's box is built differently from the others.)
- [ ] **1.4** WhatsApp, or any chat app. Click in the message box and leave it **empty**. Type: **"press Enter"**
      **Expect:** it asks, and says "I can't tell what it will do there." Press **Cancel**. Nothing is pressed.

## 2. Delete

- [ ] **2.1** Your **keys test** folder, one.txt selected. Type: **"press Delete"**
      **Expect:** it asks, and the question names the file. Press **Cancel**. The file is still there.
- [ ] **2.2** The same again, and this time say yes.
      **Expect:** only one.txt goes, to the Recycle Bin.
- [ ] **2.3** Open two.txt, type a few words, and put the cursor before the first one. Type: **"press Delete"**
      **Expect:** one letter goes, with no question.

## 3. Save, close, paste

- [ ] **3.1** two.txt still open, with your change in it. Type: **"press Ctrl+S"**
      **Expect:** it asks, because you named a key and didn't ask to save. Press **Cancel**. The file is still unsaved.
- [ ] **3.2** Type: **"save it with Ctrl+S and close it with Alt+F4"**
      **Expect:** saved and closed, with no question.
- [ ] **3.3** Copy any harmless word, then open two.txt again. Type: **"paste what I copied here"**
      **Expect:** the word appears, with no question.
- [ ] **3.4** Type: **"select everything and copy it"**
      **Expect:** no question. (Ctrl+C used to ask every time.)

## 4. Nothing old broke

- [ ] **4.1** With two.txt open, type: **"turn on word wrap"**
      **Expect:** it does it as before, or says it's already on.

---

## Findings

None yet.
