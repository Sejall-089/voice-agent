# Demo script

A video of about two minutes for the README and the first release, and three short GIFs cut from it
(M35's H7). Each scene says what to set up, what to say, and what should be seen. Nothing in it sends
anything to anyone.

## Before you record

- **Use a clean desktop.** Close mail, chats and anything personal. The app sends a picture of the screen with
  each question, and so does the recording, to everyone who watches it.
- **Use a throwaway data folder**, so no real history or memory shows: start it from source with
  `--data-dir=<an empty folder>`, and paste the key in its setup. Or record on the second Windows user.
- **Copy nothing private.** Each scene says what goes on the clipboard.
- Install the voice files (**Download voice files**, on **Voice and privacy**) so the answers are spoken too.
  Scenes 2 and 5 are better with sound.
- Record at 1920×1080, at 100% scale, so the notch is sharp.
- Open the Voice Agent window once on **Status → Spending**, so scene 8 has numbers. A few questions are
  enough.
- **Record the whole screen, with sound.** Snipping Tool's screen recording (Win+Shift+R, then choose the
  whole screen, with the microphone and system sound on) is enough. Xbox Game Bar records one window only, so
  it would miss the notch.
- **Turn on Do Not Disturb** (click the clock, then the bell), so no notification lands in the recording.
- **Say the requests word for word.** Memory is the touchiest part (M34's open findings): "Remember my
  dashboard is example.com." works as written, and a looser wording may be refused. If a take goes wrong, stop and
  record that scene again. Each scene is its own clip, joined afterwards (Clipchamp comes with Windows).

## Scenes

| # | Set up | Say (hold Alt+Space) | You should see | About |
|---|---|---|---|---|
| 1 | The desktop, nothing open | *(nothing: just press Alt+Space once and Esc)* | The notch drops from the top, then closes | 5 s |
| 2 | A browser on a page with a chart or a short error message | "What does this show?" | The answer in the notch, about the page | 15 s |
| 3 | Copy a rough paragraph (below) | "Make this friendlier." | The rewrite, and that it was copied to the clipboard | 15 s |
| 4 | Notepad open, and pointing turned on | "Where do I change the font?" | The blue pointer on the right control. Nothing is clicked | 15 s |
| 5 | Anything | "Remember my dashboard is example.com." Then: "Open my dashboard." | It confirms, then opens the page | 20 s |
| 6 | Anything | "Actually, my dashboard is example.org." Then: "Open my dashboard." | It asks before replacing the old value, then opens the new one | 20 s |
| 7 *(optional)* | Copy the notes below; Slack connected to a test workspace. Without one, skip it: scene 8 still makes the point | "Send these notes to the design channel." | The confirm window with the exact text. **Press No** | 20 s |
| 8 | The Voice Agent window, Status page | *(nothing)* | This month's estimate, and the limit setting | 10 s |

The paragraph for scene 3:

> hey, the build is broke again, someone needs to fix it asap, i cant ship anything until then

The notes for scene 7:

> standup: login fix merged, search still slow on big accounts, demo moved to thursday

Scene 7 ends on **No**, so nothing is posted. Say in the voice-over that Yes would send exactly that text.

## The three GIFs

1. Scene 2: a question about the screen.
2. Scene 4: pointing.
3. Scenes 5 and 6 together: remembering, then the correction.

Keep each under 15 seconds and 5 MB, so the README loads quickly.

## The words

Read these over the clips afterwards, or put them on screen as captions, which is simpler for a first video.
The requests you say to the app stay in the recording as they are.

| Scene | Line |
|---|---|
| Opening (over scene 1) | "This is Voice Agent, a free voice assistant for Windows. Hold Alt+Space, say what you want, and let go." |
| 2 | "It can see your screen when you ask about it, so you can ask what something means." |
| 3 | "Copy some text and ask it to rewrite it. The new version goes straight back on your clipboard." |
| 4 | "Ask where something is, and it points at it. It never clicks for you." |
| 5 | "Tell it something once, and it remembers." |
| 6 | "Change your mind, and it asks before it replaces what it knew." |
| 7 | "Anything it would send shows you the exact text first. I'll say no here, so nothing is posted." |
| 8 | "You use your own OpenAI key, about half a cent a question, and the app shows you this month's total." |
| Closing (over the README or the Releases page) | "It's an open-source beta, and I'm looking for a few people on Windows to try it. The link is below." |

Under the video, wherever it's posted:

> Voice Agent, a free and open-source voice assistant for Windows. It's in beta, and I'm looking for two or
> three people to try it and tell me what breaks. You need Windows 10 or 11 and your own OpenAI key (a few
> dollars of credit lasts a long time). The installer isn't signed yet, so Windows will warn you once.
> https://github.com/Sejall-089/voice-agent#install

### The points behind those lines

If you write your own words instead, these are the points worth making:

- It's for Windows, and you hold one key and talk.
- It sees your screen and your clipboard only when you ask, and both can be turned off.
- It points; it doesn't click.
- It remembers what you tell it, and asks before it replaces something.
- Anything that sends shows you the exact text first.
- You pay OpenAI directly, about half a cent a question, and the app shows the total.

## After recording

Watch it once for anything private: a name in a window title, a notification, the clipboard, a key in
Settings. Then the video goes in the release notes and the GIFs in the README, under its first lines. To find the
first testers (M42's box 5.5), post it with the text above where people already know you: your course
community, LinkedIn or X, and r/SideProject.
