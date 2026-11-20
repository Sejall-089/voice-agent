# Post-release ideas

Anything that came up during the M35 public beta work and looked like a feature lands here instead
of in the beta. Nothing in this file is promised, scheduled or scaffolded. The order is rough
priority.

1. **Upgrade Electron to a supported major.** The beta ships on Electron 33.4.11, whose last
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
5. **Code signing and auto-update.** Both were deferred for the beta. Signing removes the
   SmartScreen warning. The downloaded whisper-cli and Piper are unsigned too.
   - **An app icon:** the beta uses Electron's default.
   - **electron-builder 26**, pinned in B7 at 25.1.8, a long-settled release for Electron 33.
     npm warns that its build-time tree pulls in old `tar@6` / `glob@10`, which never ship in the
     app. On a new build machine it also needs the one-time `winCodeSign` extraction
     (CONTRIBUTING); 26 may not.
6. **The M34 open findings, as the M36 candidates:**
   - memory housekeeping ("forget", stored junk, bare channel facts);
   - the unknown-channel gap;
   - paraphrased first writes refused;
   - "Samurai is this."-shaped writes rule B cannot see;
   - Win+H voice typing marked `typed`;
   - the missing "#";
   - the older queue: re-ask once on a refusal, "what did that job say?", a third connector,
     screen Q&A.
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
