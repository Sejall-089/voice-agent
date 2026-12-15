# Code signing policy

**Voice Agent isn't signed yet.** Windows warns you when you install it, and each release lists its SHA-256 so
you can check the file. The plan is to apply to [SignPath Foundation](https://signpath.org), which signs
open-source projects for free, once there is a public release. This page will say so when it is in place.

## How a release is made

1. A version tag on `master` starts [`release.yml`](../.github/workflows/release.yml) on GitHub's own Windows PC.
2. It installs the packages from the lock file, runs the checks and every test, builds the installer from this
   source, installs it there and checks the install.
3. It leaves a **draft**. The approver reads it and publishes it by hand. Nothing is released automatically.

## Who does what

- **Author, reviewer and approver:** [Sejall-089](https://github.com/Sejall-089), the only maintainer. Their GitHub
  account uses two-step sign-in.
- Changes from anyone else come as pull requests, and are reviewed before they are merged. That includes the
  build scripts and the workflows.

## Privacy

What the app sends, and to whom, is in [PRIVACY.md](../PRIVACY.md). The installer shows that policy, and then
a **Send crash reports** box. Crash reports are the one thing the app sends to a service you didn't choose.
Untick the box and none is sent, or run a silent install with `/CRASHREPORTS=0`. They stay off until you
turn them on in Settings.

Everything else goes to services you set up with your own key or account, under their own privacy policies:

- [OpenAI](https://openai.com/policies/privacy-policy/): what you say, and the context you allow, when you
  give an instruction;
- [Sentry](https://sentry.io/privacy/): crash reports, if you leave them on;
- [GitHub](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement): update
  checks and downloads, which send nothing about you;
- Slack, Linear, Google and Notion, only if you connect them.

## Removing it

Windows Settings → Apps → Voice Agent → Uninstall. The [README](../README.md#if-something-goes-wrong) says how to
remove your data too.
