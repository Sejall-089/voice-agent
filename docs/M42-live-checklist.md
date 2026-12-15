# M42 live checklist: a beta other people can install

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

- [ ] **1.1** `npx electron scripts/scale-recon.cjs`. It shows a few labelled cards. Change the display scale
      (Settings → System → Display → Scale, 125% to 150%), wait for the cards to settle, then put it back.
      **Pass:** FIXED-HIDDEN opens centred at the new scale, as on Electron 33, and there's no NOTE asking for
      a repeat. It changes no setting itself and sends no keys.
- [ ] **1.2** `npx electron scripts/key-hold-recon.cjs`. Tap Ctrl+M once, hold it about 2 seconds, then
      about 5. **Pass:** each hold is seen as held until you let go, and the release is seen within about
      50 ms, as on Electron 33. It reads the keyboard only.
- [ ] **1.3** History's **Copy** button on an entry. **Pass:** the entry's text pastes into Notepad.
- [ ] **1.4** If it happens again: a press of about 9 seconds where you spoke and nothing came back. Say
      roughly when, and I'll read the log for it. *(Seen once in M41's live pass; not explained.)*

## 2. Spending (M42d)

- [ ] **2.1** On a day you've used the app, compare **Status → Spending** with OpenAI's usage page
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
- [ ] **3.4** Then I tag `v1.0.0-beta.2` (a change to nothing but the version), you publish it, and you leave
      the installed beta.1 running. Within a day, or a minute after its next start, the notch offers
      **Restart to update**. Press it. **Pass:** the app comes back, the notch says "Updated to version
      1.0.0-beta.2.", and History and memory are as they were.

## 4. A clean install, as a second Windows user

These are M35's boxes, done in one sitting from the real download (§3). The steps are in
`docs/M35-release-checklist.md` ("Clean install as a second Windows user").

- [ ] **4.1** M35 **H1**: SmartScreen, the smoke test, the first-run setup.
- [ ] **4.2** M35 **H2**: the real hotkeys, the microphone permission, a first spoken instruction.
- [ ] **4.3** M35 **H-B7-1**: the voice files downloaded on a real network, with the progress bar.
- [ ] **4.4** M35 **H-B7-3**: the voice heard once, clear.
- [ ] **4.5** M35 **H5**, the uninstall half: **Delete all my data**, then uninstall from Windows Settings →
      Apps. **Pass:** no "Voice Agent" folder under that user's `AppData\Roaming` or `AppData\Local\Programs`,
      no `voice-agent-updater` under `AppData\Local` (fixed in M42g, C3), and no shortcuts.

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
