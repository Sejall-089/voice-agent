# M44a recon runs: what to run, and what to send back

> **R1 RUN 2026-12-17 by Sejal: all five printed; R1.1, R1.3 and R1.4's `-Out` saves failed (a script bug, fixed),
> so those three were run again for their files: saved the same day, now in `tests/fixtures/uia/m44/`.** Her names also showed (finding P1, spec.md §9 M44): now replaced
> with `<private N>`. **R2, R3 and R4 run 2026-12-17** (results in spec.md §9 M44). R1 to R4 are done. **R5 run 2026-12-17 on her say** (R5.3 stopped before acting; optional).
>
> These are the recon runs M44a owes before any M44 code is written (docs/M44-plan.md, "Recon
> before fixtures"). They measure your real apps so that the fakes and tests are written from what Windows actually
> does. **They are not the M44 live checklist.** That one (`docs/M44-live-checklist.md`) is written after M44 is
> built, and only your watching the built app ticks it. A box here means "run, and the output sent back".
>
> The dry run on this PC (Claude, Explorer and Brave, counts only) is in spec.md §9 M44.

**How to report:** for each box, paste the script's output into the chat (or say what went wrong). I record the
numbers in spec.md §9 M44 and build M44b to M44d from them.

**What the output holds:** by default, counts only. There are no control names, window titles or text from your
files. Two exceptions, and only where a box asks for them:
- `-Names` prints control names, and only for Notepad, Settings and Calculator. Personal ones are replaced with
  `<private N>`: your other Notepad tabs' names, the Settings account name and email, the PC's and the Wi-Fi's
  names, any email address, and your Windows user name (`scripts/uia-redact.ps1`).
- File Explorer is never named, whatever you pass.

**Saving the output for me:** add `| Tee-Object "$env:TEMP\m44a\<box>.txt"` to a command (make the folder once with
`New-Item -ItemType Directory -Force "$env:TEMP\m44a"`), and I read the files. Or paste it.

**Nothing in R1 to R4 clicks, types or changes anything.** R1 to R3 only read. R4 opens two windows of its own and
watches *your* clicks. R5 acts, and is run only when you say so.

## Before you start

- Open **PowerShell** (Windows Terminal is fine) in the repo folder:

  ```powershell
  cd C:\Users\sejal\harkirat-course\voice-agent
  ```

- Most commands wait **5 seconds** and then read the window in front. Press Enter, then **click the app's window**
  within those 5 s, and wait for the output to appear in the terminal.
- The Voice Agent app can stay running. Only R3 wants its window open.

---

## R1. Which actions each app's controls offer (`scripts/uia-patterns-recon.ps1`)

It answers which controls "Do it" could press, toggle, expand, select or type into, and which it could only point
at. It also says how long that read takes.

- [x] **R1.1 Notepad, with names.** *(2026-12-17: printed; the `-Out` save failed on a script bug, now fixed. Run again the same day; the file is in `tests/fixtures/uia/m44/`.)* Open a **new, empty** Notepad (title "Untitled"). Run the command, then click
      Notepad.

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/uia-patterns-recon.ps1 -Names -Out notepad-controls.json
  ```

  Paste the output. Keep `notepad-controls.json`: it becomes a test fixture.
- [x] **R1.2 Notepad with its View menu open.** *(2026-12-17: run.)* Same Notepad: open the **View** menu by hand, then run the command
      and click into the open menu (or just leave it open in front).

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/uia-patterns-recon.ps1 -Names
  ```

  This shows whether "Word wrap" is in Notepad's own tree while the menu is open.
- [x] **R1.3 Settings, with names.** *(2026-12-17: printed; the `-Out` save failed on a script bug, now fixed. Run again the same day; the file is in `tests/fixtures/uia/m44/`.)* Open **Settings** (Win+I) on any page.

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/uia-patterns-recon.ps1 -Names -Out settings-controls.json
  ```

- [x] **R1.4 Calculator, with names.** *(2026-12-17: printed; the `-Out` save failed on a script bug, now fixed. Run again the same day; the file is in `tests/fixtures/uia/m44/`.)* Open **Calculator**.

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/uia-patterns-recon.ps1 -Names -Out calculator-controls.json
  ```

- [x] **R1.5 File Explorer, counts only.** *(2026-12-17: run.)* Open a File Explorer window on any folder. Its names are never
      printed, so this is safe in any folder.

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/uia-patterns-recon.ps1
  ```

**Look for, in each output:**
- the "cost of a read" lines;
- "B and C agree: yes". If it says NO, run it again: a window that changes mid-read does this;
- "offer none of the five actions";
- the table by type.

---

## R2. Can a control be found again, exactly once? (`scripts/uia-refind-recon.ps1`)

It sets how "Do it" finds the control the model picked: by name, type, automation id and rect, and how much the
rect may move. The script reads the window, reads it again, then asks you to **resize or scroll** it and press
Enter, and reads it a third time.

- [x] **R2.1 Notepad, resized.** *(2026-12-17: run, read from her saved file.)* The empty Untitled Notepad. Run, click Notepad within 5 s, then come back to the
      terminal. When it asks, **drag Notepad's edge to resize it**, come back, and press Enter.

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/uia-refind-recon.ps1 -Names
  ```

- [x] **R2.2 Settings, scrolled.** *(2026-12-17: run, read from her saved file.)* Settings on a long page (for example System). When asked, **scroll the right
      side of the page** with the mouse wheel, then press Enter.

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/uia-refind-recon.ps1 -Names
  ```

- [x] **R2.3 File Explorer, resized** *(2026-12-17: run, read from her saved file.)*, counts only. A folder with at least 20 files, in Details view. When asked,
      **resize the window**, then press Enter.

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/uia-refind-recon.ps1
  ```

**Look for:**
- the "A against C, after your resize or scroll" table;
- the "rect drift" line under it.

These decide the tolerance.

---

## R3. What each window is, before "Do it" may act in it (`scripts/target-facts-recon.ps1`)

It checks that the refusals can tell these windows apart: the app's own, an elevated one, a terminal, the Run box,
a browser, the taskbar and the desktop. Titles are shown as a length only.

- [x] **R3.1 Everything open at once.** *(2026-12-17: run, read from her saved file.)* Open all of these:
  - the **Voice Agent** window;
  - your **terminal** (the one you're running this from counts);
  - **Notepad run as administrator**: Start, type Notepad, right-click it, "Run as administrator", and say Yes;
  - a **browser**;
  - **Settings**;
  - **Calculator**.

  Then run:

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/target-facts-recon.ps1 -All
  ```

  Paste the output. Check that the elevated Notepad's line says **high (admin)** and **elevated**.
- [x] **R3.2 The Run box in front.** *(2026-12-17: run, read from her saved file.)* Run this, then press **Win+R** within 5 s and leave the Run box open:

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/target-facts-recon.ps1 -Wait 5
  ```

  Paste the output. The line marked `[IN FRONT]` is the Run box. Close it afterwards with Escape.

---

## R4. Your clicks, with a pointer overlay up (`scripts/ask-recon/task-press.ts`)

In "Show me", the run waits for **your** click inside the box before it goes on. This checks four things with the
app's real click watcher:
- each click is seen;
- it passes through the overlay to the window beneath;
- "inside the box" is judged right;
- which coordinates the watcher reports (this is why it runs at two display scales).

It opens a grey window with a red box over it in the middle of your screen. **Click inside the red box 5 times,
then 5 times in the grey area outside the box.** It closes on its own after 10 clicks, or after 90 s.

- [x] **R4.1 At your usual display scale.** *(2026-12-17: run, read from her saved file.)*

  ```powershell
  node scripts/ask-recon/run.mjs task-press
  ```

  Paste the output. If your scale is 100%, the last lines will say the coordinate question isn't answered. That's
  expected; R4.2 answers it.
- [x] **R4.2 At 125% or 150%.** *(2026-12-17: run, read from her saved file.)* Settings, System, Display, Scale: pick 125% (or 150%). Run the same command again,
      paste the output, then put the scale back.

---

## R5. Acting on real controls (`scripts/uia-act-recon.ps1`): ONLY WHEN YOU SAY SO

**Not part of this round. Run it only after you've told me to.** It is the one recon that acts: it presses,
toggles and selects real controls and sends real keys, so that M44d knows what Windows really does when the app
acts. Its safeguards:
- It acts only in one app you name. Notepad must be an empty Untitled one, so nothing is typed into a file of
  yours. In Settings, it touches no toggle: it only changes the page and back, and types "dark" in the search box,
  then clears it.
- Before every act it checks that the app is still in front, and stops at once if it isn't.
- Without `-IAgree` it only prints its steps and does nothing:

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/uia-act-recon.ps1 -App notepad
  ```

When you say so:

- [x] **R5.1 Notepad.** *(2026-12-17: run on her say; every act returned, nothing threw.)* An empty Untitled Notepad. Run it, and click Notepad within 5 s. Afterwards, close that
      Notepad with **Don't save**.

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/uia-act-recon.ps1 -App notepad -IAgree
  ```

- [x] **R5.2 Settings.** *(2026-12-17: run on her say; every act returned, nothing threw.)* Settings open on any page. Click it within 5 s.

  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/uia-act-recon.ps1 -App settings -IAgree
  ```

- [x] **R5.3 An elevated Notepad (optional).** *(2026-12-17: run, but stopped before acting: View found 0, most likely the elevated Notepad was in front at the start. Optional; spec.md §9 M44.)* Start Notepad as administrator, and read its window number (hwnd) from
      R3's output. Add `-Elevated <that number>` to R5.1's command. Partway through, the script asks you to bring the
      elevated Notepad to the front.

---

## When you're done

- Paste the outputs, and say which boxes ran.
- Keep or send the three `*-controls.json` files from R1. They are written in the repo folder and are not committed
  until I've read them.
- Nothing here ticks any M44 live checklist box.
