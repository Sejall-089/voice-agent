# Fixes and speed after the 50-task test: live checklist

> **2 of 14 ticked, 2026-12-27.** A ticked box means **a person at the keyboard watched it happen in the running app**. No test, paid run or script earns a tick.
> An open box means *not seen by a person*, not *failing*.
>
> What changed: a message you dictate is taken from your own words, a few requests the app got wrong are put right, slow requests say what they are doing and
> start their answer early, and one connection is kept ready so a press starts sooner (`docs/speed-and-accuracy-plan.md`; spec.md §2, "fixes and speed").
>
> **Nothing automated ever posts or files for real.** In this list only the boxes that say **Send** do, and you press it.

**Already checked by script, so not in this list:** the 50 tasks three times each on the real models, a kept connection that waits 5 minutes, one that died, stopping
the voice in the middle (within 5 ms of the key), and 63 rules broken on purpose.

About 15 minutes and a few cents, in one sitting. Do every box, then report them together, for example: "1.1 to 2.3 worked, 3.1 didn't: it said …".
Stop and say so at once only if something is sent that you didn't approve, or the rest can't be done.

**Before you start**

1. Close Voice Agent if it is open (Status page, **Quit**). Then:

   ```powershell
   npm run dev
   ```

   The terminal must **stay busy**. If it says Voice Agent is already running, or you get the prompt back, the installed app is still open and you would be
   testing the old version.

2. **Say** the sentences, don't type them, and don't copy them from here: some of these look at what you copied last.
3. Have a web page with a long article open in your browser.
4. If the app doesn't know your team's channel yet, say: **"Remember that my team channel is social."**

---

## 1. The right words

- [ ] **1.1** Copy any sentence (not one from here). Then say: **"Tell my team the build is fixed."**
      **Expect:** the question shows your team's channel and the message **"The build is fixed."**, not what you copied. Press **Send** or **Cancel**, as you like.
      This was wrong 3 times in 3.
- [ ] **1.2** With the same sentence still copied, say: **"Send this to the social channel on Slack."**
      **Expect:** now the message **is** what you copied, and the channel is #social. **Cancel**.
- [x] **1.3** *(Sejal, 2026-12-27: worked.)* Still with that sentence copied, say: **"Summarize what I copied and post it to the social channel."**
      **Expect:** a question for #social whose message is a short version of what you copied. **Cancel**. What could be wrong: it only gives you the summary and
      never asks about posting (2 times in 3 in the last test; the fix came after it). *(Log, when the fix was needed: `[asked again: a send, left out]`.)*
- [ ] **1.4** Say: **"Translate what I copied into French."**
      **Expect:** the French text is shown, and it is what you paste next.
- [ ] **1.5** Say: **"Change my team channel to general."**
      **Expect:** it asks whether to change your team from its channel to #general. Press **No**, so nothing changes.
- [ ] **1.6** *(Only if GitHub and Gmail in the agent's Chrome are set up.)* Open an email there and say: **"Read this email and file it as a GitHub issue."**
      **Expect:** a question with a title and a text taken from the email. **Cancel**.

## 2. Hearing something sooner

- [x] **2.1** *(Sejal, 2026-12-27: worked.)* With the article in front, say: **"Summarize this page."**
      **Expect:** "Reading the page" within about 2 seconds, then the answer starts. When its text appears, the words light up where the voice is, and nothing is said
      twice or left out. What could be wrong: a gap or a jump between the first sentence and the rest.
- [ ] **2.2** The same again, and press **Esc** as soon as the answer starts.
      **Expect:** the voice stops at once, and doesn't start again.
- [ ] **2.3** Say: **"What's in the news about space this week?"**
      **Expect:** "Searching the web" within about 3 seconds, then the answer.
- [ ] **2.4** *(Only if you signed in to Google for email.)* Say: **"Summarize my unread email."**
      **Expect:** "Checking your email", then the answer.

## 3. Quick requests

- [ ] **3.1** Say, one after the other: **"What time is it?"**, **"Turn the volume up."**, **"Mute."**, and **"Mute."** again.
      **Expect:** each is done almost as soon as you let go, and the right thing happens.
- [ ] **3.2** Say: **"What time is it in London?"**
      **Expect:** London's time, or that it can't tell. Not the time where you are.
- [ ] **3.3** Within a minute of the last one, press and start talking **at once**, without waiting: **"Open Notepad."** Do it twice.
      **Expect:** it hears the first word both times. *(Log: `the connection kept ready was used`.)*
- [ ] **3.4** Say anything, then put the PC to sleep for a minute, wake it, and say: **"What's the capital of Australia?"**
      **Expect:** it works as usual. *(Log: `the connection kept ready was closed: the PC is going to sleep`.)*

---

## Findings

- **2026-12-27, the sitting.** Four boxes were asked of her, the ones no script or paid run could cover: 1.3, 2.1, 3.3, 3.4. The other ten are left open on purpose: **not seen by a person**. Most of those requests
  were right 3 times in 3 in the paid run. She reported "all four worked". The log beside it:
  - **1.3** Both steps ran, she approved, and it was posted. The model planned the post by itself, so the new rule (`asked again: a send, left out`) was not needed and has still not run on the real model.
  - **2.1** `picked by code`, and `spoken 1.5 s before it was finished`. This is the first long answer started early for real.
  - **3.3 stays unticked, a known gap by her decision** ("Leave it as is", 2026-12-27). The kept connection was used both times (335 and 302 ms), and Notepad opened both times, but the first press was heard as "Notepad.": "Open" was lost. **Cause:** the microphone needs a moment to
    start after the key, and took 0.7 s that time. Over the 73 held presses in the log it took 0.4 s (median), 1.2 s at worst. Older than this work and not changed by it. The notch says "Listening…" from the key press,
    before the microphone is on. Offered: show "Listening…" only once it is on. She chose to leave it.
  - **3.4 stays open.** The kept connection was closed as the PC went to sleep (22:49). Half a minute after it woke (22:57) nothing had been asked yet, so a question after sleep is still to be seen.
- **2026-12-27, first try: on the wrong copy, so nothing counts.** She reported "Slack not set up, shows steps". The installed beta.6 was still open, so `npm run dev` closed at once and said nothing;
  the two requests in the log went to beta.6, which has no Slack key of its own (the key is in `.env`, which only the copy run from source reads). Fixed: the copy that closes now says why.
