# M35 release checklist — public beta 1.0.0-beta.1

Two sections, kept separate on purpose:

- **Scripted verification (Claude Code).** Claude Code runs these and records what happened,
  with the command and the result. It never ticks a human box.
- **Human checks (Sejal).** Only Sejal can do these. Sejal reports the result in chat; Claude
  Code then ticks the box and writes her stated result as the note, nothing more.

A box is ticked only when its check actually ran and passed. "Expected to pass" is not a tick.

## Build state

| Item | State | Note |
|---|---|---|
| B1 repo hygiene | committed | CSP recon 15/15; mutations recorded in spec.md §9 M35 |
| B2a config layer, "not set up" gate, clipboard toggle | committed | 3618 passed; 8 mutations, 1 survivor turned into a test |
| Test flake (found during B2a) | fixed, committed | drive-letter case loaded modules twice; `scripts/vitest.mjs` + a case-only guard; spec §9 M35 |
| B2b settings window | committed | S1–S7 ticked; H-B2b-1/2/3 passed (Sejal, 2026-11-20); wording notes (a)(b) fixed in a polish commit, (c) → B7 |
| B3 Chrome helper | committed, with the H3 port revision | S9–S11 ticked (re-run after the revision); H3 passed on Gmail (Sejal, 2026-11-20), Notion not re-tested live |
| B4 Calendar | **skipped for beta.1** | run-from-source only; button in post-release-ideas |
| B5 data and logs | committed | S12–S14 ticked; H5a, H5b passed, H5c not run (covered by tests); uninstall half of H5 waits for B7 |
| B6 smoke test | committed | S15–S17 ticked; the packaged run passed in B7 (S20) |
| B7 installer and first-run download | built, awaiting diff approval | S18–S22 ticked; H-B7-1/2/3 are Sejal's |
| B8 CI | not started | must run `npm test` (through `scripts/vitest.mjs`), never a bare `npx vitest` |
| B9 docs | not started | |
| B10 demo script | not started | |

## Scripted verification (Claude Code)

- [ ] **C1** Full test suite and both typechecks, run with the dev app closed.
- [ ] **C2** Secrets scan (gitleaks) and licence audit, re-run clean on the final tree and
      history, **plus a secrets scan of the built `app.asar` and the installer** (Phase A found
      that electron-builder does not exclude `.env` by default).
- [ ] **C3** Build the installer. Silent-install it to a temp directory, run `--smoke-test`
      from the installed copy, uninstall silently, and report leftover files and registry
      entries.
- [ ] **C4** First-run simulation: a fresh user-data folder, only an OpenAI key, faked
      connectors. **Budget: at most 20 real model calls**, with the estimated cost stated
      before running. Trials, each recorded pass/fail:
  - time;
  - date and time;
  - remember, then recall;
  - rewrite clipboard text;
  - one instruction per unconfigured feature (each must give the "not set up" sentence, not
    an error);
  - one chain with faked connectors, including a declined confirm;
  - **side-by-side, `gpt-5-mini` vs `gpt-5`, on 3–4 compose cases** (email reply, Notion note,
    summary). Both outputs go in this file for Sejal to read; she decides the task default.
- [ ] **C5** Export-log redaction: plant fake keys and an email-like string, export, and confirm
      they are masked.
  - Built into `settings-window` phase 4 (B5, 2026-11-20). It plants a key, by shape and by
    value, an email, the real user folder and SENTINEL content, then presses the real Export
    button:
    - all masked;
    - content left out, then present with the box ticked.

    Re-run it here in Phase C against the release build.
- [ ] **C6** Settings storage: confirm no key appears in plaintext anywhere in the user-data
      folder.
- [ ] **C7** Links and commands: every command in the README and quickstart is run or
      statically checked, and every doc link resolves. That includes the claims in PRIVACY.md
      and SECURITY.md (written in B1 for the release state), each checked against the build.
  - [ ] **C7a** Every user-facing string mentioning `.env` is listed by a script and has a
        decision (added 2026-11-20). `node scripts/env-mentions.mjs` prints them, and
        `tests/envMentions.test.ts` fails on any mention without a decision, or any decision
        that no longer matches. Re-run at C7 time; the box is ticked only when every row below
        that names a later item has been done.

        Listing as of 2026-11-20 (17 mentions):

        | Where | What it says | Decision |
        |---|---|---|
        | `core/errors.ts` | Calendar reconnect: "paste the token into .env" | from source only (Calendar is not in the installed app) |
        | `core/settingsForm.ts`, `core/setup.ts` | Calendar not set up: "set the GOOGLE values in .env" | from source only (the installed app shows "from source only" instead) |
        | `core/errors.ts` | "check PIPER_EXE_PATH in .env" | **B7** (the installer manages the Piper path) |
        | ~~`core/gmail/UnavailableGmail.ts`, `core/notion/UnavailableNotion.ts`~~ | ~~"Set CHROME_DEBUG_URL in .env"~~ | **Done in B3:** both now say "Open Settings … Launch Chrome for the agent". Two new dev-only mentions came with B3: the `[main]` line and the status row for `CHROME_DEBUG_URL (.env)`. Still 17. |
        | `main/main.ts` (×2) | No free hotkey: "Set HOTKEY / DICTATE_HOTKEY in .env" | **B9** Limits line now; a hotkey setting in post-release ideas. The installed app has no way to choose a hotkey. |
        | `core/errors.ts`, `core/screen/UnavailableElements.ts` (pointing) | "turn on Pointing in Settings (POINTING_ENABLED=1 in .env from source)" | names Settings first |
        | `core/errors.ts` (connector denied) | "check the X key in Settings (… in .env from source)" | names Settings first |
        | `core/llm/openai.ts` | "add it in Settings (or OPENAI_API_KEY in .env when running from source)" | names Settings first |
        | `core/llm/anthropic.ts` | Anthropic key in .env | dev-only (Anthropic is from source only) |
        | `core/llm/factory.ts` | "LLM_PROVIDER must be set … in your .env file" | dev-only (only a bad `.env` value reaches it) |
        | `core/senders/SlackSender.ts` | `SLACK_WEBHOOK_CHANNEL` blank warning | dev-only (console; the `#` problem exists only in `.env`) |
        | `main/main.ts` | `--ignore-env` console line | dev-only |
        | `renderer/settings/Settings.tsx` | "Set by .env (overrides this)" | dev-only (shown only when the value comes from `.env`) |

        **Fixed now** (not in the list): the pointing chooser said "check the LLM settings in .env"
        and now says "check the OpenAI key in Settings". The Slack sender's fallback said
        "SLACK_WEBHOOK_URL is not set in .env." and now says "Slack isn't set up. Add a bot token
        or a webhook in Settings."
- [x] **Pre-B1: Electron 33 condition** (decision 3). Remote content: none; all three windows
      load local files, the dev URL only when not packaged. No `<webview>` or `<iframe>`.
      contextIsolation on and nodeIntegration off everywhere. **CSP: missing, so the check
      failed.** Sejal chose to add a CSP and stay on 33. After B1: `node scripts/csp-recon.cjs`
      on the built pages passed 15/15 (2026-11-19).

### B2b (settings window): script-verified

Split up front, before any B2b code (Sejal, 2026-11-20). Everything that a script or a test can
check is here; only the look and wording of the window and the first-run flow are left to a person
(H-B2b-1 and H-B2b-2 below).

- [x] **S1** `npm test` passes, including the settings handler, form, key-check and jsdom window
      tests. *(2026-11-20: 3696 passed, 96 skipped, 158 files.)*
- [x] **S2** `node scripts/csp-recon.cjs` covers `settings.html`: no violation, the page renders,
      and the negative control (inline script and eval refused) holds. *(2026-11-20: 19/19.)*
- [x] **S3** `node scripts/ask-recon/run.mjs settings-window` (real Electron, real `safeStorage`,
      hidden window).
  - A saved key appears in **no** main→renderer message, not in the page's HTML, not in any input
    value, and not in web storage.
  - The window shows only set or not set.
  - A typed key travels renderer→main only on the Save and Test channels.

  *(2026-11-20: all S3 checks passed in a 17/17 run. Mutation: a secret's value in the view made
  the main→renderer check fail, which the page alone could not show.)*
- [x] **S4** The same script: the saved key is in plaintext **nowhere** under the user-data folder
      (UTF-8 and UTF-16 searched, with a positive control that proves the search finds it). A dry
      run of C6. *(2026-11-20: 0 of 37 files; the positive control found a planted copy.)*
- [x] **S5** The same script: switching the clipboard toggle off in the window drops the clipboard
      from the very next capture, with no restart; switching it on restores it. *(2026-11-20:
      passed.)*
- [x] **S6** The same script: when Windows refuses to encrypt, the window says the key was not
      saved and why, the typed text stays in the field, and nothing is stored. *(2026-11-20:
      passed, with the `NO_ENCRYPTION` sentence.)*
- [x] **S7** Mutations run and recorded in spec.md §9 M35 (sender check, secret in the view,
      refusal sentence not shown, toggle only on Save, help URL from the renderer). *(2026-11-20:
      all 5 caught: 6, 3, 1, 1 and 1 failing tests.)*

- [x] **S8** "Save and restart" (follow-up, 2026-11-20), the decisions it makes. *(Passed: 4
      window tests and 2 handler tests.)*
  - It saves, then restarts.
  - It never restarts after a refused save; the "not saved" sentence and the typed key stay.
  - It is not offered under `npm run dev`, which cannot relaunch itself.
  - The relaunch is `relaunch` + `quit`, so the app's helper processes are released.

  Mutations: restarting after a refused save (1 failed); allowing a relaunch under the dev server
  (1 failed). Whether a new copy really comes back up is human-only: H-B2b-3.

### B3 (the agent's Chrome): script-verified

- [x] **S9** Tests (2026-11-20):
  - `tests/chromeHelper.test.ts` (27): the port file and netstat fixtures are transcribed from a
    real Chrome 157 on this machine; the launch args; `loopbackOnly`, which judges only the local
    column; the launch/check sequence; the sentences.
  - `settingsHandlers` (+7): `chrome.verified` is written only on a pass and never cleared by a
    failure; both channels are sender-checked.
  - Window (+3).
  - Gmail/Notion fallback tests re-justified: the messages now name Settings.
  - 3753 passed and 96 skipped in all (`npm test`).
- [x] **S10** `npx vite-node scripts/chrome-helper-recon.ts`, against a real Chrome with a
      throwaway profile: 9/9 (2026-11-20).
  - The launcher's check passes, on a random port (not 9222).
  - netstat shows loopback only.
  - The command line has port 0 and no `--remote-allow-origins`.
  - A page at `mail.google.com` and a page at `127.0.0.1` are both refused the debugging socket.
    The first run's public page (`accounts.google.com`) timed out rather than being refused, held
    by Chrome's local-network rule, so the strict check uses a `127.0.0.1` page.
  - Node, with no Origin, gets in (the positive control).
  - After Chrome is stopped, the app says it isn't open.
  - Also `node scripts/ask-recon/run.mjs settings-window`, phase 3 (22/22). The page's own
    **Launch Chrome for the agent** button, through the real IPC and launcher, started a real
    Chrome, showed "Connected…", and recorded the pass. The next start would use the agent's
    Chrome.
- **S9–S11 re-run after the H3 port revision (2026-11-20).** The port-0 lines above are
  history; spec §9 B3 has the revision record.
  - **S9:** `chromeHelper` 54 tests, `settingsHandlers` +1. Full suite: 3781 passed, 96 skipped.
    It ran against a scratch Node build of SQLite, because the throwaway first-run app was open
    and locking the repo's copy. Plain `npm test`, with the app closed and the logging commit in:
    3788 passed, 96 skipped.
  - **S10:** `chrome-helper-recon` 14/14, with a profile path containing a space:
    - the app's own port, saved, never 0;
    - the listener's real command line is the agent's Chrome;
    - **W** `navigator.webdriver === false`, nothing attached;
    - a second Launch keeps the port;
    - **impostor** refused.

    `settings-window` 22/22.
  - **S11:** seven unit mutations, all caught (listed in spec). **W** seen red against real
    Chrome with `--enable-automation` added.
- [x] **S11** Mutations, all caught:
  - `--remote-allow-origins=*`: 1 test failed. Also run against the **real Chrome**: the recon
    failed 3 checks, and a `mail.google.com` page got in.
  - Fixed port 9222: 1.
  - `loopbackOnly` accepting `0.0.0.0`: 2.
  - `verified` written on failure: 4.
  - A stale port trusted: 2.

### B5 (data and logs): script-verified

- [x] **S12** Tests (2026-11-20). `npm test`: 3865 passed, 96 skipped.
  - `logRedact` (29). Every key and token shape; this run's own values; emails; user-folder
    variants (`\`, `/`, `file:///`, JSON-escaped); the content mark. Lines from the **real
    producers** (`createRunInstruction`, the JobRunner detach line) are exported with SENTINEL
    content, so content printed outside the mark would fail.
  - `fileLog` (9). The tee; keys masked before writing; rotation; a failed write (the real fs
    error shape) dropped with one warning; unhandled rejections logged with the cause only.
  - `wipe` (8). Uses the real EPERM shape measured on a running Chrome's profile (part deleted,
    then a throw); a retry when Chrome lets go late; the sentences.
  - `settingsHandlers` (+16). The three channels are sender-checked; export cancel, masking, the
    box exactly `true`, a folder it can't write; delete order, cancel, and a failing step logged
    while the rest runs; the wipe sentence is shown once.
  - `stopAgentChrome` (+4): only a pid confirmed now, never a remembered one.
  - Window (+5).
  - The pinned outcome and detach lines were re-justified for the mark and the reorder.
- [x] **S13** `node scripts/ask-recon/run.mjs settings-window`: 33/33, with phase 4 new.
  - In a real Electron with the real SQLite file and the real file log: the log on disk never
    held the planted key.
  - The page's Export button wrote a file with no key (by shape or value), email, user folder
    or content. With the box ticked, the content was there and the masks held.
  - The page sent only the box's state.
  - Delete ran confirm → stop Chrome → clear → mark → restart. The next start's wipe deleted
    the app's files and kept Electron's, and the next window said "Your data was deleted."
  - Also the **real app's startup order**, in a throwaway folder: start, stop, plant the
    marker, start again. The new log's second line was `delete all my data: deleted memory.db,
    memory.db-wal, memory.db-shm, logs, chrome-profile`, so the wipe ran before the log and
    the database.
- [x] **S14** Mutations, all caught (Edit tool, each reverted):
  - the export ignoring the mark (8 tests);
  - email masking off (4);
  - user-folder masking off (5);
  - the file log writing unmasked (1);
  - the wipe deleting a non-target (2);
  - delete without the confirm (1);
  - `stopAgentChrome` trusting a remembered pid (1);
  - the result printed outside the mark (1).

### B6 (smoke test): script-verified

- [x] **S15** Tests (2026-11-20): `tests/smoke.test.ts` (27). Full suite: 3892 passed, 96
  skipped. It ran against the scratch SQLite build, because the throwaway app was open.
  - Every outcome shape was MEASURED first:
    - `whisper-cli --help` and `piper --help` exit 0;
    - a whisper-cli copy without its DLLs exits `0xC0000135` (STATUS_DLL_NOT_FOUND);
    - a missing exe gives ENOENT;
    - the policy probe's real output as a normal user is the fixture.
  - Covered:
    - each policy risk by name, and PowerShell unwrapping a one-item array;
    - the report masks (user folder, email, key);
    - the exit codes;
    - the order of the nine checks;
    - voice not installed is a WARNING;
    - configured-but-broken binaries, and the Visual C++ case;
    - a native module built for the wrong runtime fails Database by its cause, and the rest
      still run;
    - a helper that is refused, or hangs 15 s;
    - a policy risk alone does not fail the run;
    - no key value is ever in the report.
- [x] **S16** Real runs from source, `electron . --data-dir=<temp> --smoke-test=<file>`, no
  window:
  - **All 9 PASS, exit 0, in 5 s.** The two PowerShell helpers started and stopped, with no
    orphan process or temp folder left. Defender real-time protection is listed as a note.
  - **The same with `WHISPER_EXE_PATH` pointing at a whisper-cli copy without its DLLs:**
    FAILED, exit 1, with "it can't start because a DLL it needs is missing. Most often that is
    the Microsoft Visual C++ Redistributable (x64)…".
  - It must be run with `ELECTRON_RUN_AS_NODE` cleared (the sandbox sets it). Otherwise
    Electron runs as plain Node and fails before the smoke test starts.
- [x] **S17** Mutations, all caught:
  - the DLL-missing code not recognised (2 tests);
  - execution policy counted at any scope (1);
  - one-item arrays dropped (1);
  - a missing program only warning (1).

### B7 (installer and voice download): script-verified

- [x] **S18** Recon (2026-11-20).
  - **The five pins** were downloaded once and hashed:
    - whisper.cpp **v1.9.2** (the newest stable release that still has a Windows zip);
    - `ggml-base.en.bin`;
    - Piper **1.2.0**;
    - the ljspeech `.onnx` and `.onnx.json`.

    242 MB in all. Both Hugging Face hashes equal Hugging Face's own published ones.
  - **The Piper UTF-8 gate PASSED**, decided without ears: `scripts/voice-gate-recon.ts` uses
    the app's own `PiperSynthesizer` (1.2.0 mode) and `WhisperCppTranscriber`.
    - An accented sentence sounded like its ASCII twin.
    - Its codepage-garbled twin came back as "Atilder, copyright, circumflex…".
    - The same run proved whisper 1.9.2 works with the app's flags.
  - **1.2.0 has no `--data-dir`.** That was a latent bug in legacy mode, now fixed and tested.
  - **Fetch failures measured under Electron's own Node:** `ENOTFOUND`, `UND_ERR_SOCKET`
    "terminated", `AbortError`, 404.
  - **`tar -tvf`'s format measured**, with crafted zips. bsdtar refuses `..` only AFTER
    extracting the entries before it, so our check comes first.
  - **`voice-pack-recon --tampered`** against the real Hugging Face URL: a wrong pin fails, the
    file is deleted, and nothing is installed.
- [x] **S19** Tests. `npm test` (scratch SQLite: your throwaway app was open): 3950 passed, 96
  skipped.
  - `voicePack` (21): pins, zip entries, manifest, the config layer, the measured fetch shapes,
    the sentences.
  - `VoiceDownloader` (16), against a local server and the real `tar`:
    - slow (finishes) vs stall (fails);
    - cut, then a Retry that resumes;
    - 404;
    - a wrong hash (deleted, never unzipped or run);
    - cancel;
    - disk;
    - four crafted zips (`..`, absolute, drive letter, symlink);
    - VC++ detect-and-guide plus Check again;
    - an existing pack left intact.
  - Piper +2: no `--data-dir` in 1.2.0 mode, against a stand-in now as strict as the real
    build's own `--help`.
  - Wipe +1 (voice files kept, and the sentence says where); handlers +9; window +5.
- [x] **S20** The installer.
  - `npm run release` (iterated with `--skip-tests` while your app held the SQLite file) built
    `Voice-Agent-Setup-1.0.0-beta.1.exe`, 87.6 MB, plus its `.sha256`.
  - `dist\win-unpacked\Voice Agent.exe --smoke-test` **passed, exit 0**: files in the asar,
    the native SQLite unpacked, key storage, both PowerShell helpers. Its two warnings are
    voice not installed.
  - The asar holds only `out/main`, `out/preload`, `out/renderer`, `connectors.json`,
    `llm-prices.json` and `package.json`, plus the production `node_modules`. No `.env`, no
    recon output, no `out/ask-recon`, no maps, none of our tests, scripts or docs.
  - gitleaks: nothing in our files. 16 third-party false positives (SQLite source, OpenAI SDK
    docs, dotenv README, zod tests).
  - None of your personal strings.
  - `LICENSE.txt`, `NOTICE.txt` and `THIRD_PARTY_LICENSES.txt` (137 packages, all permissive)
    sit beside the exe.
  - **The final build must be a full `npm run release` with the app closed** (C-phase/H8).
- [x] **S21** `settings-window` recon 39/39, with phase 5 new, in a real Electron:
  - the page's own Download button drove the real downloader;
  - the real files came from a local server, with the real pins, `tar`, whisper-cli and piper;
  - the progress bar rose across 18 readings (0 → 223 MB);
  - "Voice is ready. Restart to turn it on.";
  - the paths resolve, with no `PIPER_DATA_DIR`;
  - only the pack remains;
  - a STALL and a CUT under Electron's own fetch each failed with their sentence, leaving
    nothing half-installed.
- [x] **S22** Mutations, all caught:
  - hash compare skipped (1);
  - zip guard skipped (4);
  - staging left behind (4);
  - a total-time limit instead of a stall limit (1);
  - VC++ not recognised (1);
  - the pack outranking settings (1);
  - the wipe deleting `speech` (1);
  - `--data-dir` passed in 1.2.0 mode (1).

### B7: human-only (Sejal reports in chat)

- [ ] **H-B7-1** The real download on your network.
  - Steps:
    1. Settings → Voice → **Download voice files (about 240 MB)**.
    2. Watch the progress bar move, and note roughly how long it took.
    3. Restart.
    4. Give one spoken instruction.
  - Optional: press Cancel once midway and check that Retry starts again cleanly.
- [ ] **H-B7-2** The VC++ message on a clean machine or Windows Sandbox (part of H1). After the
  download, the window should say the Visual C++ Redistributable (x64) is missing, with
  Microsoft's link. Install it and press **Check again**: it should say "Voice is ready".
- [ ] **H-B7-3** Hear the ljspeech voice once (any reply spoken aloud): it is clear and says
  the words.

### Results

**Pre-B1-commit personal-data grep (2026-11-19, requested by Sejal).** A case-insensitive grep
over the whole working folder (not `node_modules`, not `.git`) for: password, "secret key",
Resume, Interview, Vikram, Rajput, `linear.app/sejal`, `throwaway_repo`, `Sejall-089`,
`C:\Users\sejal`, Sejal's email, `xoxb-`, `sk-`, `ghp_` and `lin_api_`.

- **Tracked files, no personal data left.**
  - "Resume" is the pill's Resume button and resuming media.
  - "password" is the URL username/password check, warnings to treat a token like a password,
    and a fake job title.
  - "interview" is a figure of speech in `src/core/chain.ts`.
  - Every token-shaped string is a fake (`sk-test`, `sk-proj-SECRET123`, `xoxb-test-…`,
    `xoxb-1111-2222-abcdef`, `lin_api_THIS_MUST_NEVER_APPEAR`, `lin_api_test`), a regex, or a
    `…` placeholder in docs.
  - No hit for Vikram, Rajput, `linear.app/sejal`, `throwaway_repo`, `Sejall-089`, the machine
    path or the email.
- **Git-ignored, never committed** (`git log --all` on these paths is empty):
  - `.env`: live keys and local paths.
  - `github-recon-out/`, `linear-recon-out/`: real recon captures, including the email.

  Kept locally. B7 must exclude them from the package (and C2 scans the package), and H8 builds
  the public repo from tracked files only.
- **Fixed:** `out/ask-recon/` (git-ignored, generated) held stale bundles from before B1, with
  the old repo, slug and a machine path. Deleted; `scripts/ask-recon/run.mjs` regenerates them
  from the cleaned sources.

## Human checks (Sejal)

### B2b (settings window): human-only

**To see the first-run flow without touching your real settings,** run this from the repo folder
in PowerShell:

```powershell
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
npm run build
node scripts/predev.mjs
Remove-Item -Recurse -Force "$env:TEMP\va-first-run" -ErrorAction SilentlyContinue
npx electron . --data-dir="$env:TEMP\va-first-run" --ignore-env
```

What each line does:

1. Clears a variable some shells set, which would start Electron as plain Node.
2. Builds the app.
3. Rebuilds SQLite for Electron. `npm test` switches it to the Node build, and the app won't
   start on that. This step skips itself when the binary is already the Electron build and in use.
4. Empties the throwaway folder, so each run is a true first run.
5. Starts the app:
   - **`--data-dir`** keeps everything it saves (memory, settings, keys) in that folder, not in
     `%APPDATA%\voice-agent`.
   - **`--ignore-env`** makes it read no `.env` and resolve settings as the installed app does.
   - Both switches work only when running from source; the installed app ignores them.

What to expect:

- The console shows `[main] data folder: …\va-first-run (--data-dir)`, `[main] --ignore-env: …`
  and `[main] no OpenAI key - opening Settings`. Then the Settings window opens.
- **Save and restart** relaunches it with the same switches, so it stays in the throwaway folder.
- Close it from the terminal with Ctrl+C.
- If `npm run dev` is also running, close it first: both would want the same hotkey.

*Tested 2026-11-20:*

- *`npm test`, then these lines:*
  - *SQLite was rebuilt for Electron;*
  - *the app started in the throwaway folder and ignored `.env`;*
  - *every optional feature showed "not set up";*
  - *"Voice Agent — Settings" opened by itself.*
- *The real `%APPDATA%\voice-agent\memory.db*` files' timestamps were unchanged before and after.*

- [x] **H-B2b-1** The settings window's look and wording: every section, label, help line, the
      status list, the Test results, and both "key not saved" sentences read clearly to someone
      who has never seen the app.
  - *Sejal, 2026-11-20: passed, with three wording notes.*
    - *(a) The Google Calendar status line tells the installed app's user to run
      `npm run calendar:connect` and edit `.env`, which a stranger can't do. In the installed app
      it should say Calendar isn't available in this version.*
    - *(b) The four model and effort dropdowns are jargon for a new user. Collapse them into an
      "Advanced" section, closed by default.*
    - *(c) The voice status line ("Speech recognition isn't installed yet") is fine for now, but
      must be reworded with the B7 first-run download.*
  - *(a) and (b) are fixed in their own polish commit; (c) goes to B7.*
  - **Polish, script-verified:**
    - unit tests for (a) and (b);
    - `settings-window` recon 24/24: the real window draws "Advanced" closed, and its dropdowns
      are not visible (`checkVisibility()` false) until it is opened.

    The look of the panel is yours to confirm in passing.
- [x] **H-B2b-2** The first-run flow. With no OpenAI key, the window opens by itself; the
      disclosure line is readable and understood; you paste a key, Save, and Restart; and the bar
      then works. Also, opening Settings again from the gear in the bar, and by starting the app a
      second time.
  - *Sejal, 2026-11-20: passed (first-run flow, the gear, a second launch opening Settings).*

- [x] **H-B2b-3** "Save and restart" really restarts. Run the app with the throwaway command above
      (not `npm run dev`), change a setting, press **Save and restart**, and see the app come back
      with the new setting in effect. No leftover window or second copy should remain.
  - *Sejal, 2026-11-20: passed.*

### Release

- [ ] **H1** Install on a clean Windows machine or a fresh Windows Sandbox/VM: click through
      SmartScreen; the first-run screen is understandable without the README; **check for a
      missing VC++ runtime** (whisper-cli, Piper).
  - B6: on that machine, run `"Voice Agent.exe" --smoke-test="%TEMP%\smoke.txt"` before
    anything else, and keep the file. It names a missing VC++ runtime and each policy that
    could block the app.
- [ ] **H2** Microphone permission prompt, the real hotkeys, and a first voice instruction end
      to end.
- [x] **H3** The agent's Chrome with real Gmail and Notion. In Settings, press **Launch Chrome for
      the agent** (with the throwaway command, or your normal run without `CHROME_DEBUG_URL`).
      Then:
  - a Chrome window opens with Gmail and Notion tabs;
  - the check says Connected, and you restart;
  - you sign in;
  - one Gmail reply draft (`draftReply`, not sent) and one Notion add work;
  - close that Chrome and ask again: the app says it isn't open.

  **Open: blocked 2026-11-20.** Google refused sign-in in the helper's Chrome ("Couldn't sign you
  in — This browser or app may not be secure"). Measured on Chrome 157, from a page served on
  127.0.0.1 with nothing attached over CDP: `navigator.webdriver` is **true with
  `--remote-debugging-port=0`** (4 of 4 runs) and **false with a fixed port (9222, 9333) or no
  port** (6 of 6). The app attaches to nothing before use: 0 connections on the port and every
  tab `attached=false` after the real launcher ran.

  Sejal's hand runs on fresh profiles: **B (fixed port 9333) signed in; C (port 0) was
  refused.** The fix, approved: the app picks the port itself, never 0. The recon now fails if
  `navigator.webdriver` is ever true. A Check says when Google's refusal page is open, matched on
  origin + path only, never storing its address. **Built; H3 resumes on it.** Start from a fresh
  throwaway folder, or a profile that already saw the refusal may keep its cookies.

  **2026-11-20, second H3 run:**
  - Sign-in works, and Check says Connected.
  - "Reply to this mail saying thanks" failed 3 times with the fixed "something went wrong
    before anything was done", each 49–100 ms after it started, with no tool run.
  - The cause was not recorded anywhere, so the console line now names it (spec §9, H3
    follow-up).
  - Sejal retries with the terminal visible.

  *Sejal, 2026-11-20: **passed on Gmail** with the fixed-port launcher. Sign-in worked, Check
  connection said Connected, and "reply to this mail saying thanks" produced a real draft.
  **Notion was not re-tested live this round.** The earlier failed attempt (three rows, 0 steps)
  never recurred, and its cause is unknown. It is recorded in docs/post-release-ideas.md as an
  unexplained one-off; the console line now names the cause if it recurs.*
- [ ] **H4** ~~Calendar setup path as a stranger would do it.~~ **Not applicable for beta.1**:
      Calendar is run-from-source only (B4 skipped). Instead: confirm the README says so plainly.
- [ ] **H5** Uninstall leaves nothing surprising, and "delete all my data" really clears it.
  - B7: uninstall from Settings → Apps. Expect `%LOCALAPPDATA%\Programs\Voice Agent` gone, and
    `%APPDATA%\voice-agent` kept (including `speech\` if voice was downloaded).
  - In Settings → *Your data*, press **Delete all my data…** with the agent's Chrome open.
  - Read the native confirm's wording.
  - Press **Delete everything**: the app closes that Chrome and restarts into first-run Settings
    saying "Your data was deleted."
  - Check the data folder holds only Electron's housekeeping.
  - Also try it once with a Chrome of that profile opened by hand: the sentence should name the
    profile.
  - And export a log once: read the file as a stranger receiving it would.

  *Sejal, 2026-11-20:*
  - ***H5a** (export log, default options, read as a stranger): **passed**. No email, name or
    instruction text was found.*
  - ***H5b** (Delete all my data with the agent's Chrome open): **passed**. The confirm was
    clear, the app restarted, Settings said "Your data was deleted.", and the agent's Chrome
    closed.*
  - ***H5c** (delete while a hand-opened Chrome holds the profile): **not run, by choice;
    covered by tests**:*
    - *`tests/wipe.test.ts`:*
      - *"a Chrome that is STILL open: everything else deleted, the profile reported, in plain
        words": the real EPERM shape measured on a running Chrome's profile, and the sentence
        naming the profile;*
      - *"Chrome let go late: retried, and deleted on a later try".*
    - *`tests/chromeHelper.test.ts` → stopAgentChrome, which shows a Chrome that isn't
      confirmed as the agent's is never stopped:*
      - *"someone else on the saved port: nothing is stopped";*
      - *"a REMEMBERED pid is not enough: the port must hold it now".*
  - ***Still open:** the uninstall half of H5 needs B7's installer.*
- [ ] **H6** README read-through for tone, accuracy and claims Sejal can stand behind.
- [ ] **H7** Record the demo video and GIFs.
- [ ] **H8** Final diff review, then **push to a new public repository from one squashed
      commit** and publish the release. Sejal does this herself; this repository stays private
      with its history. Before pushing:
  - **Set the squashed commit's author to Sejal's GitHub noreply email**
    (`<id>+<login>@users.noreply.github.com`), in both `user.email` and the commit's author.
  - **Build the squash from tracked files only** (for example `git archive HEAD`), never by
    copying the folder. The working folder holds git-ignored files with real data that must not
    reach the public repo: `.env` (live keys), `github-recon-out/` and `linear-recon-out/`
    (real account data, including Sejal's email address and Linear workspace). Confirmed by the
    pre-B1-commit grep (2026-11-19).
