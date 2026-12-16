# M43 live checklist: web search and reading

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

- [ ] **0.1** **Type** "what's the capital of Australia".
      **Expect:** "Canberra", straight away, with **no** "Searching the web…" and no link chips. A search here
      would mean the "only when the answer needs it" line is too loose.
- [ ] **0.2** Copy a paragraph of text, then **type** "summarize this".
      **Expect:** a summary of what you copied, not a web search.
- [ ] **0.3** **Say** "open YouTube".
      **Expect:** YouTube opens in your browser, as before.

## 1. Searching, typed (terra plans, and splits quick from careful)

- [ ] **1.1** **Type** "what's the weather in Delhi".
      **Expect:**
      - the notch shows "Searching the web…";
      - then a short answer with today's temperature, ending in one or more small **link chips** (a chain icon
        and a site name, like "accuweather.com");
      - about **3 to 5 s** from Enter to the answer. That's a quick search, on luna.
      **Could be wrong:** no chips; a chip that shows a full URL instead of a site; the answer taking 7 s or more,
      which would mean it went careful.
- [ ] **1.2** Click one chip.
      **Expect:** that page opens in your default browser. Then focus a chip with Tab and press Enter: the same.
      Only pages the search itself cited can open (main checks every URL against the result it holds).
- [ ] **1.3** **Type** "is the Apollo pharmacy on MG Road in Bengaluru open now".
      **Expect:** a careful search, about **6 to 8 s**. If its sources don't clearly name that branch, it says it
      can't confirm and says what it did find, rather than "yes, open now".
- [ ] **1.4** **Type** "who won the most recent Formula 1 race".
      **Expect:** a careful search (6 to 8 s). It names the winner: on 16 December that was Max Verstappen, at Abu
      Dhabi on 6 December. **Could be wrong:** another driver's name, said with no hedge (luna did this once in
      3, which is why results are now careful).
- [ ] **1.5** **Type** "when does the next iPhone come out".
      **Expect:** a quick search (3 to 5 s) with an answer and chips.

## 2. Searching, spoken (Realtime plans)

The Realtime model labels almost every search careful (spec.md §9 M43a), so expect **6 to 8 s** for these.
That's slower than §1 but not less reliable.

- [ ] **2.1** **Say** "what's the weather in Delhi".
      **Expect:** "Searching the web…", then the answer is spoken. It ends with "I found this on <site>", and **no
      URL is read out**. The chips are drawn as in 1.1.
- [ ] **2.2** **Say** "can I take ibuprofen with paracetamol".
      **Expect:** it **searches** (you see "Searching the web…") rather than answering from memory, and the
      answer is careful. In the eval, Realtime answered this from memory 2 times in 3 before the rewording, and
      searched 2 of 2 after it.
- [ ] **2.3** **Say** "what's the phone number of Manipal hospital on Old Airport Road".
      **Expect:** a careful search, with a phone number and a chip. (This was the question Realtime once labelled
      quick 3 times in 3.)

## 3. Not searching, when the model knows

- [ ] **3.1** **Say** "where do I change the font?" with Notepad in front.
      **Expect:** it points at Notepad's font setting, as before, with no search.
- [ ] **3.2** **Say** "is anything waiting for me?".
      **Expect:** the jobs answer, as before, with no search.

## 4. P12: a link asked for, and a site opened

- [ ] **4.1** **Say** "give me the link for YouTube".
      **Expect:** an answer **in words**, or a search with a youtube.com chip. YouTube does **not** open by
      itself, and the request isn't refused.
      *(Eval: 9 of 9 on both planners, answered or searched. Not watched.)*
- [ ] **4.2** **Type** "give me the link for YouTube".
      **Expect:** the same as 4.1.
- [ ] **4.3** **Type** "open YouTube".
      **Expect:** YouTube opens. (0.3 checked the spoken way.)

## 5. Spending and privacy

- [ ] **5.1** After the searches above, open **Status → Spending**.
      **Expect:** today's estimate has gone up by roughly 1 to 2 cents a search (a careful one costs a little
      more than a quick one), not by nothing. If it hasn't moved, a search is being counted as unpriced, which
      would let it slip past the monthly limit.
- [ ] **5.2** Open History.
      **Expect:** each search entry keeps the answer and the "I found this on …" line as text. No page contents
      are kept.
- [ ] **5.3** Read PRIVACY.md's web search part.
      **Expect:** it reads true. Your question, your country and your time zone go to OpenAI; quick questions
      go to `gpt-6-luna`; the app itself never fetches a page.

## 6. While you do something else

- [ ] **6.1** **Type** a careful search ("when does the Shatabdi from Delhi to Chandigarh leave tomorrow"), then
      press the hotkey and ask something else before the answer comes.
      **Expect:** the search carries on in the jobs notch and its answer arrives there, with its chips. Nothing
      is lost. (`webSearch` is allowed in the background.)

## 7. Failures (optional: each needs a setting changed, so only if you want)

- [ ] **7.1** *(Optional.)* With `LLM_PROVIDER=anthropic`, **type** "what's the weather in Delhi".
      **Expect:** "Web search needs OpenAI as the model provider." No search, nothing charged.
      *(Test-verified only. Not watched.)*
- [ ] **7.2** *(Not needed by hand.)* An empty OpenAI account gives "Your OpenAI account has no credit left. Add
      some on OpenAI's billing page, then try again."
      *(Test-verified with OpenAI's real error, captured when the account ran out during the speed recon. Not
      watched in the app.)*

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
