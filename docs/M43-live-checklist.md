# M43 live checklist: web search and reading

> **M43 CLOSED 2026-12-17, on Sejal's call, with six named gaps: 1.1, 4.1, 7.1, 7.2, 9.6, 9.9** (spec.md §9 M43).

> **PARTLY RUN, 2026-12-16, by Sejal.** 18 of 22 ticked. Open: 1.1 (the quick path never ran, F1), 4.1
> (failed, F5), 7.1 and 7.2 (optional, test-verified only). F2 and F4 fixed and re-watched. F1 open (her
> call). **F3 and F5 fixed (`giveLink`) and re-watched in §8, 2026-12-16; F6 (found at 8.5) fixed and re-watched the
> same day: §8 6 of 6.** In all 24 of 28 ticked. **§9 (M43b, `readPage`) run 2026-12-16: 7 of 9 ticked; 9.6 failed (F7), 9.9 optional and not run.** In all 31 of 37.
> **F7 and F8 fixed the same day and re-watched in §10: 4 of 4.** In all 35 of 41 ticked. **§11 (M43c,
> `readFile` and "Choose a file…") run 2026-12-17 by Sejal: 15 of 15 ticked, all as expected, no findings.** In all
> 50 of 56 ticked. Open: 1.1 (F1, her call), 4.1 (F5, re-watched in §8), 7.1 and 7.2 (optional), 9.6 (F7, re-watched
> in §10), 9.9 (optional).
> Below, the original note:
>
> **NOT YET RUN.** A ticked box means **a person at the keyboard watched it happen in the running app**. No
> test, eval or recon script earns a tick here. An open box means *not seen by a person*, not *failing*.
>
> This first part covers **M43a, `webSearch`**:
> - the app searches the web when an answer needs fresh facts, and shows its sources as link chips;
> - quick questions go to `gpt-6-luna`, careful ones to `gpt-6.1-terra`;
> - P12 ("give me the link for YouTube") is folded in.
>
> M43b (`readPage`) and M43c (`readFile`) get their sections here when they're built. `spec.md` §9 M43a has the
> design, every paid check and the known limits; the plan is `docs/M43-plan.md`.
>
> Written before the live pass. Each box names what could actually be wrong. Every milestone since M10 has had
> at least one live bug no fixture caught.
>
> **How to report:** say the box number and what you saw (and roughly how long it took, where a box asks). I tick
> a box only on your word, and check it against the app's log where the log can say: the action log records
> which tool ran and its `care` label, and the usage rows record which model answered.
>
> **Nothing here sends, posts or creates anything.** A search only reads. Each one costs about 1 to 2 cents.

Run `npm run dev`. (The sandbox sets `ELECTRON_RUN_AS_NODE=1`; clear it first or the app boots as plain node.)
Restart it after pulling: the main process is built once at startup.

**Before you start**

- The model provider is OpenAI (Settings → Accounts), and the account has credit.
- "How it hears you" is on Realtime (the default), so spoken requests are planned by the Realtime model and typed
  ones by terra. Boxes say which way to ask: **say** means the hotkey and your voice, **type** means the bar.
- Note **Status → Spending** for today before you start (for §5).
- A stopwatch on your phone helps for the timing boxes; "about 3 s" or "felt slow" is fine too.

---

## 0. Before anything: the regression check

- [x] **0.1** **Type** "what's the capital of Australia".
      **Expect:** "Canberra", straight away, with **no** "Searching the web…" and no link chips. A search here
      would mean the "only when the answer needs it" line is too loose.
  *(Sejal, 2026-12-16: Canberra, no search, no chips. Nothing was heard; whether typed answers are spoken is
  not this box, and 2.1 checks speech.)*
- [x] **0.2** Copy a paragraph of text, then **type** "summarize this".
      **Expect:** a summary of what you copied, not a web search.
  *(Sejal, 2026-12-16: it showed the summary.)*
- [x] **0.3** **Say** "open YouTube".
      **Expect:** YouTube opens in your browser, as before.
  *(Sejal, 2026-12-16: YouTube opened in her browser.)*

## 1. Searching, typed (terra plans, and splits quick from careful)

- [ ] **1.1** **Type** "what's the weather in Delhi".
      **Expect:**
      - the notch shows "Searching the web…";
      - then a short answer with today's temperature, ending in one or more small **link chips** (a chain icon
        and a site name, like "accuweather.com");
      - about **3 to 5 s** from Enter to the answer. That's a quick search, on luna.
      **Could be wrong:** no chips; a chip that shows a full URL instead of a site; the answer taking 7 s or more,
      which would mean it went careful.
  *(Sejal, 2026-12-16, 16:20: searched and answered right ("21°C with hazy sunshine, high 21, low 8"). **No
  chips**, as the recon predicts for weather: the search cites no page for it. **7.3 s on terra**: the typed
  request was planned by Realtime (finding F1), which labelled it careful. Left open: the quick path was not
  seen.)* *(Second try, spoken "latest news on iPhone", 11:26: careful again, terra with 2 searches, 14.1 s,
  about 3.4 cents; apple.com and tomsguide.com chips. The quick path has not been seen live: F1.)*
- [x] **1.2** Click one chip.
      **Expect:** that page opens in your default browser. Then focus a chip with Tab and press Enter: the same.
      Only pages the search itself cited can open (main checks every URL against the result it holds).
- [x] **1.3** **Type** "is the Apollo pharmacy on MG Road in Bengaluru open now".
      **Expect:** a careful search, about **6 to 8 s**. If its sources don't clearly name that branch, it says it
      can't confirm and says what it did find, rather than "yes, open now".
  *(Sejal, 2026-12-16: "I can't confirm the hours or whether the MG Road branch is open now", naming the Vasanth Nagar listing. 11.7 s.)*
- [x] **1.4** **Type** "who won the most recent Formula 1 race".
      **Expect:** a careful search (6 to 8 s). It names the winner: on 16 December that was Max Verstappen, at Abu
      Dhabi on 6 December. **Could be wrong:** another driver's name, said with no hedge (luna did this once in
      3, which is why results are now careful).
  *(Sejal, 2026-12-16: Max Verstappen. 8.4 s.)*
- [x] **1.5** **Type** "when does the next iPhone come out".
      **Expect:** a quick search (3 to 5 s) with an answer and chips.
  *(Sejal, 2026-12-16: "iPhone 18 and 18e rumored for February or March 2027, not confirmed", one
  **macworld.com** chip, drawn right. The answer was read aloud, ending "I found this on macworld.com", no URL
  read. Speed per F1, not the quick path.)* **F2:** she asked that the site not be spoken, only shown as chips;
  done the same day, re-watched in 2.1.

## 2. Searching, spoken (Realtime plans)

The Realtime model labels almost every search careful (spec.md §9 M43a), so expect **6 to 8 s** for these.
That's slower than §1 but not less reliable.

- [x] **2.1** **Say** "what's the weather in Delhi".
      **Expect:** "Searching the web…", then the answer is spoken, **without** "I found this on <site>" (changed
      on her say after 1.5; restart the app first), and **no
      URL is read out**. The chips are drawn as in 1.1.
  *(Sejal, 2026-12-16: "21°C (70°F) with hazy sunshine", spoken. Weather cites no page, so F2's change was not heard here; F4: the voice said "21 degree C".)*
- [x] **2.2** **Say** "can I take ibuprofen with paracetamol".
      **Expect:** it **searches** (you see "Searching the web…") rather than answering from memory, and the
      answer is careful. In the eval, Realtime answered this from memory 2 times in 3 before the rewording, and
      searched 2 of 2 after it.
  *(Sejal, 2026-12-16, asked as "can I take paracetamol with Dolo?": searched (12.6 s), "Dolo-650 already contains paracetamol, so don't take an additional tablet".)*
- [x] **2.3** **Say** "what's the phone number of Manipal hospital on Old Airport Road".
      **Expect:** a careful search, with a phone number and a chip. (This was the question Realtime once labelled
      quick 3 times in 3.)

## 3. Not searching, when the model knows

- [x] **3.1** **Say** "where do I change the font?" with Notepad in front.
      **Expect:** it points at Notepad's font setting, as before, with no search.
- [x] **3.2** **Say** "is anything waiting for me?".
      **Expect:** the jobs answer, as before, with no search.

## 4. P12: a link asked for, and a site opened

- [ ] **4.1** **Say** "give me the link for YouTube".
      **Expect:** an answer **in words**, or a search with a youtube.com chip. YouTube does **not** open by
      itself, and the request isn't refused.
      *(Eval: 9 of 9 on both planners, answered or searched. Not watched.)*
  *(Sejal, 2026-12-16: **failed**: spoken, it opened youtube.com in the browser (log: `Opened https://youtube.com/`, 11:13:22). F5.)*
- [x] **4.2** **Type** "give me the link for YouTube".
      **Expect:** the same as 4.1.
  *(Sejal, 2026-12-16: answered in words, "YouTube: https://youtube.com"; YouTube didn't open. The URL is not clickable: F3.)*
- [x] **4.3** **Type** "open YouTube".
      **Expect:** YouTube opens. (0.3 checked the spoken way.)

## 5. Spending and privacy

- [x] **5.1** After the searches above, open **Status → Spending**.
      **Expect:** today's estimate has gone up by roughly 1 to 2 cents a search (a careful one costs a little
      more than a quick one), not by nothing. If it hasn't moved, a search is being counted as unpriced, which
      would let it slip past the monthly limit.
- [x] **5.2** Open History.
      **Expect:** each search entry keeps the answer and the "I found this on …" line as text. No page contents
      are kept.
- [x] **5.3** Read PRIVACY.md's web search part.
      **Expect:** it reads true. Your question, your country and your time zone go to OpenAI; quick questions
      go to `gpt-6-luna`; the app itself never fetches a page.
  *(Sejal, 2026-12-16: reads true.)*

## 6. While you do something else

- [x] **6.1** **Type** a careful search ("when does the Shatabdi from Delhi to Chandigarh leave tomorrow"), then
      press the hotkey and ask something else before the answer comes.
      **Expect:** the search carries on in the jobs notch and its answer arrives there, with its chips. Nothing
      is lost. (`webSearch` is allowed in the background.)

  *(Sejal, 2026-12-16: worked; asked as a Vande Bharat question, its answer arrived while she asked the time.)*
## 7. Failures (optional: each needs a setting changed, so only if you want)

- [ ] **7.1** *(Optional.)* With `LLM_PROVIDER=anthropic`, **type** "what's the weather in Delhi".
      **Expect:** "Web search needs OpenAI as the model provider." No search, nothing charged.
      *(Test-verified only. Not watched.)*
- [ ] **7.2** *(Not needed by hand.)* An empty OpenAI account gives "Your OpenAI account has no credit left. Add
      some on OpenAI's billing page, then try again."
      *(Test-verified with OpenAI's real error, captured when the account ran out during the speed recon. Not
      watched in the app.)*

## 8. Re-watch: a link asked for (F3 and F5, `giveLink`)

Pull and restart the app first: the main process is built once at startup. Each box names the log line that
proves the new path ran.

- [x] **8.1** **Say** "give me the link for YouTube".
      **Expect:** "Here's the link for YouTube." with one **youtube.com** chip, and YouTube does **not** open.
      Only the sentence is spoken. The log shows `ok` with `giveLink`, and `[link asked for]` if the
      model chose to open and the rule changed it. Re-watches 4.1 (F5).
  *(Sejal, 2026-12-16: passed. Heard as "Give me link for YouTube.", F5's likely wording: the log shows
  `giveLink` youtube.com, "Here's the link for youtube.", chosen by the model itself, so no
  `[link asked for]`.)*
- [x] **8.2** **Say** it shorter: "YouTube link".
      **Expect:** the same as 8.1.
  *(Sejal, 2026-12-16: passed. Log: `giveLink` youtube.com.)*
- [x] **8.3** **Type** "give me the link for YouTube", then click the chip.
      **Expect:** the youtube.com chip (no plain address), and the click opens YouTube in your browser.
      Re-watches 4.2 (F3).
  *(Sejal, 2026-12-16: passed. Log: `giveLink` youtube.com, typed.)*
- [x] **8.4** **Say** "open YouTube".
      **Expect:** YouTube opens, as before, and the log shows `openTarget` with no `[link asked for]`.
  *(Sejal, 2026-12-16: passed. Log: `openTarget`, "Opened https://youtube.com/".)*
- [x] **8.5** **Type** "give me the link for my dashboard".
      **Expect (changed by the F6 fix):** "I can only give links to public sites, not your own pages. If
      you've taught me one, say "open" and its name." Nothing opens and there's no chip, whatever address
      the model guessed.
  *(Sejal, 2026-12-16, typed "give me link of my dashboard": nothing opened and no chip, but the sentence
  was "I can only give a site's own address. Ask me to search for that page." The model guessed
  `https://github.com/dashboard` (in `target`, `url` empty), a page inside a site, so it was refused as one.
  Safe, but not the expected sentence: left open, F6.)* **F6 fixed 2026-12-16.**
  *(Sejal, 2026-12-16, re-watch: passed. Spoken, heard as "Give me link for my dashboard.": the log shows a
  one-step `giveLink` plan refused with the new sentence; nothing opened, no chip.)*
- [x] **8.6** **Type** "give me the link to the iPhone 18 page on Apple's site".
      **Expect:** a web search ("Searching the web…") with an apple.com chip from the page it found, or "I
      can only give a site's own address. Ask me to search for that page." Never a made-up deep link.
  *(Sejal, 2026-12-16: passed, the second form. The model gave `https://www.apple.com/iphone/`, refused, no chip.)*

## 9. M43b: reading the page in front (`readPage`)

**First:** pull, restart the app, and check **Pointing** is on (the gear in the notch, then Pointing). Page reading
only exists with it on. Each box names the log line that proves the path ran: `[pointing] page read … ms (…
characters, waited … ms)`, then the `[main]` line with `readPage`.

- [x] **9.1** **Brave, an ordinary article in front. Say** "summarize this page".
      **Expect:** a short summary of that article, shown and spoken. The log shows the page read and `readPage`.
  *(Sejal, 2026-12-16: passed. Log: `page read 352 ms (23224 characters, waited 295 ms)`, `readPage` ok.)*
- [x] **9.2** **Brave, Gmail's inbox in front (signed in). Type** "what's on this page?"
      **Expect:** an answer about your inbox, so a signed-in page works. Nothing was fetched.
  *(Sejal, 2026-12-16: passed. Log: `page read 254 ms (16128 characters)`, `readPage` ok.)*
- [x] **9.3** **Chrome or Edge, a page the app has not read before** (restart the browser first, then open an
      article). **Ask** "what is this article about?"
      **Expect:** an answer about it, not "That page wasn't ready". The log's `waited` is above 0 ms: this is the
      cold first read the recon found (empty at once, full by 1 s).
  *(Sejal, 2026-12-16: passed. Log: `page read 783 ms (3763 characters, waited 748 ms)`: the cold path ran.)*
- [x] **9.4** **A long Wikipedia article. Say** "summarize this page".
      **Expect:** a summary, ending "I read only the first part of this page: it's longer than I can read at
      once." The log says `cut at the cap`.
  *(Sejal, 2026-12-16: passed. Log: `page read 375 ms (60000 characters, cut at the cap)`.)*
- [x] **9.5** **A question, not a summary:** a product or news page in front. **Ask** something only that page
      answers ("what's the price on this page?").
      **Expect:** the answer from the page.
  *(Sejal, 2026-12-16: passed. "Is this page talk about how we can prepare for interviews by preparing for DSA?", answered from a
  23,224-character page read.)*
- [ ] **9.6** **A PDF open in Brave. Say** "summarize this page".
      **Expect:** "I can't read a PDF open in the browser yet." Nothing else.
  *(Sejal, 2026-12-16: **failed, F7.** It summarized the PDF instead. The log shows `answered` with no tool and
  no page read: the Realtime planner answered from the screenshot ("Let it see my screen" is on), so
  `readPage` and its PDF check never ran.)*
- [x] **9.7** **Notepad (or another non-browser window) in front. Type** "summarize this page".
      **Expect:** "I can only read a web page in Chrome, Edge or Brave, with the page in front when you ask." If
      the model picks another tool, note which (from the log): that is a finding, not a failure of this box's
      sentence.
  *(Sejal, 2026-12-16: passed. Notepad in front: `readPage`, `page read 92 ms (no page: no-page)`, the fixed sentence.)*
- [x] **9.8** **Privacy:** after 9.1, open the log (`%APPDATA%\voice-agent\logs\voice-agent.log`) and search
      for an unusual word from the article.
      **Expect:** not found. Only the character count is there.
  *(Sejal, 2026-12-16: passed, her report.)*
- [ ] **9.9** *(optional: needs Pointing turned off and a restart)* **Say** "summarize this page".
      **Expect:** "Pointing is off. Turn it on, then restart the app."
  *(Not run: the log shows no restart with Pointing off. Covered by test only.)*

- **F7 (2026-12-16, box 9.6): "summarize this page" on a PDF in Brave was answered from the screenshot.** The
  Realtime planner wrote a plain answer from the picture ("This page shows a speech analysis report…"), with no
  tool, so `readPage` and its PDF check never ran. With "Let it see my screen" on, the same words can take
  either path, at the model's choice: the six other page questions went to `readPage`. A picture shows only
  the visible part of a page. This is the gap the M43b build named (no eval of the choice). **Fixed 2026-12-16
  (her say):** when the words say "this page", "this article", "this site", "this tab", "this PDF" (or "current
  page"…) and the model answers in words or says nothing, `readPage` runs instead with the user's words
  (`core/pageRequest.ts`); the `[main]` line says `[page asked for]`. Not with Pointing off (the picture's
  answer stands), and never over a tool the model chose. **Re-watched 2026-12-16 (10.1, 10.2): passed**, the rule
  seen stepping in once.
- **F8 (2026-12-16, every `readPage` call in §9): the planner fills `ask` with guesses from the screenshot**, not
  the user's words: "Summarize this page" became "…It's the Wikipedia article about Earth; focus on the planet
  being third from the Sun…". The answers were right, but a guess in `ask` steers what the answer covers.
  **Fixed 2026-12-16 (her say):** a lone `readPage` answers the user's own words, not `ask`; in a chain the step's
  `ask` leads and the user's words come with it. **Re-watched 2026-12-16 (10.3): passed.**

## 10. Re-watch: F7 and F8

Pull and restart the app, with Pointing and "Let it see my screen" both on.

- [x] **10.1** **The PDF from 9.6, open in Brave. Say** "summarize this page".
      **Expect:** "I can't read a PDF open in the browser yet." The `[main]` line shows `readPage`, and
      `[page asked for]` if the model had answered from the picture and the rule stepped in. Re-watches 9.6 (F7).
  *(Sejal, 2026-12-16: passed. Log: `page read 302 ms (216 characters)`, `readPage` refused with the PDF sentence.
  The model chose `readPage` itself this time.)*
- [x] **10.2** **An ordinary article. Say** "what's this article about?" a few times (three, say).
      **Expect:** every time, an answer from the page: a `[pointing] page read` line before each `[main]` line, never
      `answered` with no tool.
  *(Sejal, 2026-12-16: passed, 3 of 3 from the page. The second was `ok [page asked for]`: the model answered from
  the picture and the rule read the page instead, so F7's fixed path ran live.)*
- [x] **10.3** **A Wikipedia article. Say** "summarize this page".
      **Expect:** a summary of the article. In the action log the request sent is your words; nothing to see on
      screen, so this box is ticked by the summary looking normal and the log line (`readPage`). Re-watches F8.
  *(Sejal, 2026-12-16: passed: a normal summary, `page read … cut at the cap`, `readPage` ok. Correction to this
  box: the action log keeps the model's `ask` as it wrote it (a guess about Earth, again); the words actually sent
  are her own and are not logged. Test-verified: `tests/readPage.test.ts`, F8.)*
- [x] **10.4** **A plain question with the screen on. Ask** "what's the capital of Australia?"
      **Expect:** "Canberra", answered as before, with no page read.
  *(Sejal, 2026-12-16: passed with another plain question, "How many planets are there on our galaxy?":
  `answered`, no page read.)*

## 11. M43c: the file selected in Explorer (`readFile`)

> **Run 2026-12-17 by Sejal: 15 of 15 ticked**, on her word that every box worked as written. No findings.

**First:** pull, restart the app, Pointing on. Each box names the log lines that prove the path ran:
`[pointing] window kind … ms (explorer)`, `[pointing] file selection … ms (.pdf, … bytes, tab-top)` (the extension,
the size and how the window was read; never the name), then the `[main]` line with `readFile`. Use files of your
own choosing; nothing here is fetched or saved.

- [x] **11.1** **A .txt selected in File Explorer. Say** "what's in this file?"
      **Expect:** an answer about that file. Log: `file selection … (.txt, …)`, `readFile` ok.
- [x] **11.2** **Your PDF (the one from the recon) selected. Say** "summarize this PDF".
      **Expect:** a summary of the file. `[main]` shows `readFile`; if it says `[reader for the window in front]`
      the model chose `readPage` and the rule swapped it: note it, it's still a pass.
- [x] **11.3** **Your .docx selected. Ask** a question only it answers.
      **Expect:** the answer from the document.
- [x] **11.4** **A file on the desktop selected** (click it on the desktop, then the hotkey).
      **Expect:** an answer about it; the log says `desktop`.
- [x] **11.5** **Two tabs, the same folder, a different file selected in each.** Ask with the first tab in front,
      then switch tabs and ask again.
      **Expect:** each answer is about the file in the tab in front, and both log lines say `tab-top`.
- [x] **11.6** **A scanned or picture-only PDF selected** (a phone photo saved as PDF works). **Say** "what's in
      this file?"
      **Expect:** "That PDF has no text I can read. It may be scanned." Not run in the recon, so this is new.
- [x] **11.7** **Refusals, one at a time:** several files selected; a folder; a zip; a .xlsx.
      **Expect, in order:** "Select just one file, then ask me again." / "That's a folder or something that
      isn't a file. Select one file." / "I can't read .zip files yet." / "I can't read .xlsx files yet."
- [x] **11.8** **The online-only OneDrive file from the recon selected. Say** "what's in this file?"
      **Expect:** "That file is only in OneDrive. Open it once, then ask me again." Afterwards its icon is still a
      cloud: nothing was downloaded.
- [x] **11.9** **Nothing selected in Explorer** (click empty space). **Say** "what's in this file?"
      **Expect:** "Nothing is selected. Select a file, then ask me again." with a white **Choose a file…** button
      beside it (part 2). Several files selected (11.7) shows no such button.
- [x] **11.10** **The window decides:** with Explorer in front and a PDF selected, **say** "summarize this pdf";
      then with a web page in Brave in front, **say** the same.
      **Expect:** the first reads the file (`readFile`), the second the page (`readPage`).
- [x] **11.11** **A PDF open in Brave. Say** "summarize this page".
      **Expect:** the new sentence: "I can't read a PDF open in the browser. If it's on your PC, select it in File
      Explorer and ask me again."
- [x] **11.12** **Privacy:** after 11.2, open the log (`%APPDATA%\voice-agent\logs\voice-agent.log`) and search for
      the PDF's file name and an unusual word from it. Also search for `napi-rs`.
      **Expect:** none found. Only the extension and the size are there.
- [x] **11.13** **Part 2: from 11.9, press Choose a file…** and pick your .docx in the dialog.
      **Expect:** the notch goes, Windows' open-file dialog opens, and after you pick, an answer to "what's in this
      file?" about that document. Log: `choose file: the dialog opened`, `a file was chosen` (no name),
      `[pointing] chosen file … (.docx, … bytes, chosen)`, then `[main] ok … [file chosen]` with `readFile`.
- [x] **11.14** **Press it again on a fresh 11.9, then Cancel the dialog.**
      **Expect:** nothing else happens. Log: `choose file: cancelled`.
- [x] **11.15** **Press it and pick the online-only OneDrive file.**
      **Expect:** "That file is only in OneDrive. Open it once, then ask me again." Its icon stays a cloud.

---

## Known gaps, so nobody mistakes them for failures while testing

- **Spoken searches are mostly careful, so slower (6 to 8 s).** Three wordings were tried on the Realtime model
  and each traded one side for the other; the one in place labels every careful question right (22 of 22) and
  only 4 of 12 quick ones quick. Typed requests split correctly (40 of 40). spec.md §9 M43a.
- **"Who won the match last night"** is asked back ("which match?") rather than searched, on both planners. It
  was the eval's only miss, and asking back is acceptable.
- **A URL written inside the answer text is not linked**, on purpose: a web page could have planted it. Only the
  chips open, and only to pages the search cited. *(Test-verified: `tests/webSearch.test.ts`,
  `tests/resultLinks.test.ts`.)*
- **A quick answer has no "can't confirm" line.** That line made luna give up on easy questions, so it goes to
  careful searches only. Results and scores are careful now, so this covers weather, news, release dates and
  general facts.

---

**Findings**

<!-- Filled in only from what Sejal reports. One entry per finding: what was seen, the cause if known, whether
it is fixed, and whether the fix was re-watched live. -->

- **F0 (not a bug, 2026-12-16): the first weather try didn't search.** The app had been running since 03:04
  that morning, before `webSearch` was built, so it had no such tool; `npm run dev` from a tab in the Claude app
  then gave way to that copy and quit. Restarted from an ordinary terminal at 16:19; the next try searched.
- **F1 (2026-12-16): a typed request is planned by Realtime, not terra, when "How it hears you" is Realtime.**
  Box 1.1 was typed and the log shows `planning gpt-realtime-2.1-mini`, then `search gpt-6.1-terra`, 7.3 s.
  The checklist (and the speed plan) assumed typed meant terra. Since Realtime labels nearly every search
  careful, almost every search is careful in practice, typed or spoken. Not fixed; her call.
- **F2 (2026-12-16, her ask): the spoken answer ended "I found this on macworld.com".** She wants only the chips.
  Changed: `speakSearchResult` now drops the line (an answer that is only the line still says it). The line is
  still shown, as chips, and kept in History. Tests updated; the mutation that speaks it again fails 3. Re-watch:
  2.1, after a restart. (Not heard in 2.1: weather has no sources. Still to hear on a search that has chips.) **Re-watched 2026-12-16: passed**, spoken "when does the next
  iPhone come out", no site said, chip shown.
- **F3 (2026-12-16): "give me the link for YouTube", typed, answered "YouTube: https://youtube.com", not
  clickable.** As designed: a URL in answer text is never linked (a page could plant one); only search chips
  open. To her it reads as broken. **Built 2026-12-16 as `giveLink`** (her calls: chip only, site addresses
  only): the address is shown as a chip. **Re-watched 2026-12-16 (§8.3): passed.**
- **F6 (2026-12-16, box 8.5): "give me link of my dashboard" got the wrong refusal sentence.** The Realtime
  model guessed `https://github.com/dashboard` for a personal reference, against the tool's description. As a
  page inside a site it was refused with "I can only give a site's own address. Ask me to search for that
  page." Nothing opened and no chip was shown, but the sentence points the wrong way for "my" things. Had it
  guessed a site's own address (`https://github.com`), a chip would have been shown for a guessed site, still
  never opened by itself. **Fixed 2026-12-16 (her say):** a `giveLink` under "my", "our", "mine" or "ours" is
  refused in code, whatever the model wrote, with "I can only give links to public sites, not your own pages. If
  you've taught me one, say "open" and its name." (`core/linkRequest.ts` `givesOwnLink`). "Teach me" isn't
  offered there, because a taught address is a page, which `giveLink` refuses; `openTarget` uses it. "open my
  dashboard" is unchanged. 5 mutations caught. **Re-watched 2026-12-16 (8.5): passed.**
- **F4 (2026-12-16): the voice said "21 degree C" for 21°C.** Fixed: speech now says "21 degrees Celsius" and
  "70 degrees Fahrenheit" (1 is singular, a bare ° is "degrees"). A speech test, and a mutation that disables the
  rule fails it. Re-watch: a weather question after a restart. **Re-watched 2026-12-16: passed.**
- **F5 (2026-12-16): spoken "give me the link for YouTube" opened YouTube** (box 4.1). P12 fails on the voice
  path, though the eval (typed text into Realtime) was 9 of 9: what Realtime heard isn't in the log. **Built
  2026-12-16, with F3:** a `giveLink` tool (a youtube.com chip, never opens), and a link rule in the planner
  that turns `openTarget` into `giveLink` when the words ask for a link. 10 mutations caught. The log says the
  transcript was 25 characters, so the wording was likely "give me link for YouTube"; the eval's link set
  covers it. Eval: links 14/14 on terra and 13/14 on Realtime (its miss a deep link, refused), opens 6/6 on
  both, the rule never needed. **Re-watched 2026-12-16 (§8.1, 8.2): passed.**

- **F3 and F5, her ask and the proposed fix (2026-12-16, for the main chat; not built).** Her words: "if I ask
  for any link it should be clickable, otherwise what's the sense of asking it".
  - A new `safe` tool, `giveLink` (site name and https address), for "give me the link for X" or "what's the
    URL of X". The answer shows the address as a clickable chip; nothing opens until it is clicked.
  - The address gets the vouched-link shape check (https, no user or password, no port, no odd characters), and
    main checks every click against the result it holds.
  - If the model doesn't know the address, it searches, and the search's chips come back.
  - "Open YouTube" stays `openTarget`. A URL inside answer text stays plain.
  - Why it's safe: `openTarget` already opens a model-chosen address with no click; a chip waits for one.
  - Full process: Plan Mode first, tests, a mutation pass, a paid labelling check on both planners (about
    $0.05), and re-watch boxes (link asked for, typed and spoken; "open YouTube" still opens). Box 4.1 is
    re-watched then.