# M42 live checklist: a beta other people can install

**Closed 2026-12-16, on Sejal's call: 23 of 26 ticked.** Open, as named gaps: **5.3** (the demo video) and
**5.5** (testers), both hers for later; **1.4** stays open to watch for, only if it recurs. Not covered by a
script either: all three need a person. Re-watches R1 to R7 all passed.

What only a person can check, for M42a to M42g (`docs/M42-plan.md`). Everything a script could check has run;
the results are in spec.md §9 M42 and in `docs/M35-release-checklist.md` (C1 to C7).

**How to report:** say the box number and what you saw. I tick a box only on your word, and check it against
the app's log where the log can say. A box that fails gets a finding below it, and is fixed and watched again.

**Order:** §1 and §2 on this PC, whenever you like. §3 is the first release and needs my tag first: I ask
before making one. §4 needs a second Windows user and is best after §3, from the real download. §5 is
before strangers get the app.

## 1. This PC, on Electron 45 (M42a)

The two window scripts that need someone at the keyboard, re-run on Electron 45. Each prints what it
measured; send me the output, or say it's done and I'll read it. Run them with the app closed, from your
terminal in the project folder.

- [x] **1.1** `npx electron scripts/scale-recon.cjs`. It shows a few labelled cards. Change the display scale
      (Settings → System → Display → Scale, 125% to 150%), wait for the cards to settle, then put it back.
      **Pass:** FIXED-HIDDEN opens centred at the new scale, as on Electron 33, and there's no NOTE asking for
      a repeat. It changes no setting itself and sends no keys.
  *(Sejal, 2026-12-15, scale 150% to 125%: only the VISIBLE windows were on screen at the change, so the run is valid. FIXED-HIDDEN opened at x 448, centred in the 1536-wide work area for a 640-wide card; APP-HIDDEN opened off centre at 384, the old fault the fix exists for. The NOTE came at the change back to 150%, after Done, when every window was already shown, and does not apply to the first change.)*
- [x] **1.2** `npx electron scripts/key-hold-recon.cjs`. Tap Ctrl+M once, hold it about 2 seconds, then
      about 5. **Pass:** each hold is seen as held until you let go, and the release is seen within about
      50 ms, as on Electron 33. It reads the keyboard only.
  *(Sejal, 2026-12-15: two holds, about 1.2 s (20.31 to 21.50 s) and about 4.9 s (23.80 to 28.69 s). Each was seen as held all the way, the key repeating every 30 ms, and each release was seen 32 ms and 21 ms after the last repeat. No separate tap: the 40 s ran out at a third press, Ctrl alone at 37.27 s.)*
- [x] **1.3** History's **Copy** button on an entry. **Pass:** the entry's text pastes into Notepad.
  *(Sejal, 2026-12-15: done.)*
- [ ] **1.4** If it happens again: a press of about 9 seconds where you spoke and nothing came back. Say
      roughly when, and I'll read the log for it. *(Seen once in M41's live pass; not explained.)*

## 2. Spending (M42d)

- [x] **2.1** On a day you've used the app, compare **Status → Spending** with OpenAI's usage page
  *(Sejal, 2026-12-15: the app said about $0.08 for today, counted since 15 December; OpenAI's usage page said $0.07 for 15 December, within 20%. Seen mid-afternoon IST, so both still counting.)*
      (platform.openai.com → Usage) for the same project. **Pass:** the app's figure is within about 20% of
      OpenAI's. OpenAI's days are in UTC and the app's month is in your time, so compare a whole month, or
      allow for the 5½ hours at its edges. Other programs using the same key count only on OpenAI's side.

## 3. The first release (M42f)

Needs: I tag `v1.0.0-beta.1` on your say, and GitHub builds a draft. *(Done 2026-12-15: the draft is on
Releases; its hashes were checked against the installer. Nothing is published.)*

- [x] **3.1** The draft on Releases has the installer, its `.blockmap`, `.sha256` and `latest.yml`, is marked
      pre-release, and its notes give the SHA-256. Read it, then press **Publish**. *(Sejal, 2026-12-15: published 12:14 UTC.)*
- [x] **3.2** Download the installer from the release page in a browser. Its SHA-256 matches the notes
      (the README's `Get-FileHash` line). **Pass:** the two match. *(Sejal, 2026-12-15: they match.)*
- [x] **3.3** SmartScreen shows "Windows protected your PC", and **More info → Run anyway** installs it.
      **Pass:** as the README describes it. *(Sejal, 2026-12-15: installed. GitHub counts one download of `latest.yml` since, likely the installed copy's first look for updates.)*
- [x] **3.4** Then I tag `v1.0.0-beta.2` (a change to nothing but the version), you publish it, and you leave
  *(Sejal, 2026-12-15: updated beta.1 to beta.2; the log shows "installing 1.0.0-beta.2, then starting again" at 12:39:05 and "updated from 1.0.0-beta.1 to 1.0.0-beta.2" at 12:39:36 UTC. Two findings: **F1** the notch's "Restart to update" line closed by itself before she could press it, so she used the Status page's button; **F2** after the restart the Settings window opened on its Accounts page, and the "Updated to version" line showed on the Status page rather than the notch. History survived the update. It is the same history as the copy run from source, because both use the one data folder, `%APPDATA%\voice-agent`.)*
      the installed beta.1 running. Within a day, or a minute after its next start, the notch offers
      **Restart to update**. Press it. **Pass:** the app comes back, the notch says "Updated to version
      1.0.0-beta.2.", and History and memory are as they were.

## 4. A clean install, as a second Windows user

These are M35's boxes, done in one sitting from the real download (§3). The steps are in
`docs/M35-release-checklist.md` ("Clean install as a second Windows user").

- [x] **4.1** M35 **H1**: SmartScreen, the smoke test, the first-run setup. *(Sejal, 2026-12-15, as VA Test, beta.2 from the release page: hash checked, SmartScreen's "Windows protected your PC" shown and passed with More info → Run anyway, installed, smoke test 1 PASSED with the 2 expected warnings, setup done with a key made for the test.)*
- [x] **4.2** M35 **H2**: the real hotkeys, the microphone permission, a first spoken instruction. *(Alt+Space typed and spoken both answered; Ctrl+M typed a sentence into Notepad once the voice files were in. F4: the first 3 spoken tries after setup timed out on Realtime and fell back, then it worked from the 4th.)*
- [x] **4.3** M35 **H-B7-1**: the voice files downloaded on a real network, with the progress bar. *(about 3 minutes, 18:31:45 to 18:34:47 UTC. F3: Restart now restarted the app 4 s later with no visible sign. Smoke test 2 PASSED, whisper and Piper included; F6: its cache errors came from running it beside the open app.)*
- [x] **4.4** M35 **H-B7-3**: the voice heard once, clear. *(spoken, clear.)*
- [x] **4.5** M35 **H5**, the uninstall half: **Delete all my data**, then uninstall from Windows Settings →
      Apps. **Pass:** no `Voice Agent` folder under that user's `AppData\Local\Programs`, no `voice-agent-updater`
      under `AppData\Local` (fixed in M42g, C3), and no shortcuts. `AppData\Roaming\voice-agent` stays, by design
      (PRIVACY.md, "Deleting your data"): after Delete all my data it holds only the voice files, Electron's own
      housekeeping and the empty database the restart made. *(Pass line reworded 2026-12-16, M42 finding F7: it
      first named the Roaming folder, which is never removed.)*
  *(Sejal, 2026-12-16 00:18 IST, as VA Test: Delete all my data logged "deleted memory.db, logs" and setup opened at the key; uninstalled from Settings; `Programs\Voice Agent` and `voice-agent-updater` gone; no shortcuts. `%APPDATA%\voice-agent` stays with the voice files and an empty database made at the restart, by design (`deleteAppDataOnUninstall: false`, PRIVACY.md); the Pass line naming the Roaming folder is wrong and needs rewording.)*

## Re-watches for the findings (2026-12-16)

Fixed after the pass; each needs one look, on a build that has the fix (`npm run dev` is enough except R3).
*(2026-12-16: `v1.0.0-beta.3` carries all four, its draft built and its hashes checked. Publish it, and an
installed beta.2 updating to it is R1.)*

- [x] **R1 (F1)** With an update ready, the notch's "Version … is ready" stays about a minute, long enough to
      press **Restart to update**. **Pass:** pressed from the notch, the app restarts and says "Updated to …".
      Needs a release after this fix, so it waits for the next version.
  *(Sejal, 2026-12-16: beta.2 to beta.3. The offer came 2 to 3 minutes after the start and stayed up; pressed from the notch, the log shows the install at 19:45:40 UTC and 1.0.0-beta.3 starting at 19:45:58. The "Updated to" line came 1 to 2 minutes after the press, as she saw it.)*
- [x] **R2 (F3)** Voice and privacy → **Restart now** (the voice card, after a download) or Accounts → the
      Chrome card's. **Pass:** "Restarting…" at once, and after the restart the window opens again on that
      page. Needs the installed app, or `npx electron .` after a build: under `npm run dev` it can't restart.
  *(Sejal, 2026-12-16, installed beta.3, from the Pointing card's Saved banner: the window reopened on Voice and privacy. The first try opened on Accounts because the installed app on her account had no saved OpenAI key (`no OpenAI key - opening Settings`; the copy from source reads .env), which also explains F2. With the key saved it passed.)*
- [x] **R3 (F6)** The smoke test run while the app is open. **Pass:** no "Unable to move the cache" or "Gpu
      Cache Creation failed" lines, and on a PC with saved keys the Settings line says they're usable.
  *(Sejal, 2026-12-16, installed beta.3 with the app open: PASSED, exit 0, no cache or GPU cache lines; Settings "loaded; 1 key saved; the OpenAI key is set". The 2 warnings are whisper and Piper not installed for the installed copy on her account. The safeStorage deprecation lines (F5) are still printed.)*
- [x] **R4 (F4)** After a start, the first spoken tries. **Pass:** each logs "connected in … ms" or "not
      connected (…) after … ms:" naming the step, so the next step can be chosen.
  *(Sejal, 2026-12-16, installed beta.3 after a fresh start at 19:55:13 UTC: five presses, each logged "connected in" 1240 to 2155 ms, the socket open at 1007 to 1920 ms of it; none timed out, so F4 did not recur. Three were heard and answered. No answer was spoken: Piper isn't installed for the installed copy on her account, as R3's smoke test said.)*

- [x] **R5 (F8)** In a copy with voice off (no OpenAI key and no voice files, or Voice and privacy set to this
      computer with no voice files), hold Alt+Space about 3 seconds. **Pass:** the log shows one
      `instruction hotkey accepted` and one `[hold] Alt+Space repeats ignored while it is held`, and the bar
      opens once. Needs a build with the fix: the next release, or a run from source with
      `--data-dir=<folder> --ignore-env` (the full command is in `docs/M35-release-checklist.md`).
  *(Sejal, 2026-12-16, from source with `--data-dir` and `--ignore-env`, no key and no voice; the bar said "Type your instruction — voice isn't set up yet." Five presses: each of the four holds logged one `instruction hotkey accepted` and one `repeats ignored` half a second later, and one short tap (20:10:02) logged only its accept. Before the fix one 3 s hold was accepted 70 times. `scripts/predev.mjs`, named in M35's B2b command, no longer exists; that line was skipped.)*

- [x] **R6 (F5)** Saved keys through Electron's async encryption. Needs a build with the fix: the next release,
      installed over beta.3 as an update (so the key beta.3 saved is the one read). **Pass:**
      - the first start after the update logs neither "could not be decrypted" nor "no OpenAI key - opening
        Settings", and a spoken or typed instruction is answered;
      - Settings → Accounts shows the OpenAI key as Saved;
      - a key saved again in Settings, then Restart now, is still Saved and still works;
      - the smoke test run beside the open app says "the OpenAI key is set", and neither its output nor the
        log has a line with "is deprecated" in it.
      Already checked by script (2026-12-16): a key saved with the old calls reads in this build, a key this
      build saves reads with the old calls, and nothing prints a deprecation line
      (`scripts/safestorage-recon.mjs`, `scripts/ask-recon/settings-window.ts`).
  *(Sejal, 2026-12-16, installed beta.3 updated to beta.4 at 20:39:54 UTC. beta.3's last start still logged the decryptString deprecation; beta.4's starts logged none, and no "could not be decrypted" or "no OpenAI key". The key beta.3 saved answered at 20:41:25; saved again at 20:41:56, Restart now reopened Accounts at 20:41:58 and the next instruction answered at 20:42:12. Smoke test beside the open app: PASSED, exit 0, "the OpenAI key is set", no "is deprecated" line.)*

- [x] **R7 (for SignPath)** The installer's Privacy page and crash-report switch. Needs the next release. Use a
      second Windows user, or a PC without Voice Agent, for the first two parts, because the pages show only on
      an install that isn't an update.
      - Run the installer by double-clicking it. After the welcome page there is a **Privacy** page showing the
        privacy policy. It scrolls to the end, the button says Next (not "I Agree"), and nothing is garbled.
      - Next comes a **Crash reports** page with **Send crash reports when Voice Agent breaks** ticked. Untick
        it and finish. On the app's first start, Settings → Voice and privacy shows crash reports **off**, and
        the log says `[main] crash reports: turned off at install`.
      - On your own install, the update from beta.4 shows neither page, and your crash-report setting is as it was.
      Already checked by script (2026-12-16, `scripts/installer-privacy-recon.mjs`, a test build): see spec.md.
  *(Sejal, 2026-12-16, beta.5 from the release page. As VA Test, a fresh install: the Privacy page showed the policy, scrolled to its end, Next not I Agree, nothing garbled (the policy box shows a text cursor before its first line, its focus: harmless); Crash reports came next, ticked; unticked, the first start logged `[main] crash reports: turned off at install` at 21:27:32 UTC and Voice and privacy showed it off. Her own install, beta.4 with crash reports on, updated to beta.5 at 21:34:28: neither page appeared and crash reports stayed on.)*

## 5. Before strangers

- [x] **5.1** M35 **H-B7b**: the look, live (its steps are in the M35 checklist). *(Sejal, 2026-12-15: done.)*
- [x] **5.2** M35 **H6**: read `README.md` as a stranger would. *(Sejal, 2026-12-15: read, it's fine.)* **Pass:** nothing you can't stand behind, and
      nothing a newcomer would need that isn't there. Say which lines to change.
- [ ] **5.3** M35 **H7**: the demo video and GIFs, following `docs/demo-script.md`. Watch it once for anything
      private before it's shared.
- [x] **5.4** Turn on **Private vulnerability reporting** (repository Settings → Advanced Security). **Pass:**
      the Security tab shows **Report a vulnerability**, as SECURITY.md says. *(Sejal, 2026-12-15. GitHub's API says it is enabled.)*
- [ ] **5.5** Two or three first testers have it, each with their own key.

## Findings

*(none yet)*
