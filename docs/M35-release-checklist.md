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
| B7 installer and first-run download | committed | S18–S22 ticked; H1, H2, H-B7-1, H-B7-3 are one sitting as a second Windows user; H-B7-2 covered by tests |
| B7b look and feel | committed (not pushed) | S23–S28 ticked; H-B7b waits for Sejal |
| B8 CI | done in M42f | `.github/workflows/tests.yml` runs the typecheck and `npm test` on Windows at every push; `release.yml` builds a tag |
| B9 docs | done in M42g | README for people who use the app; the rest in `docs/DEVELOPER.md`; PRIVACY, SECURITY, CONTRIBUTING, `docs/SIGNING.md` |
| B10 demo script | done in M42g | `docs/demo-script.md` (for H7) |

## Scripted verification (Claude Code)

- [x] **C1** Full test suite and both typechecks, run with the dev app closed. *(2026-12-15, M42g: both
      typechecks clean; 5603 passed, 143 skipped, 233 files and 1 skipped; `tests/envMentions.test.ts` 5 of 5.)*
- [x] **C2** Secrets scan (gitleaks) and licence audit, re-run clean on the final tree and
      history, **plus a secrets scan of the built `app.asar` and the installer** (Phase A found
      that electron-builder does not exclude `.env` by default).
  - *(2026-12-15, M42g, on Sejal's say: **gitleaks 8.30.1**, its SHA-256 checked against the release's own
    checksums, with `.gitleaks.toml`, values redacted.)*
    - *History, `gitleaks git .`: 402 commits. First run, 3 findings, all in `tests/crashReport.test.ts`: its
      planted fake OpenAI key (twice) and the crash-report address's public Sentry key, which ships in every
      copy of the app and only lets a program send a report. Those three exact values were allowlisted, each
      with its reason in the file. **Then: no leaks found.***
    - *The committed tree (`git archive HEAD`, 9.3 MB): **no leaks found.** The repo folder itself also holds
      `.env` (6: the real keys, git-ignored and in no commit) and an old local `dist/` (11, git-ignored).*
    - *Control: a fresh token planted alone, and inside the committed tree, was caught both times (github-pat,
      generic-api-key), so the allowlist hides only the values it names.*
    - *The package: `app.asar` (27 MB) scanned as text, so nothing is skipped: 7 findings, all library text.
      dotenv's Spanish README (a sample key), jose's key-header check, two class names in OpenAI's library,
      and zod's own tests (an example address with `key=`, two sample JWTs). No `.env` in the package. The
      installer is compressed, so no text scan sees into it; what it installs is that `app.asar`. The earlier
      stand-in scan agreed: none of the 7 real values in `.env` anywhere, history and package included.*
    - *Licences: 119 packages, all MIT, ISC, BSD, Apache-2.0, BlueOak, Unlicense, Python-2.0 or OFL-1.1; none
      copyleft.*
- [x] **C3** Build the installer. Silent-install it to a temp directory, run `--smoke-test`
      from the installed copy, uninstall silently, and report leftover files and registry
      entries.
  - *(2026-12-15, M42g, run from Sejal's terminal so the real AppData is measured.)* Installed to a temp
    folder (exit 0, 104 files, one uninstall entry, Start menu and desktop shortcuts; it does not start by
    itself). `--smoke-test` from the installed copy: PASSED, 2 warnings (the voice files aren't
    installed). Uninstalled (exit 0): the folder, the entry and both shortcuts gone, no new
    `HKCU\Software` key, the data folder untouched (1,139 files before and after, as the README says).
    **Found: `%LOCALAPPDATA%\voice-agent-updater\installer.exe` (126 MB) was left behind.** Every install
    stores a copy of itself there for smaller updates, and electron-builder's uninstaller never removes it.
    **Fixed** in `build/installer.nsh`: a real uninstall removes that folder, an update (`--updated`)
    leaves it. Re-run: passed, nothing left. `scripts/update-recon.mjs`, with two checks added for it
    ("the stored installer survives the update", "the uninstaller removed the stored installer"): ALL
    PASSED.
- [x] **C4** First-run simulation: a fresh user-data folder, only an OpenAI key, faked
      connectors. **Budget: at most 20 real model calls**, with the estimated cost stated
      before running. Trials, each recorded pass/fail:
  - time;
  - date and time;
  - remember, then recall;
  - rewrite clipboard text;
  - one instruction per unconfigured feature (each must give the "not set up" sentence, not
    an error);
  - one chain with faked connectors, including a declined confirm;
  - ~~**side-by-side, `gpt-5-mini` vs `gpt-5`, on 3–4 compose cases**~~ *(obsolete: both were shut
    down by OpenAI in December 2026; the app runs `gpt-6.1-terra`, Sejal's choice, spec.md §3f.)*
  - *(2026-12-15, M42g, on Sejal's say: `tests/eval/firstRun.eval.test.ts` on `gpt-6.1-terra`, a fresh
    memory, only the OpenAI key, every other feature on the menu as a not-set-up stub (as `main.ts` builds
    it). **13 of 13 passed, 15 real calls, an estimated $0.017** (the dry estimate said up to $0.11).*
    - *time: "It's 10:46 AM."; date and time: "It's Tuesday, 15 December, 10:46 AM.";*
    - *remember, with no dialog (a first write), then recall gave the address back;*
    - *"make this friendlier" rewrote the clipboard and copied it back;*
    - *Gmail, Notion, Slack, Linear, GitHub, Calendar and pointing each answered with its own sentence,
      called no tool and sent nothing (Calendar: "isn't available in this version of the app");*
    - *"summarize this and send it to #design", Slack faked: the summary showed, the confirm showed the exact
      text, No stopped it ("I'd already done step 1 of 2, but step 2 didn't run."), and nothing was sent.*
    - *Its first run made no call: the file didn't load `.env` as the other evals do. Fixed.)*
- [x] **C5** Export-log redaction: plant fake keys and an email-like string, export, and confirm
      they are masked.
  - Built into `settings-window` phase 4 (B5, 2026-11-20). It plants a key, by shape and by
    value, an email, the real user folder and SENTINEL content, then presses the real Export
    button:
    - all masked;
    - content left out, then present with the box ticked.

    Re-run it here in Phase C against the release build.
  - *(2026-12-15, M42g: run with `SKIP_CHROME=1` on the M42g build. It had rotted: the Settings handlers
    gained the spend (M42d) and update (M42f) views, which the script never supplied, and it stopped at
    its first page. Both stand-ins added. Then every check passed: the log on disk masked the planted key;
    Export with the box off held no key by shape or value, no email, no user folder and no content; with it
    ticked, the content was there and the masks held. B3 (Chrome) and B7 (voice files) were skipped.)*
- [x] **C6** Settings storage: confirm no key appears in plaintext anywhere in the user-data
      folder. *(2026-12-15, M42g: Sejal's real data folder, read from her terminal: 1,139 files, 68.7 MB,
      checked as bytes and as UTF-16 for the 7 real values in `.env` and 6 key shapes. Found: 0. And
      `settings-window`'s S4 on a fresh folder with a key saved through the page: 0, its control found a
      planted copy.)*
- [x] **C7** Links and commands: every command in the README and quickstart is run or
      statically checked, and every doc link resolves. That includes the claims in PRIVACY.md
      and SECURITY.md (written in B1 for the release state), each checked against the build.
  - *(2026-12-15, M42g: 42 local links and anchors in README, PRIVACY, SECURITY, CONTRIBUTING,
    ARCHITECTURE, `docs/DEVELOPER.md`, `docs/SIGNING.md` and `docs/demo-script.md` resolve, 0 broken;
    12 external links listed. Commands: `Get-FileHash` and the clone steps checked by hand; Node 24 as
    the workflows use; the installer's name as `electron-builder.yml` gives it. Claims read against the
    code, and corrected: the screen picture and the Realtime voice were missing from SECURITY's table,
    which said pointing "never takes a screenshot"; "Report a vulnerability" is off on the repository
    (Sejal's setting); PRIVACY described a history thread in the notch that is now the History page, and
    "Settings → Privacy"; the README first said the Status page shows the dictation keys, and it doesn't:
    now a stated limit.)*
  - [x] **C7a** Every user-facing string mentioning `.env` is listed by a script and has a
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
        | `main/main.ts` (×2) | No free hotkey: "Set HOTKEY / DICTATE_HOTKEY in .env" | **M42c:** `HOTKEY` is done, the hotkey is chosen on Status (`main/HotkeyPicker.ts`). `DICTATE_HOTKEY` is a Limits line (**B9**). |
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

### B7b (look and feel): script-verified

Asked for 2026-12-04, after a comparison with HeyClicky: a playful restyle of the windows that
already exist. No new window and no change to any window's size, position, focus or show/hide.
Decisions are in spec.md §9 M35, "B7b".

- [x] **S23** `scripts/look-recon.cjs` (new), on the built pages, in light and dark: **21/21**
      (2026-12-04).
  - The bundled Nunito font is the one in use in the bar, the pill, Settings and the pointer
    label.
  - Light mode draws light surfaces and dark mode dark ones (luminance 1.00 / 0.13).
  - Listening shows the 24-bar waveform.
  - The result's bullets are drawn as a list of 3 with 1 bold run, and its GitHub link as a link.
  - No page reports a CSP violation.
  - Claude looked at all 20 screenshots. The first pass found four faults, all fixed and
    re-checked: the placeholder wrapping onto two lines (the keys moved to a hint line), the
    dark result box nearly invisible, the Settings save bar see-through, and the pill's
    needs-you dot keeping a blue ring.
- [x] **S24** Existing window recons re-run on the new build (2026-12-04):
  - `csp-recon` 19/19;
  - `pill-label-recon`: no label cut at any width (the font is wider; the pill re-measures once
    the font loads);
  - `bar-wrap-recon`: still wraps, grows to four lines, scrolls only vertically.
- [x] **S25** Tests: `npm test` 3992 passed, 96 skipped; `npm run typecheck` clean.
- [x] **S26** Mutations, each caught (tests that failed):
  - a result's text parsed as HTML (3);
  - links and bold dropped inside a list item (2);
  - an unclosed `**` made bold (2);
  - one bullet line on its own made a list (3);
  - the waveform level taken from the plain average (1);
  - the key hint left up while thinking (1);
  - the pill's pinned header made see-through (1);
  - dark `--surface-solid` made see-through (1).
- [x] **S27** The icon: `scripts/make-icon.cjs` writes `build/icon.ico` (7 sizes, 16–256). An
      unpacked electron-builder build (to a scratch folder) gave `Voice Agent.exe` the new icon,
      read back from the exe.
- [x] **S28** `pill-render-recon` and `pill-dismiss-all-recon` on the new build (2026-12-04,
      run once Sejal said to go ahead; both move the real mouse and click):
  - real clicks reached main as `action(job-review, review)`, `mute(true)` and `expand(true)`,
    and the pill never took focus;
  - "Dismiss all" was visible and clickable with the list at its top and scrolled to its
    bottom, and pressing it sent `dismiss-all`;
  - the pinned header stayed opaque over scrolled rows (screenshot).
  - The screenshot showed one more fault, now fixed and re-run: the list still had Windows'
    wide grey scrollbar. It now has the slim themed one Settings uses.
  - The collapsed label read "…· 2…" there because that recon fixes the window's size;
    `pill-label-recon` (S24) covers the real sizing.

### The clean-machine sitting: H1, H2, H-B7-1, H-B7-3 (Sejal, one sitting; report in chat)

**Setup: a second Windows user on this PC** (Sejal's decision, 2026-11-20). Windows Sandbox and
Hyper-V aren't available: this PC runs Windows Home (`CoreSingleLanguage`, build 26300), and both
need Pro, Enterprise or Education. A separate Windows user has its own app data folders and its
own saved key, so the test never touches your real app data. What it shares with your account:
- the programs installed for the whole PC, including the **Microsoft Visual C++ runtime**
  (v14.50). This is why the VC++ message (H-B7-2) can't appear here; see H-B7-2 below.
- Windows Defender and policy settings;
- the microphone.

**Before you start (about 5 minutes):**
1. In your own account, open Settings → Accounts → **Other users** → **Add account**.
2. Choose "I don't have this person's sign-in information", then "Add a user without a Microsoft
   account".
3. Name it `VA Test` and give it a password.
4. Still in your own account, copy `dist\Voice-Agent-Setup-1.0.0-beta.1.exe` from the project
   folder into `C:\Users\Public\Downloads`. Every user on this PC can read that folder.
5. Start → your picture → **VA Test** to switch to it. The first sign-in takes a minute while
   Windows sets the account up. Your own session stays open in the background; that's fine.

**The sitting.** Do these in order, signed in as `VA Test`. Note anything that surprised or
confused you.

1. **Get the installer.** Open File Explorer, go to `C:\Users\Public\Downloads`, and copy
   `Voice-Agent-Setup-1.0.0-beta.1.exe` into your own **Downloads** folder.
2. **Make it look downloaded.** A copied file has no "came from the internet" mark, so
   SmartScreen would not appear. Open PowerShell (Start → type `PowerShell` → Enter) and run:

   ```powershell
   cd $env:USERPROFILE\Downloads
   Set-Content -Path .\Voice-Agent-Setup-1.0.0-beta.1.exe -Stream Zone.Identifier -Value "[ZoneTransfer]","ZoneId=3"
   ```
3. **Check the hash.** In the same window, run:

   ```powershell
   (Get-FileHash .\Voice-Agent-Setup-1.0.0-beta.1.exe -Algorithm SHA256).Hash
   ```

   It must equal the **publishable SHA-256** recorded below this list (upper or lower case
   doesn't matter). If it doesn't, stop and tell me.
4. **Install (H1).** Double-click the installer in Downloads.
   - Expect "Windows protected your PC". Press **More info**, then **Run anyway**.
   - Expect no administrator prompt.
   - Finish the installer.
5. **Smoke test (H1).** Before opening the app, run in PowerShell:

   ```powershell
   & "$env:LOCALAPPDATA\Programs\Voice Agent\Voice Agent.exe" --smoke-test="$env:USERPROFILE\Desktop\smoke-1.txt"; $LASTEXITCODE
   ```

   - Expect `0`.
   - The file on the desktop should say PASSED with 2 warnings (voice not installed yet).
   - Keep the file.
6. **First run (H1).** Open **Voice Agent** from the Start menu. The guided setup opens by itself (M42c).
   **Without reading the README**:
   - is it clear what to do?
   - is it clear where to get a key, and what the blue box means?

   Then paste your OpenAI key and press **Check and continue**. The app restarts and carries on at the
   microphone. Go through to **Finish**.
7. **Typed instruction and hotkey (H2).**
   - Press the hotkey the setup named. The bar should open.
   - Type `what time is it?` and press Enter. Expect an answer.
   - If it doesn't, pick another on the Status page, and note which one worked.
8. **Voice download (H-B7-1).**
   - Open Settings with the gear in the bar → **Voice** → **Download voice files (about 240 MB)**.
   - Watch the bar move, and note roughly how long it took.
   - Optional: press **Cancel** once midway, then **Retry**.
9. **Voice ready.** Because this PC already has the VC++ runtime, it should go straight to
   "Voice is ready. Restart to turn it on." If it says the Visual C++ Redistributable is
   missing instead, tell me: that would be a surprise worth knowing about. Press **Restart now**.
10. **Microphone permission (H2).** Open Windows Settings → Privacy & security → **Microphone**.
    "Microphone access" and "Let desktop apps access your microphone" must be **on**. This is set
    per Windows user, so `VA Test` starts with its own setting. Windows asks no question for
    desktop apps; it just blocks them when this is off. If it was off, say what the app showed
    before you turned it on.
11. **First spoken instruction (H2, H-B7-3).**
    - Press **Ctrl+Shift+Space** and say "what time is it".
    - Expect your words in the bar, the answer, and the answer **spoken aloud**.
    - H-B7-3: is the voice clear, and does it say the words?
12. **Dictation hotkey (H2).**
    - Open Notepad and click into it.
    - Press **Ctrl+M** (or the next one that works: `Ctrl+Shift+Alt+D`, `Ctrl+Alt+D`, `Ctrl+Alt+J`).
    - Say a sentence, then press Enter. Expect it typed into Notepad.
13. **Smoke test again.** Same command as step 5, with `smoke-2.txt`. Expect whisper and Piper
    to PASS now.
14. **Optional, H5's uninstall half.**
    - Windows Settings → Apps → **Voice Agent** → Uninstall.
    - Expect `%LOCALAPPDATA%\Programs\Voice Agent` gone, and `%APPDATA%\voice-agent` still
      there (with `speech\`).
15. **Clean up.**
    1. Sign out of `VA Test`.
    2. Back in your own account: Settings → Accounts → **Other users** → `VA Test` → **Remove**
       → "Delete account and data". This also removes its saved key and app data.
    3. Delete `C:\Users\Public\Downloads\Voice-Agent-Setup-1.0.0-beta.1.exe`.

**The publishable SHA-256** (step 3 compares against this):

```
310D120AF23ABA604F9CE21CCF209B4430B86E46F58BAF3F2ED4D13C8C26EC22
```

- Built 2026-11-20 by a full `npm run release` with the app closed: typecheck, then `npm test`
  (3950 passed, 96 skipped), build, SQLite for Electron, licences (137 packages), electron-builder.
- The file is `dist\Voice-Agent-Setup-1.0.0-beta.1.exe`, 87,635,466 bytes. Its `.sha256` file
  says the same.
- The hash was re-checked with `Get-FileHash`, and this build's `win-unpacked --smoke-test` gave
  PASSED (2 warnings: voice not installed), exit 0.
- Any rebuild changes the hash. If the installer is rebuilt before the sitting, this line must
  be updated with it.

**Report in chat:**
- steps 3–13: pass or fail, each with anything odd;
- which hotkeys worked;
- the download time;
- whether the voice was clear;
- `smoke-1.txt` and `smoke-2.txt`, if anything in them was not PASS.

- [ ] **H1** Clean install: SmartScreen click-through (step 4), smoke test (5), first-run screen
      understandable without the README (6).
- [ ] **H2** Real hotkeys (7, 12), microphone permission (10), first voice instruction end to
      end (11).
- [ ] **H-B7-1** The real download on a real network, with the progress bar (8).
- [x] **H-B7-2** *Covered by tests, not run on a clean machine (Sejal's decision, 2026-11-20).*
  - *This PC has the VC++ runtime installed machine-wide, so a second Windows user can't show the
    message.*
  - *What covers it, all using the failure shape measured on this machine: a copy of whisper-cli
    without its DLLs exits `0xC0000135` (STATUS_DLL_NOT_FOUND):*
    - *`tests/VoiceDownloader.test.ts` → "the Visual C++ runtime (detect and guide) > the files
      install, nothing is turned on, and the window says what to install; Check again turns it
      on";*
    - *`src/renderer/settings/Settings.test.tsx` → "Voice (optional) > the VC++ runtime missing:
      the sentence, Microsoft's link by its fixed id, and Check again";*
    - *`tests/settingsHandlers.test.ts` → "the voice channels > the VC++ link is a fixed id that
      opens Microsoft's own download";*
    - *`tests/smoke.test.ts` → "judgeBinary — what running `--help` said > 0xC0000135, as measured
      (3221225781) or as a signed int, is the missing Visual C++ runtime, said plainly" and
      "runSmoke > the missing Visual C++ runtime (the measured exit code), on the binary that has
      it";*
    - *the B6 real run: `--smoke-test` with a DLL-less whisper-cli copy FAILED, exit 1, naming the
      Visual C++ Redistributable (S16).*
  - *Running it on a clean Windows in a VirtualBox VM is in `docs/post-release-ideas.md`.*
- [ ] **H-B7-3** The ljspeech voice heard once, clear (11).

### Results

**Pre-B1-commit personal-data grep (2026-11-19, requested by Sejal).** A case-insensitive grep
over the whole working folder (not `node_modules`, not `.git`) for: password, "secret key",
Resume, Interview, two other people's names, `linear.app/sejal`, `throwaway_repo`, `Sejall-089`,
`C:\Users\sejal`, Sejal's email, `xoxb-`, `sk-`, `ghp_` and `lin_api_`.

- **Tracked files, no personal data left.**
  - "Resume" is the pill's Resume button and resuming media.
  - "password" is the URL username/password check, warnings to treat a token like a password,
    and a fake job title.
  - "interview" is a figure of speech in `src/core/chain.ts`.
  - Every token-shaped string is a fake (`sk-test`, `sk-proj-SECRET123`, `xoxb-test-…`,
    `xoxb-1111-2222-abcdef`, `lin_api_THIS_MUST_NEVER_APPEAR`, `lin_api_test`), a regex, or a
    `…` placeholder in docs.
  - No hit for the two names, `linear.app/sejal`, `throwaway_repo`, `Sejall-089`, the machine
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

### B7b (look and feel): human-only

- [ ] **H-B7b** The new look, live. Run the dev app (`npm run dev`) and use it once in Windows
      **light** mode and once in **dark** mode (Settings → Personalisation → Colours). Check:
  - the bar pops in when the hotkey opens it, and reads well in both modes;
  - speak one instruction: the waveform **moves with your voice** and goes flat when you stop;
  - "thinking…" shows the bouncing dots;
  - ask for a summary of something with several points: the bullets read as a list;
  - one `dangerous` action (a Slack send, say) up to the confirm, then Cancel: **the confirm
    dialog's text is unchanged**;
  - the pill (put a job in the background) and Settings look right in both modes;
  - with Windows' "Animation effects" off, nothing bounces or pops.

### Release

- **H1, H2** are in the clean-machine sitting above (a second Windows user), with H-B7-1 and
  H-B7-3, all in one sitting. H-B7-2 is covered by tests.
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
