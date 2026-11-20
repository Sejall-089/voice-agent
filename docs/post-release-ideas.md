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
   and ties Chrome's lifetime to the app's.
4. **A hotkey setting in Settings.** The installed app picks the first free combination from a
   fixed list. If every one is taken, it has no hotkey and only the console says so ("Set HOTKEY
   in .env"), which an installed app cannot do. The beta's README Limits says this (B9). Found by
   the C7a `.env` listing, 2026-11-20.
5. **Code signing and auto-update.** Both were deferred for the beta. Signing removes the
   SmartScreen warning.
6. **The M34 open findings, as the M36 candidates:**
   - memory housekeeping ("forget", stored junk, bare channel facts);
   - the unknown-channel gap;
   - paraphrased first writes refused;
   - "Samurai is this."-shaped writes rule B cannot see;
   - Win+H voice typing marked `typed`;
   - the missing "#";
   - the older queue: re-ask once on a refusal, "what did that job say?", a third connector,
     screen Q&A.
