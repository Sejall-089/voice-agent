# Voice Agent

A voice assistant for Windows. Hold **Alt+Space**, say what you want, and let go.

> "What's this error on my screen?"
> "Summarize this."
> "Send these notes to the design channel."

It answers questions, works on text you copied, opens apps and sites, remembers what you tell it, and can
write to Slack, Gmail, Notion, Linear and GitHub. **Anything that sends or creates something outside your PC
shows you the exact text first and waits for your yes.**

It's a free, open-source beta by one person. You bring your own OpenAI key, and nothing goes through a server
of ours, because there isn't one.

**Contents:** [What you need](#what-you-need) · [Install](#install) · [Get an OpenAI key](#get-an-openai-key) ·
[What it costs](#what-it-costs) · [Things to say](#things-to-say) · [What leaves your PC](#what-leaves-your-pc) ·
[Updates](#updates) · [Limits](#limits) · [If something goes wrong](#if-something-goes-wrong) ·
[For developers](#for-developers)

## What you need

- Windows 10 or 11, 64-bit.
- An OpenAI account with an API key and a few dollars of credit. This is separate from ChatGPT: a ChatGPT
  subscription doesn't cover it.
- A microphone, if you want to speak. You can type everything instead.

## Install

1. Open [Releases](https://github.com/Sejall-089/voice-agent/releases) and download
   `Voice-Agent-Setup-<version>.exe` from the newest one.
2. Run it. **Windows will warn you**, because the app isn't signed yet (see the
   [Code signing policy](docs/SIGNING.md)): "Windows protected your PC". Choose **More info**, then **Run anyway**.
   The installer shows the privacy policy, then a **Send crash reports** box you can untick.
3. It installs for you only, with no administrator password, and a short setup opens: your key, your
   microphone, one thing to try, and what the app can see.

**Want to check the file first?** Each release lists its SHA-256. In PowerShell, in your downloads folder:

```powershell
(Get-FileHash .\Voice-Agent-Setup-*.exe -Algorithm SHA256).Hash
```

It should match the one in the release notes. Capitals don't matter.

**Code signing:** Windows builds are to be signed through [SignPath Foundation](https://signpath.org), which
signs open-source projects for free. Until it does, the warning above stays. The
[Code signing policy](docs/SIGNING.md) says who can release and how each build is made.

**If Windows blocks it with no "Run anyway",** Smart App Control is probably on (Windows Security → App &
browser control). It stops every unsigned app, and Windows may not let you turn it back on once it's off. I'd
leave it on and wait for a signed version. Work PCs may block the app too.

## Get an OpenAI key

1. Sign in at [platform.openai.com](https://platform.openai.com/api-keys) and create a key. It starts with `sk-`.
2. [Add some credit](https://platform.openai.com/settings/organization/billing/overview). Without any, the key
   works but every request is refused.
3. Paste the key into the app's setup. It's checked, then kept on your PC, encrypted by Windows.

Treat the key like a password. If it ever leaks, delete it on that first page and make a new one.

## What it costs

The app is free. OpenAI charges you for what you use: **about half a cent for a spoken question**, so about
200 questions for a dollar. That's measured on the developer's own PC in December 2026. Requests with more
steps, or with a lot of text, cost more. **An answer that searches the web costs more: about 1 to 3 cents**
(a quick question like the weather is searched on a smaller, faster model), and only questions that need
fresh facts search.

**Status → Spending** shows this month's estimate, and you can set a **monthly limit** there. At the limit the
app refuses new requests. It's the app's own estimate, and a request that's already running still finishes, so
set a limit on OpenAI's site too if you need a hard one.

## Things to say

Hold **Alt+Space**, speak, and let go. Or press it once, then speak or type, and press **Enter**. **Esc**
cancels.

| Say | What happens |
|---|---|
| "What's the capital of Australia?" | It answers, on screen. It can say it aloud too, with the voice files installed |
| "What does this chart show?" | It looks at your screen and answers |
| "What's the weather today?" / "Latest news on the iPhone" / "Who won the race?" | It searches the web, answers, and names where it found it. Click a site name to open the page |
| "Summarize this" / "Make this friendlier" | It works on the text you copied, and a rewrite goes back on your clipboard |
| "Open Spotify" / "Turn the volume up" / "Next track" | It does it. So far it opens Spotify, Notepad, Calculator, File Explorer and Settings, and any website |
| "Remember my dashboard is …" then "Open my dashboard" | It remembers, and you can correct it later |
| "Where do I change the font?" | It points at the button. It never clicks |
| "Show me how to turn on word wrap" / "Walk me through changing the font" | It shows you each step in the app in front, one box at a time: click inside the box and it shows the next. Up to 15 steps, with Pointing on |
| "Turn on word wrap in Notepad" / "Turn on dark mode in Settings" / "Select all the text" | It does the steps itself, one or several, through Windows' own controls, never a mouse click. It asks first before anything like Delete, Send, Pay or Place order, before an OK or Yes, and before a key when it can't tell what the key would do there. Press the hotkey to pause it. In your own browser it works best with the Voice Agent extension (below). Without it, in Chrome, Brave and Edge it still asks before anything like Delete, Send or Pay, but it sees less of the page; other browsers, and Windows in another language, only get shown |
| "Go to Wikipedia and look up otters" / "Tick the newsletter box on this page" | It does the steps in the web page, opening the site first if it isn't in front, with Pointing on. It asks before sending a form (not for a search) or anything like Pay. It never fills in a password, card number or code: it does the rest and tells you what's left. Sign in yourself first |
| "Summarize this page" / "What's the price on this page?" | It reads the web page in front of you (Chrome, Edge or Brave) and answers, with Pointing on. It reads the page from the screen and never fetches it, so pages you're signed in to work |
| "Every weekday at 9, tell me the top AI news" / "Every hour from 9 to 5, …" / "On the 1st of every month, …" / "Tomorrow at 9, …" | It saves a routine and does it by itself at that time, with a chime and the answer in the notch. One that posts to Slack or files an issue waits for your yes each time |
| "Every night at 10, mute" / "Every weekday at 9, open Spotify" | Volume and play or pause happen by themselves. Anything else on your screen waits in the notch for you to press **Start** |
| "What's in this file?" / "Summarize this PDF" | Select one file in File Explorer or on the desktop first, or press **Choose a file…** when it asks. It reads a text file, a PDF or a Word .docx and answers, with Pointing on. A file that's only in OneDrive is never downloaded: open it once first |

**Dictation:** hold **Ctrl+M** in any app, speak, and let go. Your words are typed where the cursor is. If another
program already uses Ctrl+M, the app takes other keys, and for now only its log says which.

These need an account connected first, in the app's window (the gear in the notch):

| Say | Needs |
|---|---|
| "Send these notes to the design channel" / "Tell my team the build is fixed" | Slack |
| "What's on today?" / "Move the design review to 4" | Google Calendar (Accounts → Google → Sign in with Google) |
| "Summarise my unread email" / "Any mail from Priya today?" | Your Gmail inbox, read only (Accounts → Google → Email) |
| "Reply and say I can't make Tuesday" | Gmail, in a separate Chrome the app opens |
| "Add a note that the launch moved to Friday" | Notion, in that same Chrome |
| "File an issue called …" | Linear or GitHub |

Pointing, tasks, and reading the page in front or the file you selected, are off until you turn Pointing on.
Tasks also need OpenAI as the model provider.

**Routines** are listed on the **Routines** page of the app's window, where you can pause, change, run or delete them. They run
while the app is open, so the app starts with Windows, quietly and with no window. That's on by default; the switch is on the same
page. If you quit the app, it tells you which routine won't run.

**It can also read its answers aloud, and hear you without OpenAI.** Both need extra voice files (about
240 MB): press **Download voice files** in the app's window.

**It can do tasks in your own browser too** (Chrome, Brave, Edge, Vivaldi or Opera) once you add the Voice Agent
extension: Settings → Accounts → **Your browsers** has the three steps. Your browser shows a bar while it works, and
**Cancel** on it stops the task. Read [what that means for your accounts](SECURITY.md#the-browser-extension-residual-risk)
first. It's new and lightly tested.

## What leaves your PC

By default, each request sends OpenAI what you said, **the text on your clipboard, and one picture of the
screen you're on**. So don't press the hotkey with a password copied, or with something private showing. Both
have a switch, under **Voice and privacy**. Your recordings and the pictures are never saved by the app.

When you ask about your inbox, by yourself or in a routine, the emails it reads go to OpenAI to be answered from.

When it searches the web, it sends OpenAI the search and your country and time zone, and nothing else.
The app never opens web pages itself.

If the app crashes, it sends a short crash report with no content in it. That has a switch too, and you can
untick it in the installer, before the app ever runs.

The whole list is in [PRIVACY.md](PRIVACY.md). What the app is able to do on your PC, and what limits it, is in
[SECURITY.md](SECURITY.md).

## Updates

The app looks for a new version once a day and downloads it quietly. It installs only when you press **Restart
to update**, or quit from the Status page. It never updates in the middle of something.

## Limits

- It's a beta. Expect rough edges.
- It isn't signed, so Windows warns you when you install it.
- It can be wrong, like any AI. Read what it shows you before you approve it.
- Windows only. No Mac or Linux yet.
- A request runs up to three steps, or one task of up to 15 steps (5 minutes), then stops. It never clicks the
  mouse for you: a task works through Windows' own controls and keys.
- Tasks work in the app in front, never in the app's own window: click the app you mean first. One request can also open
  an app and go on in it ("open Settings and turn on night light"). That part is new and lightly tested.
- A task does its steps in web pages in the separate Chrome it uses for Gmail and Notion, and in a browser with the
  Voice Agent extension. It never fills in passwords, card numbers or codes there, and never downloads. In Chrome, Brave
  or Edge without the extension it asks first only by a button's name, so a harmlessly named button that sends a form
  isn't caught, and it can't stop a download there. In any other
  browser, and in a private window, it only shows you the steps. It scrolls to what is out of view, and stops on its
  own if it keeps going back to the same thing; you can always press the × on its row to stop it.
- The dictation hotkey can't be changed, and the app doesn't show it if it had to take other keys. The main
  one can be changed, on the Status page.
- Alt+Space normally opens a window's own menu (move, minimise, close). While the app runs, it doesn't.
- A routine runs every hour at most. If your PC was off, it runs late the same day, or not at all once the day is over.
- It reads at most your 20 newest matching emails at a time, and only the beginning of a long one. It never sends, deletes or marks email this way.
- Google sign-in (calendar and email): Google says it hasn't checked this app, and lets 100 people in all sign in to it. After that new sign-ins stop, and you can
  still [use your own Google setup](docs/google-setup.md), which is free.
- Some work PCs block it.

## If something goes wrong

- **The hotkey does nothing.** Another program may own it. Start Voice Agent again from the Start menu, and
  choose another hotkey on the **Status** page.
- **"Your OpenAI account has no credit left", or the key is rejected.** Check the two links under
  [Get an OpenAI key](#get-an-openai-key).
- **It doesn't hear you.** Press **Open setup again** on the Status page: the second step shows whether your
  microphone works.
- **Anything else.** [Open an issue](https://github.com/Sejall-089/voice-agent/issues) and say what you did and
  what happened. **Your data → Export log** makes a file you can attach: keys, email addresses and your folder
  names are masked, and what your requests returned is left out. Read it before you share it, because issues
  are public.

**To remove it:** press **Delete all my data** under **Your data** first if you want your history and memory
gone, then uninstall it from Windows Settings → Apps. Uninstalling alone keeps your data.

## For developers

```powershell
git clone https://github.com/Sejall-089/voice-agent
cd voice-agent
npm install
npm run dev
```

You need Node 24 (24.16 or newer is best on Windows: older ones can crash on a network connection). The app opens its setup, and you can paste a key there.

- [docs/DEVELOPER.md](docs/DEVELOPER.md): how it's put together, every feature in detail, running it from
  source, connecting each service, and what has and hasn't been proved.
- [ARCHITECTURE.md](ARCHITECTURE.md): diagrams. [spec.md](spec.md): scope and decisions.
- [CONTRIBUTING.md](CONTRIBUTING.md): the tests, building the installer, and making a release.
- [Code signing policy](docs/SIGNING.md): who can release, how builds are made, and signing.

MIT licence. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
