# Post-release ideas

Anything that came up during the M35 public beta work and looked like a feature lands here instead
of in the beta. Nothing in this file is promised, scheduled or scaffolded. The order is rough
priority.

1. **Upgrade Electron to a supported major.** *(Done in M42a, 2026-12-14: Electron 45.7.0.)* The beta was to ship on Electron 33.4.11, whose last
   patch was 2025-04-26. The windows load local content only, under a strict CSP, but the
   Chromium underneath is unpatched. Upgrading changes window focus, blur and z-order behaviour
   that M16–M25 measured, so it needs the window recon scripts re-run (`scripts/*-recon.cjs`,
   `scripts/ask-recon/`), not just the test suite.
2. **"Connect Google Calendar" button.** Calendar is run-from-source only in the beta. The packaged
   app would need the loopback OAuth flow (`scripts/calendar-connect.mjs`) inside the app, with
   PKCE and the refresh token in `safeStorage`, plus a guided "bring your own Google Cloud
   client" setup. This reverses M13's "a script, not the app" decision on purpose.
3. **Chrome over a pipe instead of a port** (`--remote-debugging-pipe`). With no TCP listener at
   all, only the app could control the agent's Chrome. It needs a pipe transport in `CdpClient`,
   and ties Chrome's lifetime to the app's. **Measure `navigator.webdriver` first** (H3,
   2026-11-20): `--remote-debugging-port=0` made Chrome report `true`, and Google refused sign-in.
   A pipe may do the same. `scripts/chrome-helper-recon.ts` check W is the test.
4. **A hotkey setting in Settings.** The installed app picks the first free combination from a
   fixed list. If every one is taken, it has no hotkey and only the console says so ("Set HOTKEY
   in .env"), which an installed app cannot do. The beta's README Limits says this (B9). Found by
   the C7a `.env` listing, 2026-11-20.
5. **Code signing and auto-update.** *(Now in roadmap v2's M42, 2026-12-10.)* Both were deferred for the beta. Signing removes the
   SmartScreen warning. The downloaded whisper-cli and Piper are unsigned too.
   - **electron-builder 26**, pinned in B7 at 25.1.8, a long-settled release for Electron 33.
     npm warns that its build-time tree pulls in old `tar@6` / `glob@10`, which never ship in the
     app. On a new build machine it also needs the one-time `winCodeSign` extraction
     (CONTRIBUTING); 26 may not. *(Done in M42a: 26.18, and it does not.)*
6. **The M34 open findings, as the M36 candidates:**
   - memory housekeeping ("forget", stored junk, bare channel facts);
   - the unknown-channel gap;
   - paraphrased first writes refused;
   - "Samurai is this."-shaped writes rule B cannot see;
   - Win+H voice typing marked `typed`;
   - the missing "#";
   - the older queue: re-ask once on a refusal, "what did that job say?", a third connector,
     screen Q&A (built in M36, not yet run live).
7. **Unexplained one-off: a run that failed before anything was done (H3, 2026-11-20).** In the
   throwaway first-run app, after the port fix, "reply to this mail saying thanks" with a long
   marketing email open failed 3 times in a row:
   - each showed "I couldn't finish that: something went wrong before anything was done";
   - each ended 49–100 ms after it started, with no tool and 0 steps;
   - each left an `error` row in the action log and a `failed` job.

   It never recurred: the same instruction then produced a real draft. The cause is unknown.
   The console then printed only the error's class, and "Save and restart" had closed that
   console. The timing fits an OpenAI error the SDK does not retry, or a throw before the
   request was sent; nothing recorded which. **If it recurs, the `[main] error:` line now names
   the cause** (commit eb397c7): status, code, type, param, the cause chain, and where it was
   thrown, never the message. B5's file log will keep that line after a restart.
8. **Run H-B7-2 on a truly clean Windows, in a VirtualBox VM.** The beta's clean-machine sitting
   used a second Windows user, because this PC runs Windows Home (no Windows Sandbox, no Hyper-V).
   That user shares the PC's Visual C++ runtime, so the "VC++ missing" message, its Microsoft
   link and **Check again** were never seen on a real machine without it. They are covered by
   tests built on the measured `0xC0000135` (checklist H-B7-2). How to run it:
   - Install VirtualBox. Virtualization is on in this PC's firmware.
   - Use the free Windows 11 Enterprise evaluation ISO: create the VM with type Windows 11, tick
     Enable Audio Input, and share `dist` read-only.
   - Do the sitting there. Step 9 should then show the VC++ message.
9. **Gaps against HeyClicky (heyclicky.com, compared 2026-12-04).** *(2026-12-10, later:
   roadmap v2 renumbers what follows. Web search and reading are M43. Walkthroughs, clicking and
   the agent loop are the task engine, M44 (desktop) and M45 (websites), plus M46 for screen
   points. Routines are M47, connectors M48, preferences M49 and Mac M51. Code signing and
   auto-update (idea 5) are M42.)* *(2026-12-10: the
   capabilities roadmap, `docs/capabilities-roadmap.md`, now covers web search (M41), reading files,
   PDFs and pages (M42), walkthroughs (M43), clicking and open-ended agents (M44, M45), routines and
   launch at login (M46), adding connectors from the app (M47), learning preferences (M48) and Mac
   (M49), each with its scope change approved in outline.)* These are features HeyClicky
   already ships, as its site and changelog (to 1.1.7) describe them, that nothing above covers.
   Gaps already listed above are left out: screen Q&A, "forget", a third connector, the Calendar
   button, the hotkey setting, auto-update and signing. Gaps that spec.md §2 rules out are left
   out too: auto-clicking, open-ended agents, routines, answering a confirm by voice, Mac, and
   accounts. **"Needs §2"** below marks an item that would need the scope changed first. Rough
   priority, highest first:
   - **Web search.** There is no search tool, so "what is X?" or "look up Y" has nowhere to go.
     HeyClicky sends queries to Exa, Brave, Google and Wikipedia.
   - **Spoken-language detection.** Voice uses one fixed `WHISPER_LANGUAGE`. HeyClicky detects
     the language (133 of them) and follows a switch mid-sentence.
   - **Reading whole files, PDFs and web pages.** Today the app reads the clipboard, the window
     title, and the open Gmail message or Notion page.
   - **Launch at login.** There is no `setLoginItemSettings` call in `src/`.
   - **Onboarding.** First run opens the settings window. HeyClicky has a short interactive tour,
     starter examples, "ideas to try" if the tour is skipped, and a way to replay it.
   - **Faster voice answers.** HeyClicky answers about 2 s after the key is released, over
     realtime cloud voice. Local whisper.cpp and Piper are slower; any change here must keep the
     local-only option, because that is the privacy advantage.
   - **Voice settings.** A choice of Piper voices, a speed control (HeyClicky: 0.5x to 1.5x), and
     captions on screen while the app talks. Captions need §2 (a new window or a change to the
     result window).
   - **Better dictation.** A custom-word dictionary, hands-free mode (HeyClicky: double-tap), and
     "change what it typed", which revises the text it just typed, in place.
   - **Follow-up questions.** A follow-up keeps the previous answer and screen in context.
     HeyClicky keeps a chat history. Needs §2 if it means a chat window. *(M36: up to three
     recent turns now go with each request; the chat window is planned for M38.)*
   - **Learning preferences without being told.** HeyClicky picks up "shorter", "yes or no
     first" and "simpler words" from how you react. Here only an explicit `remember` writes a
     fact, which is deliberate after M33/M34, so this needs its own design.
   - **Drawing more than one mark, and step-by-step walkthroughs.** `pointAt` draws one marker,
     which disappears (M36 added an arrow to it). HeyClicky draws arrows, circles, lines and highlights that follow the
     page as it scrolls, and walks through up to 15 steps. Needs §2 for anything beyond the
     single-highlight overlay.
   - **Adding connectors from the app.** HeyClicky has 100+ apps, more than one account per
     app ("Work", "Personal"), and MCP servers the user adds. `connectors.json` deliberately
     cannot add a connector, and there is no OAuth or "connect an app" screen. Each new
     connector is still a cost question to ask about (§2).
   - **Working on any website.** HeyClicky has a browser extension that works on any site in the
     user's own Chrome, Edge, Brave or Arc. The agent's Chrome here drives Gmail and Notion only.
   - **Suggested next steps.** HeyClicky shows next-step buttons after an answer and a few
     suggestions each morning. Needs §2 (new UI, and possibly scheduling).
   - **Interface in more than English** (HeyClicky: 18 languages). Light and dark everywhere,
     a waveform and clearer states shipped in M35 B7b.
   - **HeyClicky's interaction design**, left out of B7b because each needs §2 changed (new
     window behaviour), and the focus and z-order recons re-run:
     - a small "island" anchored at the top centre of the screen in place of the floating bar;
     - a buddy bubble that follows the cursor and points as it talks.
