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
| B2b settings window | built, awaiting diff approval | S1–S7 ticked; H-B2b-1 and H-B2b-2 are Sejal's |
| B3 Chrome helper | not started | |
| B4 Calendar | **skipped for beta.1** | run-from-source only; button in post-release-ideas |
| B5 data and logs | not started | |
| B6 smoke test | not started | |
| B7 installer and first-run download | not started | |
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
        | `core/gmail/UnavailableGmail.ts`, `core/notion/UnavailableNotion.ts` | "Set CHROME_DEBUG_URL in .env" | **B3** (the Chrome helper replaces it) |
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

- [ ] **H-B2b-1** The settings window's look and wording: every section, label, help line, the
      status list, the Test results, and both "key not saved" sentences read clearly to someone
      who has never seen the app.
- [ ] **H-B2b-2** The first-run flow. With no OpenAI key, the window opens by itself; the
      disclosure line is readable and understood; you paste a key, Save, and Restart; and the bar
      then works. Also, opening Settings again from the gear in the bar, and by starting the app a
      second time.

- [ ] **H-B2b-3** "Save and restart" really restarts. Run the app with the throwaway command above
      (not `npm run dev`), change a setting, press **Save and restart**, and see the app come back
      with the new setting in effect. No leftover window or second copy should remain.

### Release

- [ ] **H1** Install on a clean Windows machine or a fresh Windows Sandbox/VM: click through
      SmartScreen; the first-run screen is understandable without the README; **check for a
      missing VC++ runtime** (whisper-cli, Piper).
- [ ] **H2** Microphone permission prompt, the real hotkeys, and a first voice instruction end
      to end.
- [ ] **H3** Chrome helper with real Gmail and Notion: launch, connectivity check, one reply
      draft.
- [ ] **H4** ~~Calendar setup path as a stranger would do it.~~ **Not applicable for beta.1**:
      Calendar is run-from-source only (B4 skipped). Instead: confirm the README says so plainly.
- [ ] **H5** Uninstall leaves nothing surprising, and "delete all my data" really clears it.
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
