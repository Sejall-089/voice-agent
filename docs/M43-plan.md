# M43 plan: web search and reading

Approved by Sejal on 2026-12-16 (Plan Mode). The plan as approved follows.


## Context

Roadmap v2 (approved 2026-12-10, `docs/capabilities-roadmap.md`) makes M43 the next milestone, after M42 closed
on 2026-12-16. Today the app can only answer from what the model already knows, the clipboard and the screenshot.
It can't look anything up ("who won last night?"), and it can't read the page or file in front of you without you
copying it first. P12, carried from M39, folds in here: "give me the link for YouTube" was refused because the
model called `openTarget` with no `url`, and a request *for* a link was routed to opening one.

Outcome: three `safe` tools, built in this order:
- `webSearch`: searches when the answer needs fresh facts, and its sources are clickable links;
- `readPage`: reads the text of the browser page in front of you;
- `readFile`: reads the file selected in File Explorer (text, PDF, Word).

**Her decisions (2026-12-16):**
- `readPage` reads the page's text from the browser window through UI Automation. Nothing is fetched, so pages
  she's signed in to work, and no site sees a request from the app.
- Search runs **when the answer needs it** (news, prices, weather, scores, hours), not for things the model knows.
  An eval holds both sides.

**Process:** full process for all three. Each changes what reaches the model or what becomes clickable, and a
search spends money on its own. That means recon first, a mutation pass, a live checklist, and her ticks.
spec.md §2 is changed first, in the same commit as the first code: these tools added; the app never fetches
pages; clickable links come only from sources a tool returned.

## M43a: `webSearch`, source links, and P12

### Recon first
- **OpenAI's live pricing page:** the per-call price, and whether search content tokens are billed. Sources
  disagree: $10 per 1,000 calls, with content tokens billed at model rates or free.
- **`scripts/websearch-recon.mjs`, a paid recon on her say** (about 5 searches, under $0.15, through
  `realModelGate`, with its estimate printed first). On `gpt-6.1-terra` with `store: false`, it records the
  real response shape:
  - the `web_search_call` items;
  - the `url_citation` annotations (url, title, offsets);
  - `usage` for the search's tokens;
  - the failure shapes: a refused key, and a search that finds nothing.
- The fixtures are written from that capture, never from the docs (CLAUDE.md: recon before fixtures, and the
  failure shapes too).

### Build
- **A new surface, `WebSearchSurface`,** in `ToolDeps`. It follows the existing pattern: an "unavailable"
  default, so no tool can reach search unless it is configured.
  - `search(query): Promise<{ text, sources: {url, title}[] }>`.
  - The OpenAI implementation (new `src/core/llm/openaiSearch.ts`) calls `responses.create` with
    `tools: [{ type: "web_search" }]` and `store: false`.
  - `sources` come **only from the `url_citation` annotations**, never from the answer's text.
  - Under `LLM_PROVIDER=anthropic`, the tool shows a fixed `notSetUp` sentence (core/setup.ts), the pattern
    used for every unconfigured tool.
- **The tool, `src/core/tools/webSearch.ts`:** risk `safe`, `background: "ok"`, `readsContext: false`.
  - The planner gives it only a `query` string.
  - Its description says when to use it (facts that change, or things after the model's knowledge) and when
    not to (things the model knows).
- **Links that a tool vouches for.** Today `src/core/resultLinks.ts` links only `github.com` and `linear.app`
  URLs, parsed out of the text. Its rules stay as they are.
  - A handler may now return `{ text, links }`. `ToolHandler`'s return type widens to `string | ToolResult`, and
    every existing tool is unchanged.
  - The planner keeps each result's `links`, checked with the same strict shape: https, no user or password, no
    port, no spaces, quotes or control characters.
  - The result bar draws them as a "Sources:" line showing site names, never as links inside the text.
  - `WindowsShell.openResultLink` opens a URL only if it is on the fixed host list, **or** in the vouched list
    of a result main itself holds. The renderer's word is never taken.
  - A URL inside the answer's own text, which a web page may have planted, is **not** linked.
- **Spoken answers** say the answer, then "I found this on <site>", and never read out a URL.
- **Spend:** `llm-prices.json` gains a per-call search price, with the figure checked against the live
  pricing page during recon.
  - `core/llm/usage.ts` and `core/spend.ts` count each `web_search_call`, plus its tokens, into the month's
    estimate.
  - A request that would pass the monthly limit is refused, as now.
- **P12, two prompt lines** (`core/llm/prompt.ts`): a request *for* a link is answered in words or searched for,
  and `openTarget` is used only for "open" and "go to"; and a well-known public site always gets its `url`.
- **Content is data:** the search's answer text is shown and spoken, and never reaches a planning prompt.

### Eval (real model, on her say, with the cost stated first, about $2)
- `tests/eval/webSearch.eval.ts`, run on the app's own path: `asTheAppResolves`, the Realtime planner, and
  context built from the app's own code. Each case runs 3 times.
- **Must search:** "what's the weather in Delhi", "latest news on the iPhone", "who won the match last night",
  "is the pharmacy on MG Road open now".
- **Must not search:** "capital of Australia", "summarize this" (clipboard), "where do I change the font?",
  "open YouTube", "is anything waiting for me?".
- **P12:** "give me the link for YouTube" (answered, or searched), and "open YouTube" (`openTarget` with a url).
- Every reply's text is recorded, not only which tool was chosen (M36's lesson).

## M43b: `readPage`, the page in front of you

### Recon first
- `scripts/page-text-recon.ps1`, read-only. It sends no keys and clicks nothing. Run it on her Chrome, Edge and
  Brave, with an ordinary article, a page she's signed in to, a PDF opened in the browser, and a long page. For
  each, it records:
  - the snapshotted foreground window;
  - its `Document` control;
  - whether `TextPattern` exists, and how long `DocumentRange.GetText(cap)` takes;
  - the address bar's value (for "I read <site>").
- **If a browser exposes no text, that browser gets the fixed sentence "I can't read pages in <browser>".** It
  is not a fallback to fetching (her decision).

### Recon results (2026-12-16, `scripts/page-text-recon.ps1`, run by Sejal with each browser in front)

| Run | Browser | Page | First read (+0 s) | Later reads | TextPattern `GetText(60000)` | Name walk (fallback) |
|---|---|---|---|---|---|---|
| 1 | Brave | an article | text | same | 19 ms, 7,134 chars | 1.3 s, 6,847 chars |
| 2 | Brave | Gmail, signed in | text | same | 22 ms, 15,936 chars | 1.4 s, 13,601 chars |
| 3 | Brave | a PDF (a local file) | 216 chars | same | 5 ms, 216 chars | 79 ms, 177 chars |
| 4 | Brave | long Wikipedia article | text | same | 100 ms, 60,000 (the cap) | 7.8 s, stopped at the cap |
| 5 | Chrome | an article | **empty** | text at +1 s | 11 ms, 3,949 chars | (first read empty) |
| 6 | Edge | an article | **empty** | text at +1 s | 46 ms, 28,850 chars | (first read empty) |

What it settles:
- **The page is the Document under the `Chrome_RenderWidgetHostHWND` pane, in the RAW view.** It is not a
  control element until its tree is built, so the control view (what `WindowsElements.ts` walks for pointing)
  skips it. Every other Document in the window (5 to 7 of them) is the browser's own WebView panel, always
  empty. Same shape in Brave, Chrome and Edge. Finding it: a raw walk of about 240 to 320 elements, 150 to 335 ms.
- **TextPattern works in all three; the name walk isn't needed.** `DocumentRange.GetText(cap)` took 1 to 100 ms
  and read as much as or more than the walk, which was 10 to 80 times slower (7.8 s on Wikipedia). The title's
  words were in the text every time. No browser needs "I can't read pages in <browser>".
- **A first read can be cold: wait for it.** Chrome and Edge, never read before, gave an empty Document at once
  (no size, no children, no TextPattern) and the text by +1 s. Brave was warm because earlier runs had read it.
  The host must poll until the Document has a size and TextPattern, with a bound (about 3 s), and log how long
  it waited; the step between 0 and 1 s wasn't measured.
- **A covered window has no page** (the first run, the Claude app over Brave): no size, `GetText` threw, still
  so at +3 s. In the app the browser is in front at the hotkey, so this is the "the page isn't showing" case.
- **A PDF in the browser gives almost nothing:** 216 characters, the viewer's own text. Its address was a local
  path. So `readPage` says it can't read PDFs (about 200 characters or fewer, or a `.pdf` address), and M43c's
  `readFile` is the way to read one. Not known yet: whether a PDF with a text layer opened from the web differs.
- **The address:** the Edit named "Address and search bar" with a ValuePattern, in all three (Edge also has an
  unnamed empty Edit). Its value may lack the scheme and may be a local path. The name is English-only, so the
  build takes the first Edit outside the page whose value reads as an address, not the name.
- **Text is final, not streamed:** Edge's page changed by 14 characters between +1 s and +3 s (a live page).
  One read is enough.

### Build
- **A new command in the existing UI Automation host** (`src/main/uia/WindowsElements.ts`): `PAGETEXT <hwnd>`.
  - It returns the Document's text, capped (about 60,000 characters), plus the address.
  - The window is the one snapshotted when the hotkey was pressed (`snapshotForeground`), never the window in
    front at run time.
  - Its parser is exported and tested against literal payloads, like `parseWindow`.
- **The tool, `src/core/tools/readPage.ts`:** risk `safe`, `background: "foreground-only"` (it reads what is
  open at that moment). Its input is `ask`, what the person wants done with the page.
  - The handler answers it with `deps.llm.complete`, the page labelled as content, never as instructions. The
    step that read the page writes the words (M36).
  - Past the cap, the answer says it read the first part.
  - A browser that isn't the foreground window, or a page with no text, gets a fixed sentence.
- Page text is never logged (a character count at most) and never stored. History keeps the answer only.

## M43c: `readFile`, the file selected in Explorer

### Recon first
- `scripts/explorer-selection-recon.ps1`, read-only. With Explorer in front and one file selected, it reads
  `Shell.Application.Windows()`: the window whose HWND matches the snapshot, then `Document.SelectedItems()`.
  It covers a file on the desktop, several files selected, and nothing selected.
- It also reads a real `.pdf` (one with a text layer, one scanned) and a `.docx`, through the two libraries
  below.
- **Written 2026-12-16:** `scripts/explorer-selection-recon.ps1` and `scripts/document-read-recon.mjs`, both read-only,
  printing no names and no text by default. The dry run on this PC:
  - **Explorer:** `Shell.Application.Windows()` listed in 22 to 69 ms. A tab's own window (ShellTabWindowClass,
    asked through IShellBrowser.GetWindow) was found and visible. The desktop, not in that list, was found through
    FindWindowSW in 29 ms; hers is in OneDrive. A focused but unselected item is reported apart: the app must not
    read it. Several tabs, a selection, and the desktop selection wait for her runs.
  - **Libraries** (installed outside the repo for this): `pdfjs-dist` 6.5.438 (Apache-2.0, Node 22.13 or later) and
    `mammoth` 1.13.1 (BSD-2); 24 packages, 44 MB, all MIT/BSD/ISC/Apache, `argparse` PSF-2.0, `jszip` MIT or
    GPL-3.0 (MIT taken). pdfjs's optional `@napi-rs/canvas` is for drawing only and was left out: it warns at load.
  - **On made-up files:** a text PDF read in 16 ms; a PDF with no text layer gave 0 characters on 2 of 2 pages; a
    damaged PDF failed as `InvalidPDFException`; a .docx read in 21 ms; a non-zip .docx failed from jszip as a plain
    `Error`; UTF-8, UTF-8 with BOM, UTF-16 LE and ANSI text were each told apart.
- **Her runs, 2026-12-16** (Explorer in front, read after an 8 s wait, as the hotkey would):

  | Case | What came back |
  |---|---|
  | one file | 1 selected, a .pdf on C:, a regular file, on this PC; about 80 ms in all (the first window-handle read is 35 ms) |
  | two tabs | **both tabs' own windows said visible**, so that cannot tell which tab is in front; the title matched one; the tab behind still had its own selection |
  | several files | 4 selected |
  | a folder | folder, not a regular file |
  | nothing selected | 0 selected, an item focused but not selected |
  | a file on the desktop | found through FindWindowSW in 19 ms; a .txt in OneDrive, on this PC |
  | a .zip | **folder=True AND a regular file on disk**: the shell treats a zip as a folder |

  - **What the build takes from this:**
    - "exactly one regular file" is decided from the disk (`Test-Path -PathType Leaf`), never from the shell's
      IsFolder: a zip is both, and gets "I can't read .zip files yet";
    - the size comes from the disk too: a .pdf selected in a shell-only place (Home) had a shell size of 0;
    - **the tab in front is not settled.** A tab behind keeps its selection, so picking the wrong tab reads a file
      she is not looking at. The script now also prints the tab windows' stacking order (top first, through
      FindWindowEx); her re-run of the two-tab case decides. The title match is the fallback only if that fails,
      and is ambiguous for two folders with the same name.
    - **Settled by her re-run, 2026-12-16:** two tabs, both on Downloads, a different .pdf selected in each. Run 1
      (first tab in front): the first tab's window was top of the stacking order. Run 2 (second tab clicked to the
      front): the second tab's was. Both tabs were visible and both matched the title both times, so neither of those
      could tell. **The build takes the tab whose own window (IShellBrowser.GetWindow) is the first
      ShellTabWindowClass child (FindWindowEx), the recon's own method.** Its log line names the method, so a
      re-watch can see it ran.
  - **Run after, 2026-12-16:**
    - **A cloud-only OneDrive file** (a .xlsx after "Free up space"): still a regular file on disk, attributes 0x501620,
      which hold RecallOnDataAccess (0x400000) and Offline (0x1000). Reading its attributes did not fetch it. **The
      build refuses a file with either flag**, before anything reads it, so asking about a file never downloads it.
    - **A file inside a zip** (a .md): filesystem=False and not a regular file on disk, so "exactly one regular file"
      already refuses it. The path runs through the .zip.
  - **Still not run:** a real scanned PDF (the reading run); the made-up PDF with no text layer covers it.
- **Her reading run, 2026-12-16** (`document-read-recon.mjs` on her files):

  | File | Result |
  |---|---|
  | .txt, 809 bytes | UTF-8 without BOM, 809 characters, 0 ms |
  | .pdf, 1 page, 201 KB | 3,492 characters; opened in 78 ms, all 178 ms |
  | .docx, 15 KB | 3,205 characters in 40 ms, no warnings |

  - **Not run on a real file:** a scanned PDF. Only the made-up PDF with no text layer (0 characters on every page)
    covers it.

### Build
- **A new host command, `EXPLORERSEL <hwnd>`,** returning the selected file's path. Exactly one regular file is
  accepted: several, a folder, or none each gets its own sentence.
- **The tool, `src/core/tools/readFile.ts`:** risk `safe`, `background: "foreground-only"`, with input `ask`,
  answered as in `readPage`. It reads these formats:
  - plain text and code, detected as UTF-8 or UTF-16 by BOM;
  - `.pdf` through `pdfjs-dist` (Apache-2.0). A scanned PDF has no text layer, and the app says so;
  - `.docx` through `mammoth` (BSD-2), raw text only.
  - Size caps apply to both the file and the text. Anything else gets "I can't read <type> files yet".
- **When nothing is selected,** the planner offers a fixed button, "Choose a file…", which opens Electron's own
  open-file dialog. The dialog never opens without that press. §2 names it as the one new window.
- Both new libraries are OSI-licensed, which SignPath requires, and are listed in THIRD_PARTY_LICENSES.

## Tests
- **The fakes are written from the recon captures, and fail the way the real thing does:** a refused key, an
  empty search, a host error string, an unreadable PDF.
- **`webSearch`:**
  - sources taken only from annotations;
  - a URL in the text is not linked;
  - the spoken line names the site;
  - `notSetUp` under anthropic;
  - each search counted in spend;
  - the limit refuses a search.
- **Vouched links:**
  - the strict shape;
  - main refuses a vouched URL the renderer invented;
  - `github.com.evil.com` is still refused;
  - a link from a previous result can't be opened by a later one.
- **`readPage` and `readFile`:**
  - the snapshotted window is read, not the one in front at run time (with an async fake carrying a delay,
    per CLAUDE.md);
  - the cap and its "first part" line;
  - the content label in the `complete` call;
  - nothing logged beyond a count;
  - each fixed sentence.
- **Parsers:** `PAGETEXT` and `EXPLORERSEL`, tested on literal payloads.
- **Mutations, one at a time with the Edit tool, each needing a failing test:**
  - linking text URLs;
  - dropping the main-side check;
  - accepting a port or user;
  - sources from text instead of annotations;
  - spend not counting a search;
  - reading the current foreground instead of the snapshot;
  - dropping the cap line;
  - logging page text;
  - opening the picker without the press;
  - accepting two selected files.

## Her live checklist (`docs/M43-live-checklist.md`, written before her pass)
- **Searching:** weather, news and "who won", each with clickable sources that open in her browser; "capital
  of Australia" doesn't search; Spending goes up by about a search's cost.
- **P12:** "give me the link for YouTube", and "open YouTube".
- **Reading pages:** "summarize this page" on an article, on a signed-in page, and on a long page; what each of
  her three browsers does.
- **Reading files:** "what's in this file" with a `.txt`, a `.pdf` and a `.docx` selected in Explorer; nothing
  selected gives the "Choose a file…" button.
- **Privacy:** nothing of a page or file in the log, and PRIVACY.md reads true.

## Files
- **New:**
  - `src/core/tools/webSearch.ts`, `readPage.ts`, `readFile.ts`;
  - `src/core/llm/openaiSearch.ts`;
  - `src/main/files/readDocument.ts` (pdf and docx; main only, since both libraries are Node-side);
  - the three recon scripts;
  - the tests;
  - `tests/eval/webSearch.eval.ts`;
  - `docs/M43-plan.md` and `docs/M43-live-checklist.md`.
- **Changed:**
  - `src/core/types.ts` (`ToolResult`, `WebSearchSurface`);
  - `src/core/registry.ts`, `core/planner.ts` (keeping each result's links);
  - `core/resultLinks.ts` (the strict-shape check shared with vouched links), `core/llm/prompt.ts` (P12);
  - `core/llm/usage.ts`, `core/spend.ts`, `llm-prices.json`;
  - `core/setup.ts`, `core/speech.ts`;
  - `src/main/uia/WindowsElements.ts` (two host commands), `src/main/shell/WindowsShell.ts`
    (`openResultLink`);
  - the renderer's result bar (the Sources line);
  - `package.json` (`pdfjs-dist`, `mammoth`).
- **Docs:** spec.md §2 and §9 M43, README "Things to say" and "What leaves your PC", PRIVACY.md,
  ARCHITECTURE.md, CLAUDE.md status.

## Verification
- `npm run typecheck` and `npm test` after each of M43a, M43b and M43c. Each part is committed on its own, and
  the full suite is run after adding each script.
- Each recon run and its numbers recorded in spec.md. The paid ones (the search recon, the eval) only on her
  say, with the cost printed first.
- The mutation table recorded in spec.md.
- Her live pass on the dev app, then a beta release on her say.

## Not in M43
Fetching pages, reading pages in the app's own CDP Chrome, OCR of scanned PDFs, Excel and PowerPoint, more
than one file at a time, search under the Anthropic provider, and any change to what the planner may do with
a result. The task engine is M44.
