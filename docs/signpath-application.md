# SignPath Foundation application: draft

The form is at https://signpath.org/apply. Its fields were read on 2026-12-16, and nothing was typed into it.
You submit it yourself, because it creates a SignPath account in your name. Fields marked * are required.

## Before you submit

- **Reputation is the weak answer.** SignPath's terms ask for "a certain verifiable reputation" and give no
  number. Today there are 0 stars, 0 forks, and 16 installer downloads across the five betas, most of them
  ours. An application sent before the demo video (5.3) and the first testers (5.5) has little to point at. The
  stronger order is: video and testers first, then apply, quoting what they produced.
- **The download page must "mention that the project uses the SignPath Foundation for code signing"** (the
  form's own words). Today only `docs/SIGNING.md` says we plan to apply. Before you submit, add a line under
  README's Install section, for example "Windows builds are to be signed through SignPath Foundation; see the
  [Code signing policy](docs/SIGNING.md)." Its full credit line goes in once SignPath signs.
- **Read the SignPath Foundation Code of Conduct** (linked from the form's first checkbox) before you tick it.
  Ticking it also says you understand certificates "may be revoked if terms are violated".
- The form has a reCAPTCHA, which is yours to complete.

## The answers

**Project Name\***
Voice Agent

**Repository URL\***
https://github.com/Sejall-089/voice-agent

**Homepage URL\***
https://github.com/Sejall-089/voice-agent
(The form allows the repository page. There is no separate site.)

**Download URL**
https://github.com/Sejall-089/voice-agent#install
(Use README's Install section rather than the Releases page, once it carries the SignPath line above. Releases
pages can't hold that line until a release's notes are written with it.)

**Privacy Policy URL**
https://github.com/Sejall-089/voice-agent/blob/master/PRIVACY.md

**Wikipedia URL (optional)**
Leave blank.

**Tagline\***
A voice assistant for Windows: hold a key, say what you want, and it answers, works on your text, or acts in
your apps, showing you anything it sends before it sends it.

**Category\***
Productivity. (The list also has AI Tools and Accessibility. Productivity describes what a person uses it for.)

**Description\***
Voice Agent is a free, open-source voice assistant for Windows. You hold a hotkey, speak, and let go. It can
answer questions about your screen, rewrite or summarize text you copied, open apps and sites, point at the
control you're looking for, and write to Slack, Gmail, Notion, Linear and GitHub. Anything that sends or
creates something outside the PC shows the exact text first and waits for the person's yes. It runs on the
user's own OpenAI key, with no server of ours in between. Crash reports, the one thing it sends anywhere the
user didn't choose, are described in its privacy policy and can be turned off in the installer.

**Reputation\***
(Draft for today. Replace or extend it with the video's and testers' links once they exist.)
Voice Agent is a public beta built in the open since August 2026, by one maintainer, with over 400 commits.
Five pre-releases have been published through GitHub Actions
(https://github.com/Sejall-089/voice-agent/releases). Every push runs a public test suite of over 5,600 tests
(https://github.com/Sejall-089/voice-agent/actions). The repository documents its design (spec.md), its
code signing policy (docs/SIGNING.md) and its privacy policy (PRIVACY.md). It is early: it has a small
audience so far, and code signing is what will let testers install it without Windows' unknown-publisher
warning.

**Maintainer Type**
Independent community project (no formal organization)

**Build System\***
GitHub Actions
(`.github/workflows/release.yml` builds the installer from a tagged commit and leaves a draft release. That is
where SignPath's GitHub Action would be added, with your manual approval of each signing request.)

**First Name\*, Last Name\*, Email\***
Yours. The form says a business email is needed only if the project is sponsored or backed by a company,
which this one isn't.

**Company Name**
Leave blank.

**Primary Discovery Channel\*, and the exact source (optional)**
Yours to choose: how you first heard of SignPath Foundation.

**Checkboxes**
- The Code of Conduct box is required (see above).
- "Receive other communications" is optional. Leave it unticked unless you want SignPath's mail.
- "Allow SignPath to store and process my personal data" is required.

## How it meets the terms (for your own check)

| SignPath term | Where it's met |
|---|---|
| OSI-approved license, no proprietary code | MIT (LICENSE). Shipped dependencies: MIT, Apache-2.0, BSD-2-Clause, and the Nunito font under OFL-1.1. THIRD_PARTY_LICENSES.txt ships with the app. |
| Released, maintained, documented | Five pre-releases. README describes what it does on the page people download from. |
| Sign your own project and binaries | One maintainer owns the repository. Release builds come only from `release.yml`, from source. |
| Privacy: policy, shown at install, can be turned off | PRIVACY.md. The installer's Privacy and Crash reports pages, re-watched as R7 on beta.5. |
| Provide uninstallation | NSIS uninstaller, checked by C3 and update-recon. |
| MFA on the repository | Two-step sign-in on the GitHub account (SIGNING.md). It will be needed on the SignPath account too. |
| Roles, each release approved by hand | SIGNING.md: author, reviewer and approver, and every release is a draft until it is published by hand. |
| "Code signing policy" on the home page and release pages | README's Install section and every release's notes link docs/SIGNING.md. |
| Same product name and version in each build | electron-builder sets both from package.json. SignPath will check these through its artifact configuration once onboarded. |
