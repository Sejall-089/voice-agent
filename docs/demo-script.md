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

## Scenes

| # | Set up | Say (hold Alt+Space) | You should see | About |
|---|---|---|---|---|
| 1 | The desktop, nothing open | *(nothing: just press Alt+Space once and Esc)* | The notch drops from the top, then closes | 5 s |
| 2 | A browser on a page with a chart or a short error message | "What does this show?" | The answer in the notch, about the page | 15 s |
| 3 | Copy a rough paragraph (below) | "Make this friendlier." | The rewrite, and that it was copied to the clipboard | 15 s |
| 4 | Notepad open, and pointing turned on | "Where do I change the font?" | The blue pointer on the right control. Nothing is clicked | 15 s |
| 5 | Anything | "Remember my dashboard is example.com." Then: "Open my dashboard." | It confirms, then opens the page | 20 s |
| 6 | Anything | "Actually, my dashboard is example.org." Then: "Open my dashboard." | It asks before replacing the old value, then opens the new one | 20 s |
| 7 | Copy the notes below; Slack connected to a test workspace | "Send these notes to the design channel." | The confirm window with the exact text. **Press No** | 20 s |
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

## The voice-over

One line per scene is enough. The points worth making:

- It's for Windows, and you hold one key and talk.
- It sees your screen and your clipboard only when you ask, and both can be turned off.
- It points; it doesn't click.
- It remembers what you tell it, and asks before it replaces something.
- Anything that sends shows you the exact text first.
- You pay OpenAI directly, about half a cent a question, and the app shows the total.

## After recording

Watch it once for anything private: a name in a window title, a notification, the clipboard. Then the video
goes in the release notes and the GIFs in the README, under its first lines.
