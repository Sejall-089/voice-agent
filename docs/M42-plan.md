# M42: a beta other people can install

> Plan approved by Sejal 2026-12-14. Progress is in `spec.md` §9 M42.

## Context

Today the app works on your PC. A stranger would meet an unexplained warning, a settings form, no
view of what they're spending, no updates, and no recovery if a window crashes. M42 fixes that for
10 to 100 testers on Windows, each with their own OpenAI key. It also finishes M35, the paused
beta release.

**Your answers (2026-12-14)**
- **Signing:** start unsigned, then apply to SignPath (free for open source).
- **Crashes:** nobody should have to report anything or switch anything on. The app should recover by
  itself.
- **Repository:** this one stays public.

**What I found**
- **Electron 33 stopped getting security fixes in April 2025.** Versions 43 to 45 are supported. That's
  not safe to give to strangers, so the upgrade comes first.
- **A crashed notch is only logged.** Nothing brings it back, so the app looks dead until it's restarted.
- **There's no way to quit the installed app** except Task Manager.
- **The history holds no live keys.** The key-shaped strings are test values in test files.

## What gets built, in order

Each step is committed and working before the next starts.

### M42a. Upgrade Electron (33 to 45)
- Update `electron`, `better-sqlite3`, `electron-vite`, `vite` and `electron-builder` (26; version 27
  refuses unsigned updates). If 45 doesn't work with the SQLite module, use 44.
- Newer Chromium can change focus, window order and transparent windows, which the notch depends on.
  I'll run the window scripts **before and after** and compare: `notch-show`, `jobs-notch-show`,
  `blur`, `confirm-zorder`, `overlay-flash`, `overlay-tray`, `scale`, `key-hold`, `csp`, and
  `scripts/ask-recon`. They flash windows and press keys, so I'll tell you first.
- If something can't be made to work, I stop and tell you rather than ship around it.

### M42b. Recover by itself, and crash reports
**Recovery**
- A crashed or frozen notch, jobs notch or Settings window is rebuilt. The confirm window already
  treats a crash as "No", and that stays.
- If the main app hits an error it can't handle, it restarts quietly. After 3 restarts in 10 minutes
  it stops and says so, so it can't loop.
- **A job is never run again after a crash.** It becomes "interrupted", as today, so nothing is sent
  twice.
- The helper processes (keys, pointer, pointing, Piper) are each killed on purpose to check that they
  come back.

**Crash reports: on by default** (this replaces the roadmap's "opt-in", on your answer)
- Sent automatically to Sentry. Setup shows one plain line about it with a switch, which is also in
  Settings → Voice and privacy. Nobody has to do anything.
- **A report holds only these fields:** app, Windows and Electron versions, the kind of error and its
  code, where in our code it happened, and whether the app recovered.
- **Never:** what you said, answers, clipboard, screen, window titles, file paths with your name, keys,
  or the error's own message, because messages can quote a key. No memory dumps, for the same reason.
- It's our own small sender (`src/core/crashReport.ts`) with a fixed list of fields, reusing
  `describeFailure` (`src/main/runInstruction.ts`), instead of Sentry's kit, which collects more.
- At most 10 a day per PC, and none when running from source. No ID for the person. Sentry is set not
  to store IP addresses.

### M42c. First-run setup
A guided setup in the existing Voice Agent window, replacing the bare form. It isn't a new window.
1. **Your OpenAI key:** where to get one, that it needs credit, then paste and check it
   (`src/core/keyCheck.ts`). The app restarts and carries on at step 2.
2. **Microphone:** a live level, so you can see it hears you.
3. **Try it:** press the hotkey, say "what time is it". It shows the hotkey this PC really granted.
4. **Privacy:** screen on or off, and the crash report line.

It can be skipped and opened again from Status. I'm also adding two things a tester can't do without:
- **Quit**, in Settings → Status.
- **A hotkey choice** from a short list. Other apps, such as PowerToys, also use Alt+Space.

### M42d. Spending
- Settings shows this month's estimated spend, built on the existing usage records
  (`src/core/llm/usage.ts`) and kept across restarts. Only totals are stored, never content.
- **An optional monthly cap, off by default.** At the cap, new instructions are refused with one sentence
  and a button to change it. A job already running finishes. Dictation uses the offline voice if it's
  installed.
- Pictures are priced too low today, so I fix that first: a cap built on a low estimate would let
  people overspend. It's always labelled an estimate.

### M42e. One place for keys
A small `CredentialSource` gives the OpenAI chat and Realtime clients their key and address. Nothing
changes today, and it's what hosted accounts (M50) will plug into. Slack, Linear and the others stay as
they are until something needs it.

### M42f. Automatic checks, releases and updates
- **GitHub Actions on Windows:** typecheck and the full suite on every push. No paid model calls, and no
  OpenAI key stored there.
- **Releases:** a version tag builds the installer and creates a **draft**. Only you press Publish.
- **Updates** (`electron-updater`, from this repository): checked at start and once a day, and downloaded
  quietly. The notch shows "Restart to update" when it's idle, otherwise the update installs at the next
  quit. It never interrupts a job, a recording or a confirm.
- **The unsigned risk:** updates are checked for damage, but not for who made them. Anyone who got
  into your GitHub account could send code to every tester. So two-step sign-in on GitHub is required
  before the first release.

### M42g. Docs and the M35 leftovers
- README for a newcomer: install, the Windows warning, getting a key, costs, limits. Some PCs with
  **Smart App Control** on will block an unsigned app completely, and it says so.
- PRIVACY.md and SECURITY.md updated. "No telemetry" and "does not phone home" come out, because they'd
  no longer be true.
- Personal terms removed from the current files. Future commits use GitHub's private email address.
- The signing policy page SignPath asks for, and the demo script.
- M35's scripted checks (C1 to C7), each recorded. C4 makes up to 20 real model calls, about 3 cents,
  and I'll ask before running it.

### The first release
`1.0.0-beta.1` goes to you and 2 or 3 people first. `beta.2` then proves that updating works before more
people join. After that, the SignPath application, since they only take projects already released.

## Rules that change (spec.md §2, each with its step)
- Auto-update and automatic crash reports become allowed. Signing follows when SignPath accepts.
- PRIVACY.md's "no telemetry" promise ends with M42b.
- Everything else stands: no accounts, no tray icon, no new windows, every confirm gate unchanged.

## What I need from you
| When | What |
|---|---|
| Before M42b | A free Sentry account. I'll give you the steps; its address goes in the build, and it isn't a secret key. |
| Before the first release | Two-step sign-in on GitHub; press Publish |
| Before testers | A clean-install check as a second Windows user (M35's H1, H2, H5, H-B7-1, H-B7-3), and the look check (H-B7b) |
| Whenever | The demo video, 2 or 3 first testers, and the open M40 and M41 checks. I'd do those before strangers get the app. |

## Not in M42
Launch at login (M47), a Calendar button, Mac, accounts, any new tool, and the M34 findings.

## Testing
- **Full process** for M42a, b, d and f: recon first, tests, and rules broken on purpose. **Light process**
  for M42c, e and g.
- **The tests that matter most:**
  - a planted key, name, path and sentence never appear in a crash report;
  - the restart loop stops;
  - nothing is re-run after a crash;
  - the cap refuses at the limit, survives a restart, and resets with the month;
  - an update never installs during a job, a recording or a confirm;
  - a failed update check is silent.
- **Against the real thing:** kill each window and helper process in the built app and watch it recover.
  Send one test report and read it in Sentry. Update a real install from beta.1 to beta.2.
- `npm run typecheck`, the full suite and the installer's `--smoke-test` at every step.
- `docs/M42-live-checklist.md` is written before your live pass, including one comparison of the spend
  figure with OpenAI's own usage page.

## Main files
- **New:** `src/core/crashReport.ts`, `src/core/recovery.ts`, `src/core/spend.ts`,
  `src/core/credentials.ts`, `src/main/updates.ts`, `src/renderer/settings/pages/Setup.tsx`,
  `.github/workflows/`.
- **Changed:** `package.json`, `electron-builder.yml`, `scripts/release.mjs`, `src/main/main.ts` (wiring
  only), `src/main/shell/WindowsShell.ts`, `src/main/pill/PillWindow.ts`,
  `src/main/settings/*`, `src/core/llm/{openai,usage,factory}.ts`,
  `src/main/realtime/RealtimeConnection.ts`, `llm-prices.json`, the docs.
- The plan is copied to `docs/M42-plan.md` as the first commit, with M42's entry in `spec.md` §9.
