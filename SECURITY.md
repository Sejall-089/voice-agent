# Security

## Reporting a problem

Please report a security problem privately, not in a public issue: use **Report a vulnerability** on
this repository's [Security tab](https://github.com/Sejall-089/voice-agent/security). Include what you did,
what happened, and the app version. Expect a reply within a week. This is a one-person open-source project,
so there is no bounty.

## What this app can do on your computer

Read this before you install it. The app is an assistant that acts for you, so its abilities are
the security surface.

| It can | How | What limits it |
|---|---|---|
| Hear you | The microphone | Only while you hold or have pressed its hotkey. With OpenAI Realtime (the default), what you say goes to OpenAI as you speak. |
| See your screen | One picture of the screen under the pointer, at each press | Only while **Let it see my screen when I ask** is on (it is, by default). It is sent with that request and never saved. |
| Type into any window | Dictation sends keystrokes through Windows `SendInput` | Only on its own hotkey, and only the words you just spoke. |
| Read the controls of one window, and the taskbar | Windows UI Automation, for "where's the X button?" (pointing) | Off unless you turn it on. It reads the names of the controls, and **never clicks**: it draws a marker and you click. Where the marker goes comes from Windows, never from the picture. |
| Read and act in Gmail and Notion | Chrome DevTools Protocol, in a separate Chrome it launches for you | Only that Chrome profile. See the next section. |
| Do a task in a web page | The same, in the same Chrome, and in your own browser if you add the Voice Agent extension to it. In Chrome, Brave or Edge without it, Windows UI Automation | Off unless pointing is on. Sending a form, and anything named like Delete, Buy or Send, asks you first. Two things don't: a search, and a box ticked in a form (see "Which acts in a page don't ask" below). It never fills in a field the page marks as a password, card or one-time code, never answers a page's own dialog, and stops downloads while it works. A button that a page gives a harmless name is not caught. It may scroll a control into view anywhere it may point, a browser's own menus and a private window included, since a scroll presses nothing. A task that keeps going back to one control, or between two, with nothing changing, is stopped. Without the extension: see below. |
| Post to Slack, create Linear and GitHub issues, reply to email | Your own tokens | Every such action is `dangerous`-tier: it always shows a confirm dialog with the exact text first, and nothing is sent until you press the button. |
| Do something by itself, at a time you chose (a routine) | The same tools, from a shorter closed list | Only you can make one: the app shows your words and the times, and asks before saving. Nothing it reads can make or change one. It looks things up by itself; a Slack message or a new issue waits for your yes at every run. By itself it can also change the volume and play or pause, and nothing else on your PC. One that opens an app or does a task waits for you to press Start at every run, and then has the same limits as when you ask. It can read your inbox if you signed in with Google for email, and can't write email, or to your calendar or Notion. |
| Read your Gmail inbox | A Google sign-in that allows reading and nothing else (`gmail.readonly`) | Off until you sign in for it. Google itself refuses it anything but reading, marking as read included. It reads only when you ask, or in a routine you made. |
| Start with Windows | One entry in your own part of the registry | On in the installed app once there is an OpenAI key, with no window. Turn it off on the Routines page or in Task Manager and it stays off. |
| Open apps and websites | A closed list of apps, plus links | It never runs a command or a path a model wrote. |
| Copy text to the clipboard | `rewrite`, `summarize` | `reversible`-tier: it may run without asking. |
| Update itself | A new version from this repository's releases | Downloaded quietly, installed only when you press **Restart to update** or quit. See *Updates*, below. |

The model **proposes**; deterministic code **disposes**. Every tool call is checked against a
fixed registry and validated before it runs. Unknown tools are refused, never invented. Risk
tiers (`safe`, `reversible`, `caution`, `dangerous`) decide whether the app runs, narrates or
asks first, and the confirm gate cannot be skipped by anything the model, an email or a web
page says. A confirm button's label is fixed text in the app's code.

## The agent's Chrome: residual risk

Gmail, Notion and tasks in web pages work by the app controlling a Chrome window over Chrome's debugging port. A task
there acts signed in as whatever accounts you signed in with in that Chrome. While that Chrome is running:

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

## The browser extension: residual risk

You can add the Voice Agent extension to your own browser (Settings → Accounts → **Your browsers**). It is not there
unless you add it. It lets a task work in the pages you have open, **signed in as you**.

- **What limits the extension itself:** it works only while a task of yours runs, and the browser shows a bar saying so
  for all of that time. **Cancel** on the bar stops the task. It works on http and https pages only, with a short fixed
  list of commands: none reads cookies, saved passwords or network traffic. It gets no private window, makes no network
  connection, and no web page can talk to it.
- **What limits who can use it:** it talks to one small program on your PC, which passes messages to the app. The two
  ends of that program accept only each other, for your Windows user only, and never over the network.
- **What that does not stop:** another program already running as you on this PC could start that same program itself and
  use the extension while the app is closed, or take its place. The bar would show. Such a program could also read your files and
  watch your keys, so the extension adds to what it could do, and is not the only way in.
- **What you should do:** add it only to a browser where you are comfortable with an assistant acting in your accounts.
  If the bar shows when you asked for nothing, press Cancel and remove the extension. **Remove** in Settings takes the app's
  side away, and you remove the extension on the browser's own extensions page.

## Which acts in a page don't ask

In the agent's Chrome, and in a browser with the extension, sending a form asks first. Two acts don't (chosen 2026-12-24):

- **A search.** The button that sends it, and Enter in its box, are pressed without asking when the form can only fetch a
  page, has one text box, and that is a search box. Enter also doesn't ask in a box outside any form that calls itself a search.
  **What this can't see:** a page that calls something a search and does more when it is sent.
- **A box or radio button in a form,** whatever it's called ("I agree"), when the form has its own send button: it counts
  only when the form is sent, and that asks. A switch, a box outside a form, or one the page marks as acting on a change
  is judged by its name, as any other control is. **What this can't see:** a page whose script acts on the tick by itself,
  with nothing in its markup saying so.

## Which buttons ask in a desktop app

Since 2026-12-25 a task asks before pressing a button whose name or id holds a risky word (Delete, Send, Pay, Place order, Confirm,
Share…), and before one that only answers (OK, Yes, No, Continue, Apply), because its name doesn't say what you'd agree to. It can also press
the buttons of older Windows dialogs, such as a Save window, by the same rule. **Save** doesn't ask; if the file already exists, Windows asks
whether to replace it, and the app asks you before pressing Yes.

**What this can't see:** a button with a harmless name that pays or deletes, and names that aren't in English.

## Which keys ask

A task can press only the keys on a fixed list. Since 2026-12-24 it asks by what the key would do where the keyboard is, not by
the key's name. The rules are code: the model, a page or an email can't lower them, and anything the app can't tell asks.

- **Enter** doesn't ask in a search box, or on a button, link or menu item with a harmless name. **Space** doesn't
  in those places or while text is being edited, and **Delete** only while text is being edited. Anywhere else they ask: a chat box, a form's field, a file, an email in a list.
- **Save, close and paste keys** don't ask when your own words asked for that, once for each. Otherwise they do.
- **Ctrl+Enter** (often "send") and **Shift+Delete** (delete for good) always ask. Copying (Ctrl+C) never does, though it
  replaces what was on your clipboard.
- It looks again just before pressing, and doesn't press if the key would now need a question.

**What this can't see:** an app or a page that gives a control a harmless name, or calls a box a search, and does something else when the
key is pressed. **Pasted text** can be read by OpenAI in the task's next step, like anything else on the screen.

## A task in a browser without the extension: residual risk

In Chrome, Brave or Edge without the Voice Agent extension, a task acts through Windows UI Automation, as it does in
any app. It sees less of the page there, so:

- **It asks first only by name.** As on the other tiers, anything whose name or id holds a risky word (Send, Pay,
  Delete, Place order…) is asked about. It can't tell which button sends a form or pays, so a button with a harmless
  name that does is pressed without asking (chosen 2026-12-23; it was first built asking before every button).
- **A field is refused by what it is called.** It can tell a password field only by its type; a card or code field it
  knows by its name or id ("Card number", "otp"). A field with a harmless name that asks for a card is not caught.
- **It can't stop downloads.** A link that downloads a file can be followed without asking, like any link.
- **Text goes in as typing,** to the field that has the keyboard, checked just before. Something that moves the
  keyboard in the moment between the check and the typing could catch the text.
- **It never acts** in a private window, a browser's own pages or menus, Google's account pages, another
  site's frame, or a password, card, code or file field it can see.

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
- **Signing in with Google** happens in your own browser, comes back to an address on this PC that is open only while a sign-in waits,
  and is accepted once, with a value only this sign-in knows (`state`) and Google's PKCE check.
  - **The app's own Google ID and secret can be dug out of the installer,** as with any desktop app; Google doesn't treat them as hidden.
    They give no access to anyone's calendar. The worst someone can do is sign in as "Voice Agent" with their own program, and use up
    the 100 people Google allows it.
  - Another program running as you could read the token, as it could your keys.
- **Prompt injection.** An email, a web page or a clipboard can contain text written to steer the
  model. That is why sending, filing and creating always stop at a confirm dialog that shows the
  exact action. Read the dialog before you press it.
  - **Your inbox** is read after the plan is made, so an email can't choose what is done. By code, its words, and any answer made from
    them, go only into the answer or into something you say yes to: never into a web search, a link, a page, your calendar or what the app
    remembers. No link in an email can be pressed in the app. The answer isn't shown to the model again when you ask the next thing.
  - An email can still make its own summary wrong or misleading. Read an answer about email as what the email says, not as fact.
- **Unsigned installer.** Beta builds are not code-signed, so Windows SmartScreen will warn
  you. Check the SHA-256 in the release notes before running it.
- **Updates.** An update is checked against the SHA-512 in its release, so a damaged or swapped download is
  refused. Because the app isn't signed, nothing checks **who** made a release: anyone able to publish on this
  repository could ship code to every installed copy. So releases are built from a tag by GitHub itself, wait as
  drafts until the maintainer publishes them by hand, and the maintainer's GitHub account uses two-step sign-in.
  How releases are made, and who may make one: [docs/SIGNING.md](docs/SIGNING.md).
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
