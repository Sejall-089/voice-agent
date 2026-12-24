# Keys: a task asks only before a risky key

Approved by Sejal on 2026-12-24 (Plan Mode). The plan is kept as approved; changes since are added as "Since approval" notes.

## Context

You want a task to ask only when something is really risky: sending, ordering, paying, deleting, losing work. Today ten keys always
ask, whatever they would do. Enter asks in a search box, and Ctrl+C asks every time. Too many questions teach a person to press yes
without reading.

The fix is to judge **what the key would do where the keyboard is**, not the key's name. The rules stay fixed in code. The AI can't lower
them, and neither can a page's words.

This changes a safety rule in `spec.md` §2, so it gets the **full process**: a check of your apps first, a mutation pass, and your live
look. It sits between M45 and M46.

## What will ask

| Key | Doesn't ask | Asks |
|---|---|---|
| Enter | in a search box; on a harmless button, link or menu item | everywhere else |
| Space | the same places, and while typing in a text field | everywhere else |
| Ctrl+Enter, Shift+Delete | never | always |
| Delete | while editing text | everywhere else (files, emails, list items) |
| Ctrl+S, Ctrl+W, Ctrl+Q, Alt+F4, Ctrl+V (new) | once per task, if **your own words** asked to save, close or paste | otherwise |
| Ctrl+C, Ctrl+F (new) | always | never |

The other keys (Tab, arrows, Escape, Backspace and so on) stay as they are: no question.

**The details that make it safe**

- **"Can't tell" asks.** That covers a chat box, an ordinary form field, a list item, a read-only page, or an app that doesn't say
  where the keyboard is.
- **"Harmless" is the rule buttons already have:** no risky word in the name or id. On a web page it also mustn't send a form or
  start a download. For keys, OK, Yes, Continue, Confirm and similar answers also ask, because the name doesn't say what you'd be
  agreeing to.
- **Your words means a request to do it.** "Save it and close" counts. "Don't save" and "find a café close to me" don't.
  "Close the tab" doesn't allow Alt+F4, which closes the whole window. One request covers one press.
- **It checks again just before pressing.** If the keyboard moved and the key would now need a question, it doesn't press, and looks
  again.
- **Paste** never goes into a password, card or code field.
- **The question says more:** `Press Enter on "Send" in Slack?`, or `Press Enter in Slack? I can't tell what it will do there.`

**Limits to know before you approve**

- **Ctrl+F works in desktop apps only.** In a browser it opens the browser's own bar, which a task never touches. For the same reason
  Ctrl+W, Ctrl+Q and Alt+F4 stay refused in web pages.
- A web page can call something a search box and do more when Enter is pressed. The app can't see that. The same is true of buttons today.
- What gets pasted can be seen by OpenAI in the next step, like anything else on the screen.
- **One small extra, for consistency:** pressing a real Search *button* on a page will stop asking even when you didn't say "search".
  Otherwise Enter wouldn't ask and the button would.

## Build order

**1. Check what your apps report (before any rule is written).**
- A read-only script, `scripts/ask-recon/focus-facts.ts`. You click into about 8 places: a Notepad page, a File Explorer
  file and its search box, a Settings search box, a chat box, an email list, a Save dialog button. It sends no keys and presses
  nothing.
- It prints only the kind of control, whether it can be edited, and whether its name matches one of the app's word lists. Never a name,
  title or text.
- I run the web half in a throwaway browser: the search boxes of the seven sites you use tasks on (YouTube, Wikipedia, Amazon,
  GitHub, Reddit, Spotify, Google), and whether Ctrl+V, Ctrl+C and Ctrl+A really work through the extension's channel. No sign-in,
  no model, no cost.
- If the results change the table, I come back to you before building.

**2. The rules, in core, against fakes.**
- New `src/core/task/keyRisk.ts`: `keyRiskOf(combo, focus, words)` gives the tier and the reason. Pure. It reuses
  `riskyNameIn` and `wordsOf` (`task/riskyNames.ts`), `webRiskOf` (`web/risk.ts`), `isPlainRisky` (`web/plain.ts`), and the search
  form rule and `refusedFieldOf` (`web/facts.ts`).
- New `src/core/task/keyWords.ts`: did her words ask to save, close or paste? Built on `pastFillers` and `wordsOf`
  (`core/pageRequest.ts`), in the style of `core/webRequest.ts`.
- `task/keys.ts`: add Ctrl+F and Ctrl+V. The fixed `risky` flag becomes one of `never`, `always`, `where` or `asked`.

**3. Where the keyboard is.**
- `TaskHands` gains `keyboardAt(window)`, for the three ways in:
  - desktop: the `FOCUS` host command also returns the control's row (`Task-Row`, as `WEBFOCUS` already does);
  - extension or the agent's Chrome: `focused()` and `look()` in `CdpTaskHands.ts`;
  - no extension: `WEBFOCUS`, already there.
- `task/engine.ts` reads it for `pressKeys` only, **before** its last pause check, so nothing new is awaited between that check and
  the step. It passes it on as `task.keyboard`, and counts which of her words were used. A failed read means "can't tell".

**4. The tool and the press.**
- `tools/task/keys.ts`: the tier, the question, the narration and the handler all use the one `keyRiskOf` result.
- A press that wasn't confirmed is judged again in the hands from a fresh look, and refused as `unconfirmed` if it would now ask.
- Paste goes through the same focus checks as `typeText`.
- The log line gains the kind of control and the reason (`key Enter | on Edit | asks unknown`), never a name.
- `web/risk.ts`: a search form's own button no longer needs her words.

**5. Docs, in the same commits:** `spec.md` §2 (Keys) and §9, the CLAUDE.md rule "risky keys are always confirmed", ARCHITECTURE.md,
SECURITY.md, PRIVACY.md with `build/privacy.txt`, `docs/STATUS.md`, and this plan as `docs/keys-plan.md`.

## Verification

- **Tests:** every row of the table, both ways, in all three ways in. The focus read is async in the fakes, with cases where the keyboard
  moves between the look and the press, she pauses during the look, or the look fails. Old tests that say "Enter is
  confirmed" are re-justified, not just changed.
- **Mutation pass** with `scripts/mutate.mjs`. Rules broken include: "can't tell" let through; a chat box taken for a search box; a
  form's Enter not asked; "don't save" taken as save; a second close on one request; the re-check skipped; paste into a password
  field; a risky word ignored; Delete on a list item not asked.
- **Check scripts** in throwaway browsers: `web-act-check`, `web-task-check`, `extension-check`, `plain-task-check`, with new steps for
  Enter in a search box, a form and a chat box.
- **The full suite once, and the typecheck.**
- **No paid model test is planned.** The only wording that changes is the list of keys. If I think one is needed, I'll tell you
  the cost first.
- **Your live look, in one sitting:** one list of about 12 boxes, then one re-watch if anything is found.

## Since approval

**Step 1, the web half (2026-12-24, `scripts/search-boxes-recon.ts`):** a throwaway Chrome, signed in to nothing. Nothing was typed or
pressed on a site.

| Site | Its search box | A search by M45's form rule |
|---|---|---|
| YouTube, Wikipedia, Amazon, Spotify | an input in a form that only fetches | yes |
| GitHub | an input called "Search GitHub", in no form | no form to judge, so its own name must say it |
| Google | a TEXTAREA (`name=q`, `role=combobox`) in a form | no: the rule refuses every textarea, and the page script reports no form for one |
| Reddit | not found: the page showed no box to a browser without a window | not known, so Enter asks there |

- So the key rule needs two shapes the button rule doesn't have: a search input in no form, and a one-line search textarea like Google's.
- **Ctrl+V** sent the way the app sends keys today is taken by a page as a paste. Tried on a page that stopped it: the clipboard was not
  read or changed. Ctrl+C was not tried, because it would have replaced what was on it.

**Step 1, her apps (2026-12-24, her run of `scripts/focus-facts-recon.ps1`, 18 places; a PowerShell script, where the plan said
`.ts`).** Kinds only; no name was recorded.

| Where | What Windows reports | So |
|---|---|---|
| A Notepad page | Document, editable | text |
| A file in File Explorer | ListItem that says it is **editable**, and can be opened and selected | not text: Delete asks |
| The search boxes of File Explorer and Settings | Edit, calling itself a search | a search box |
| WhatsApp | a Pane only | can't tell: asks |
| Notepad's Save window | a Pane only | can't tell: asks |
| Items in a browser page, without the extension | Group or Text | can't tell: asks |

- **The one rule tightened:** the plan said "Delete while editing text", and "editable" would have taken a file for text, because a file can be
  renamed. What is text is now decided by the kind of control. The table she approved is unchanged.

**Built (2026-12-24).** `core/task/keyboard.ts`, `keyRisk.ts`, `keyWords.ts` and `core/web/keyboard.ts` are new. Differences from the plan:
- `keyRiskOf` is `whyKeyAsks`; the flag's fourth value is `wished`.
- A yes holds for one place. After it, the window may take a moment to give the keyboard back, so on the desktop it looks up to 4 times, 100 ms
  apart. If the keyboard comes back somewhere else, nothing is pressed.
- The question names only what a key lands on (a button, a link, a file). A window's or a text box's name is left out, since it doesn't say
  what the key does.
- A search form that has a button with a risky id, or one that sends it elsewhere, is no search.

**Checked by script (2026-12-24)**
- Typecheck clean. Full suite: 7,631 passed, 205 skipped, 291 files.
- **Mutation pass: 55 rules broken, 55 caught.** All nine that the plan names are among them, and so is the argument that tells the press what let it
  through being dropped on the way (M45 R2's fault).
- Real browsers, throwaway: `web-act-check` (59 ok, with new steps for Enter in a search box, a form and a chat box, Google's and GitHub's shapes,
  and Ctrl+V), `web-task-check` (22), `extension-check` (23), `plain-task-check` (38).
- The real Windows reader named what had the keyboard, 4 times in 4, in about 30 ms once warm.
- **Not checked:** `scripts/ask-recon/task-act.ts` was brought up to date but not run, since it presses real keys on her desktop. No real-model
  eval was run; the keys' description to the model did change (Ctrl+V and Ctrl+F were added).

**Known limits**
- "Close this with Alt+F4" isn't read as asking to close ("close it…" and "close this window…" are), so it asks once.
- Pressing a *button* in an app uses M44's shorter word list, which has no "order" or "confirm". Keys use the longer list everywhere. Changing the
  button rule is outside this plan.

**Her live look (2026-12-24): 9 of 12, and three fixes** (K1 to K3, causes in `docs/keys-live-checklist.md`)
- **An empty file picker in a search's form is fine** (`facts.ts`, `isHers`); one that holds a file is not. The live page says which.
- **A window that closes while it is read** is read past (`follow.ts`), at most twice in one round.
- **A paste answered in words** runs as a task (`webRequest.ts`, `taskInstead: "paste"`).
- Full suite: 7,639 passed. Mutation pass: 14 rules broken, 14 caught, one only after a test was added for it (nothing in front for longer than
  the settle wait). `web-act-check`: 61 ok, with the picker empty and holding a file.

**Her re-watch (2026-12-24): 2 of 3, and two more fixes** (K5 and K6, same file)
- **Alt+F4 goes one key event at a time** (`WindowsInputInjector.ts`, `comboLine`, `ComboApart`). Notepad ignores it sent in one go.
- **A page that never finishes loading** is read once its new document's content is in and has been quiet for a second (`settle.ts`, `watch.ts`).
  Opening a site, and going to a tab that is already loading, still wait up to 10 seconds (`taskPages.ts`, `untilLoaded`).
- Mutation pass: 10 rules broken, 10 caught. `ComboApart` itself is C# in the host script, which no test reaches: the check script and her look cover it.

**Her last look (2026-12-24):** R5 done; Alt+F4 closes Notepad (R4), and one more fix (K7)
- **The task's own window closing is not her switching** (`follow.ts`, `WindowClosed`; `engine.ts`, the end `closed`). The run still ends there.
- Full suite: 7,655 passed. Mutation pass: 12 rules broken, 12 caught. `web-task-check` and `extension-check` passed. `plain-task-check` failed 13 lines once,
  from its first act on, then passed 38 of 38 twice with its window watched as being in front: most likely the window had lost the front (not proven).

**R6 (2026-12-24):** the ending is right; two more fixes (K8)
- **The steps so far name the key** (`request.ts`, `historyLine`). A change to what the model is told, checked by tests only: no real-model eval was run.
- **A window of the task's own that comes up during the read is read instead** (`follow.ts`, `isCovered`), at most twice in a round.
- Full suite: 7,659 passed. Mutation pass: 7 rules broken, 7 caught, one only after a test was added for it (a browser's bubble over a page).

**Closed 2026-12-25** on her last look (R7): 3 steps, no question, Notepad saved and closed.

**Built since, with its own plan (`docs/dialogs-plan.md`):** the buttons of Windows' older dialogs reach the app as "Pane" with no action (K4). Fixing it would let a task press Yes, Save or
Delete in them, so it needs its own plan.

Live list: `docs/keys-live-checklist.md`.
