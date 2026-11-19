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
| B2b settings window | not started | plan approved |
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
- [x] **Pre-B1: Electron 33 condition** (decision 3). Remote content: none; all three windows
      load local files, the dev URL only when not packaged. No `<webview>` or `<iframe>`.
      contextIsolation on and nodeIntegration off everywhere. **CSP: missing, so the check
      failed.** Sejal chose to add a CSP and stay on 33. After B1: `node scripts/csp-recon.cjs`
      on the built pages passed 15/15 (2026-11-19).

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
