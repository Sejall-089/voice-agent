# Where the project is

**2026-12-27.** Read this first. It is the only page that says what is open, next and queued, and it stays one page: a finished item
leaves it. The record of each finished milestone is in `docs/milestones/`.

**Done:** M0 to M39, pointing at the taskbar, M42 to M45, M47 and its part 2, and the keys plan (a task asks only before a risky
key: `docs/keys-plan.md`), and old Windows dialogs (`docs/dialogs-plan.md`). **Published:** 1.0.0-beta.6 (2026-12-27), with all of these.
**Tests:** 8,296 passed, 248 skipped, 306 files.
**Runs on:** `gpt-6.1-terra` for planning and answers (spec.md §3f), OpenAI Realtime for voice, `gpt-transcribe` for hearing (OpenAI shuts
the older `gpt-4o-mini-transcribe` down on 2027-02-26), and local Whisper and Piper. Each paid eval or recon runs only on Sejal's say,
with the cost stated first.

## Next, in this order

1. **What the 50-task measurement found (2026-12-27, beta.6): 126 of 150 tries right, 84%.** The kit and its results are outside this repo. To fix, on her say:
   - "Tell my team the build is fixed" offers to send the copied text, 3 times in 3. The model copies the whole sentence into `notes`, and `sendMessage`'s `prepare` takes that as no message at all.
   - Slack: "the social channel on Slack" is looked for by that whole name, and the voice model sometimes says there is no Slack tool.
   - Filing an email on GitHub: the voice model sends `description` where the tool takes `body`, and is refused (5 of 6).
   - "Change my team channel to general" (0 of 3), and "Translate what I copied into French" (1 of 3).
2. **Memory:** decide whether it gets forgetting and tidying (M34's list, below) or stops being called the differentiator.
3. **M46, points from a screenshot** where UI Automation is blind, only if several apps she really uses need it. It needs its own plan (Plan Mode), its spec.md §2 change, and recon and an eval first,
   on her say. Suggested first: count which of her apps need it (`docs/capabilities-roadmap.md`, M46).
4. M48 to M51 (`docs/capabilities-roadmap.md`).

## Waiting for Sejal

| What | Where |
|---|---|
| M40, the new hearing model: 8 boxes, none looked at. F7's last box goes with them | `docs/M40-live-checklist.md`, `docs/F7-live-checklist.md` |
| M41, hear faster: 4.4, 5.3 to 5.5, 6.1, 6.2, 7.6, 7.8 | `docs/M41-live-checklist.md` |
| The caption shows the sentence as written: 4 boxes | `docs/caption-live-checklist.md` |
| The demo video and outside testers. The SignPath application waits for both | `docs/M42-live-checklist.md` 5.3 and 5.5, `docs/signpath-application.md` |
| Whether typed text should stay planned by Realtime (M43 F1) | `docs/M43-live-checklist.md` |

## Queued: nothing here starts without her say

- **M34's seven:** forgetting and tidying what it remembers; a channel it doesn't know; paraphrased first facts refused; facts said
  like "Samurai is this."; Win+H dictation marked as typed; the "#" that goes missing (cause unknown); the older queue. With them, F8
  ("send this to Slack" should ask which channel) and P3 (a calendar request answered in words).
- **"How do I switch to dark mode?"** is answered in words, not pointed at (`docs/notepad-font-live-checklist.md`, F2).
- **M44:** "show me how to…" misheard (F5); "search settings for…" started as Show me about 1 time in 3 on Realtime (F3); F13's
  wording.
- **Speed-ups put off:** separate work side by side, approved parts built while she is away, two or three outside testers before
  M46.

## Closed with named gaps

Each record names its own. The ones a new session is likeliest to meet:

- **M47 part 2:** "In 10 minutes, tell me…" may be done at once, not later. Nothing at Google's limit of 100 people has been seen for real. How many have signed in: DEVELOPER.md, "The app's own
  Google project".
- **M45:** Firefox, Opera, Vivaldi and Arc without the extension are Show me only. A page that acts on a tick from its script alone
  can't be told apart. Boxes not run: 1.2, 2.2, 4.4. Five backup rules and one path were not seen live (9.2, 9.3, 11.6, 11.8, 11.9, 11.13).
- **Old Windows dialogs:** box 3, pressing Yes on "Replace it?" after her yes, was not watched since its last fix (D2 in `docs/dialogs-live-checklist.md`).
  If a task ever says "You switched windows" when she didn't, the log's `[task] not in front:` line says why.
- **M39:** 2.4 needs the installed build; 8.3, the scripts that click, runs only on her say.
- **Pointing:** a tall notch has no clear place, so the marker can be drawn on it (a known limit, her call).

## Keeping this page true

Change it when a part is finished, a milestone opens or closes, or she decides something: once, in the same commit. Numbers, findings
and mutation tables go in the milestone's own record, not here. CLAUDE.md and `docs/context/README.md` no longer carry status.
