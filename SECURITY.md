# Security

## Reporting a problem

Please report a security problem privately, not in a public issue: use GitHub's **"Report a
vulnerability"** button on this repository's Security tab. Include what you did, what happened,
and the app version. Expect a reply within a week. This is a one-person open-source project, so
there is no bounty.

## What this app can do on your computer

Read this before you install it. The app is an assistant that acts for you, so its abilities are
the security surface.

| It can | How | What limits it |
|---|---|---|
| Type into any window | Dictation sends keystrokes through Windows `SendInput` | Only on its own hotkey, and only the words you just spoke. It never goes through the model. |
| Read the controls of one window | Windows UI Automation, for "where's the X button?" (pointing) | Off unless you turn it on. It reads the names of controls in the window you were looking at, never takes a screenshot, and **never clicks**: it draws a marker and you click. |
| Read and act in Gmail and Notion | Chrome DevTools Protocol, in a separate Chrome it launches for you | Only that Chrome profile. See the next section. |
| Post to Slack, create Linear and GitHub issues, reply to email | Your own tokens | Every such action is `dangerous`-tier: it always shows a confirm dialog with the exact text first, and nothing is sent until you press the button. |
| Open apps and websites | A closed list of apps, plus links | It never runs a command or a path a model wrote. |
| Copy text to the clipboard | `rewrite`, `summarize` | `reversible`-tier: it may run without asking. |

The model **proposes**; deterministic code **disposes**. Every tool call is checked against a
fixed registry and validated before it runs. Unknown tools are refused, never invented. Risk
tiers (`safe`, `reversible`, `caution`, `dangerous`) decide whether the app runs, narrates or
asks first, and the confirm gate cannot be skipped by anything the model, an email or a web
page says. A confirm button's label is fixed text in the app's code.

## The agent's Chrome: residual risk

Gmail and Notion work by the app controlling a Chrome window over Chrome's debugging port. While
that Chrome is running:

- **Any program running on your PC can control it too**: read and send your mail, read your
  Notion pages, and read that profile's cookies. Chrome does not allow the port on your normal
  profile for exactly this reason. The port is reachable from your own machine only (loopback),
  not from the network, and web pages cannot use it.
- The app limits this as far as it can. Chrome gets its own profile folder inside the app's data
  folder, not your everyday one. The app picks the port at random each launch, not the
  well-known 9222. The app never passes `--remote-allow-origins`, so no web page can connect.
  Before using the port, the app confirms that it listens on loopback only and that the program
  holding it is the Chrome started with the agent's profile. If the port is reachable from
  beyond this PC, or another program is on it, the app refuses to use it.
- **Measured, not just configured.** `scripts/chrome-helper-recon.ts` starts a real Chrome this
  way and confirms:
  - a page inside it (`mail.google.com`, and a page served from `127.0.0.1`) is refused when it
    tries to open the debugging socket;
  - the same script run with `--remote-allow-origins=*` added shows the page getting in, which is
    exactly what the launch shape prevents.
- **What you should do:** sign in to that Chrome only with accounts you are comfortable an
  assistant using. Use a test account first, because replies really are sent. Close that Chrome
  when you are not using it. Don't use it for everyday browsing.

## Other things to know

- **Crash reports.** The installed app sends one when it breaks, on by default, with a switch in Settings →
  Voice and privacy. It holds a fixed list of fields and never an error's message, a path or a key: see
  [PRIVACY.md](PRIVACY.md#crash-reports). The Sentry address in the code is public by design: it can only
  send reports, not read them.
- **After a crash nothing is run again.** A job that was running is marked "interrupted". If one of its
  steps had started, it says that step may or may not have gone through.

- **Keys** are stored on your machine only, encrypted with Windows' per-user protection
  (Electron `safeStorage`). They are never logged and never put in an error message. As a second
  line of defence, the app's log file masks anything shaped like a key or token, and this run's
  own key values, before it writes a line. An exported log masks them again, along with email
  addresses and your Windows user folder (see PRIVACY.md).
- **Prompt injection.** An email, a web page or a clipboard can contain text written to steer the
  model. That is why sending, filing and creating always stop at a confirm dialog that shows the
  exact action. Read the dialog before you press it.
- **Unsigned installer.** Beta builds are not code-signed, so Windows SmartScreen will warn
  you. Check the SHA-256 in the release notes before running it.
- **The voice download.** Each file is pinned in the app's code by URL (a fixed release tag or
  commit) and SHA-256. The hash is checked BEFORE anything is unpacked or run; a mismatch deletes
  the file. Every zip entry is checked before extraction, and an entry that would land outside its
  folder (`..`, an absolute path, a drive letter) or is a link is refused. The pack is built in a
  separate folder and moved into place only once complete, so a half-installed pack is never
  used. The downloaded programs (whisper-cli, Piper) are not code-signed either.
- **Electron version.** The app runs on Electron 45, which gets upstream security fixes.
  Every window loads only local files, with context isolation and a strict
  Content-Security-Policy (no remote scripts, no inline scripts, no eval).
- **Locked-down PCs.** The app runs small PowerShell helpers for typing and for reading windows.
  On managed machines, execution policy, AppLocker or antivirus may block them. The app reports
  that rather than failing silently.
