import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { cardMaxHeight, ISLAND_PAD_BOTTOM, ISLAND_PAD_TOP } from "../core/island.ts";
import { observeIslandHeight } from "./islandHeight.ts";
import { MicRecorder } from "./audio/recorder.ts";
import { SpeechPlayer } from "./audio/player.ts";
import { ChimePlayer } from "./audio/chime.ts";
import chimeUrl from "./assets/needs-you.wav";
import { ResultText } from "./ResultText.tsx";
import { HistoryThread } from "./HistoryThread.tsx";
import { Waveform } from "./Waveform.tsx";
import { Dots, GearIcon, StopIcon } from "./icons.tsx";

type VoiceState = "idle" | "recording" | "stopped" | "transcribing";

// M38 F3. Keys that only modify another key: pressing one alone leaves the answered line as it is.
const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "AltGraph"]);

// Does this key put text in or take text out, so that it should replace the answered line? A
// printable character, a paste, Backspace, Delete, or an IME composition ("Process").
export function replacesAnsweredLine(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): boolean {
  if ((e.ctrlKey || e.metaKey) && !e.altKey) return e.key.toLowerCase() === "v";
  if (e.key === "Backspace" || e.key === "Delete" || e.key === "Process") return true;
  return e.key.length === 1;
}

export function CommandBar(): JSX.Element {
  const [text, setText] = useState("");
  const [echo, setEcho] = useState<string | null>(null);
  const [voice, setVoice] = useState<VoiceState>("idle");
  const [heard, setHeard] = useState<string | null>(null);
  // M37b. The sentence the voice is saying now; null when it is not speaking.
  const [caption, setCaption] = useState<string | null>(null);
  const [thinking, setThinking] = useState(false);
  // Narration for a `caution` action (M10): "Reading the open email and drafting a reply…".
  // Separate from `echo` because it is what is ABOUT to happen, not the result.
  const [status, setStatus] = useState<string | null>(null);
  // A question the app is waiting on (`askUser`). While it is up the input is the ANSWER box:
  // Enter submits whatever is there, an empty line included. Main owns when it ends.
  const [question, setQuestion] = useState<string | null>(null);
  // M38b. Changes when the thread should be read again: the island opened, or a new instruction
  // started (typed or spoken), which moves the answer that was showing up into the thread.
  const [historyKey, setHistoryKey] = useState(0);
  const loadHistory = useCallback((before?: number) => window.api.historyPage(before), []);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const islandRef = useRef<HTMLDivElement>(null);
  // M38a: main sizes the window to whatever height the island reports.
  useEffect(() => {
    const island = islandRef.current;
    if (island === null) return undefined;
    return observeIslandHeight(island, (height) => window.api.reportHeight(height));
  }, []);
  // One recorder for the window's lifetime — the mic is opened and released per recording.
  // useRef(null) + lazy init, not useRef(new MicRecorder()): the latter constructs a
  // throwaway recorder on every single render.
  const recorderRef = useRef<MicRecorder | null>(null);
  const recorder = (recorderRef.current ??= new MicRecorder());
  // One player for the window's lifetime, same reasoning as the recorder above.
  const playerRef = useRef<SpeechPlayer | null>(null);
  const player = (playerRef.current ??= new SpeechPlayer());
  // The needs-you chime (M23), on an element of its own — see audio/chime.ts for why it does
  // not share the speech player's.
  const chimeRef = useRef<ChimePlayer | null>(null);
  const chime = (chimeRef.current ??= new ChimePlayer(chimeUrl));
  // What the waveform reads. Stable for the window's lifetime, like the recorder it reads.
  const readLevel = useCallback(() => recorder.level(), [recorder]);
  // One "I started typing" signal per bar opening, not one per keystroke.
  const typedRef = useRef(false);
  // M38 F3. The instruction last sent from the box, until its answer arrives: then, if the box
  // still holds exactly that, it is marked `answered`. Null when there is nothing to mark (spoken,
  // a question's answer, or the answer has come).
  const submittedRef = useRef<string | null>(null);
  // M38 F3, as Sejal asked (2026-12-07: the blue selection "doesn't look good"). The box holds the
  // instruction just answered: it is drawn grey, with NO selection, and the first key that types
  // or deletes replaces all of it (selected at that keystroke, inside the same key event, so the
  // selection is never drawn). A click or a caret key means the user wants to EDIT it: it turns
  // ordinary text again, and is kept.
  const [answered, setAnswered] = useState(false);
  // Read inside IPC callbacks, which close over the first render's state otherwise.
  const voiceRef = useRef<VoiceState>("idle");
  voiceRef.current = voice;

  useEffect(() => {
    const focusInput = (): void => {
      // Defer so focus lands after the window is actually shown/visible.
      requestAnimationFrame(() => inputRef.current?.focus());
    };

    const offShow = window.api.onShow(() => {
      setText("");
      setEcho(null);
      setHeard(null);
      setCaption(null);
      setThinking(false);
      setStatus(null);
      setQuestion(null);
      typedRef.current = false;
      submittedRef.current = null;
      setAnswered(false);
      setHistoryKey((key) => key + 1);
      popIn(barRef.current);
      focusInput();
    });
    const offAsk = window.api.onAsk((value) => {
      setQuestion(value);
      setAnswered(false);
      // Asked or ended, the box starts empty: a half-typed instruction must not become the
      // answer, and a sent answer must not sit there looking like the next instruction.
      setText("");
      if (value !== null) {
        // No microphone is open for a question, so there is nothing for "I started typing" to
        // cancel — do not send it.
        typedRef.current = true;
        focusInput();
      }
    });
    // Back to the box WITHOUT resetting it: a waiting question's half-typed answer, or an
    // instruction that was being typed when a background job's dialog took the keyboard. The
    // caret goes to the END of the text and nothing is selected — a selection would be replaced
    // by the next keystroke.
    const offFocusInput = window.api.onFocusInput(() => {
      requestAnimationFrame(() => {
        const box = inputRef.current;
        if (box === null) return;
        box.focus();
        const end = box.value.length;
        box.setSelectionRange(end, end);
      });
    });
    // The result supersedes the narration: once the action has happened, saying what it was
    // about to do is just stale.
    const offEcho = window.api.onEcho((value) => {
      setStatus(null);
      setEcho(value);
      // M38 F3: the island takes the next instruction. The one just answered is marked, so typing
      // replaces it, but ONLY if the box still holds exactly it: anything typed while the answer
      // was on its way is the user's next line, and must not be wiped by the next keystroke.
      const sent = submittedRef.current;
      submittedRef.current = null;
      const box = inputRef.current;
      if (sent !== null && box !== null && box.value === sent) setAnswered(true);
    });
    const offStatus = window.api.onStatus((value) => setStatus(value));
    const offReset = window.api.onReset(() => {
      setAnswered(false);
      setText("");
      setEcho(null);
      setHeard(null);
      setCaption(null);
      setThinking(false);
      setStatus(null);
      setQuestion(null);
    });

    const offThinking = window.api.onThinking((on) => setThinking(on));
    const offCaption = window.api.onCaption((value) => setCaption(value));

    // --- Voice (M7). Main owns the state machine; the renderer just runs the microphone. ---

    const offVoiceStart = window.api.onVoiceStart(() => {
      setEcho(null);
      setHeard(null);
      setHistoryKey((key) => key + 1);
      void recorder
        .start()
        .then(() => window.api.voiceStarted())
        .catch((error: unknown) => window.api.voiceStarted(describe(error)));
    });

    const offVoiceStop = window.api.onVoiceStop(() => {
      void recorder
        .stop()
        .then((clip) => window.api.sendAudio(clip))
        .catch((error: unknown) => window.api.sendAudio(null, describe(error)));
    });

    const offVoiceCancel = window.api.onVoiceCancel(() => {
      void recorder.cancel();
    });

    const offVoiceState = window.api.onVoiceState((state, detail) => {
      setVoice(state as VoiceState);
      if (state === "idle" && detail) setHeard(detail);
      if (state === "recording") setHeard(null);
    });

    // --- Speech output (M14). Same division as voice: main owns the queue, this owns the
    // device. Every path reports back exactly once, because the queue upstream drains by
    // waiting for that report — a silent failure here would strand every utterance behind it.

    const offSpeak = window.api.onSpeak((wav, id) => {
      let failure: string | undefined;
      void player
        .play(wav, (message) => (failure = message))
        .then(() => window.api.speechEnded(id, failure));
    });

    const offStopSpeaking = window.api.onStopSpeaking(() => {
      // stop() resolves the clip's play() above (M24), and that .then is what reports its end —
      // so main stops waiting the moment the sound stops, not when the clip would have ended.
      player.stop();
    });

    const offChime = window.api.onChime(() => chime.play());
    const offChimeStop = window.api.onChimeStop(() => chime.stop());

    return () => {
      offChime();
      offChimeStop();
      chime.stop();
      offShow();
      offAsk();
      offFocusInput();
      offEcho();
      offReset();
      offThinking();
      offCaption();
      offStatus();
      offVoiceStart();
      offVoiceStop();
      offVoiceCancel();
      offVoiceState();
      offSpeak();
      offStopSpeaking();
      player.stop();
    };
  }, []);

  // Typing is how you say "not this time" to the microphone. Sent once per opening, on
  // the first real text change, so it never fires for arrow keys or a stray Shift.
  //
  // ONE LINE OF TEXT, HOWEVER IT ARRIVES. The box is a textarea so a long instruction WRAPS and
  // is all on screen (a single-line input scrolled it sideways, and what was run could not be
  // read back), but an instruction is still one line: a newline that gets in — pasted text,
  // an IME — is flattened to a space here, so no value this component holds ever contains one.
  const onChange = (raw: string): void => {
    const value = flattenNewlines(raw);
    setText(value);
    if (!typedRef.current && value.length > 0) {
      typedRef.current = true;
      window.api.notifyTyping();
    }
  };

  const listening = voiceRef.current === "recording" || voiceRef.current === "stopped";

  // The box grows with its text, up to the height the stylesheet allows (about four lines),
  // and scrolls vertically past that. Set from the content's own height on every change —
  // including the resets, which is what shrinks it back to one line.
  useEffect(() => {
    const box = inputRef.current;
    if (box === null) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight}px`;
  }, [text]);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (answered && e.key !== "Enter" && e.key !== "Escape" && !MODIFIER_KEYS.has(e.key)) {
      // A key that types or deletes replaces the answered instruction: select it all now, and the
      // key's own default action replaces the selection. Any other key (a caret key, Ctrl+A) means
      // the user is editing it. Either way it is ordinary text from here.
      if (replacesAnsweredLine(e)) e.currentTarget.select();
      setAnswered(false);
    }
    if (e.key === "Enter") {
      // Enter never types a newline into the box — with or without Shift. A textarea's own
      // default would, so it is always prevented.
      e.preventDefault();
      // Shift+Enter is "new line" everywhere else, and there are no new lines here: it does
      // nothing at all, rather than submitting something the user was still writing.
      if (e.shiftKey) return;
      const value = text.trim();
      // An empty bar submits ONLY while dictating — there Enter means "stop talking, run
      // it". With nothing typed and nothing recorded there is nothing to run.
      //
      // Or while a question is up: an empty line is a real answer there ("nothing to add"),
      // and it is main, not this, that tells it apart from Escape.
      if (value.length > 0 || listening || question !== null) {
        window.api.submit(value);
        // M38b: a new instruction (not a question's answer, which belongs to the turn still
        // running). The answer that was showing is now a past turn: it leaves the result line
        // and the thread is read again, where it appears once it has ended.
        if (question === null) {
          setEcho(null);
          setCaption(null);
          setHistoryKey((key) => key + 1);
          // Typed, not the Enter that ends a recording (an empty box).
          submittedRef.current = value.length > 0 ? text : null;
        }
      }
    } else if (e.key === "Escape") {
      // A FALLBACK, not the primary path: main.ts registers Escape as a global shortcut
      // while the bar is visible, so it works even when the bar never had OS focus (the
      // normal case while dictating). This only fires if that registration somehow failed
      // and the bar happens to have focus anyway.
      window.api.close();
    }
  };

  return (
    // M38a: the island. The wrapper leaves room above the card and below it for its shadow, and
    // is what is measured: the window main sizes to it is exactly this tall (islandHeight.ts).
    <div
      className="island"
      ref={islandRef}
      style={
        {
          paddingTop: ISLAND_PAD_TOP,
          paddingBottom: ISLAND_PAD_BOTTOM,
          "--card-max": `${cardMaxHeight(window.screen.availHeight)}px`,
        } as CSSProperties
      }
    >
      <div className="command-bar" ref={barRef}>
        {/* M35: the way into Settings from the bar. It opens the settings window and nothing else. */}
        <button
          type="button"
          className="settings-gear"
          aria-label="Settings"
          title="Settings"
          onClick={() => window.api.openSettings()}
        >
          <GearIcon />
        </button>
        {/* M38b. Earlier turns, above everything else: oldest at the top, newest just above the input. */}
        <HistoryThread refreshKey={historyKey} load={loadHistory} />
        {/* What the app is waiting to be told. Above the input, because the input is its answer. */}
        {question !== null && <div className="command-question">{question}</div>}
        <div className="command-row">
          {/* B7b: the app's face. Decorative; its colour and motion follow what the bar is doing. */}
          <span className={`buddy buddy-${mood(voice, thinking && question === null)}`} aria-hidden="true" />
          <textarea
            ref={inputRef}
            className={answered ? "command-input answered" : "command-input"}
            rows={1}
            placeholder={question !== null ? "type your answer…" : "ask me anything, or just talk…"}
            value={text}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            // A click puts the caret where the user wants to edit: the answered line is kept.
            onMouseDown={() => setAnswered(false)}
            autoFocus
          />
        </div>
  
        {/* B7b: the keys, under the box rather than in its placeholder (where they wrapped onto a
            second line). Only while nothing else is shown below the box. */}
        {voice === "idle" && !thinking && status === null && echo === null && heard === null && (
          <div className="bar-hint">
            {question !== null ? "enter to answer · esc to cancel" : "enter to run · esc to cancel"}
          </div>
        )}
  
        {/* The "it is listening right now" cue, and what to do about it. */}
        {voice === "recording" && (
          <div className="voice-indicator recording">
            <Waveform read={readLevel} />
            listening…{" "}
            <span className="voice-hint">enter to run · type to cancel · esc to close</span>
          </div>
        )}
        {voice === "stopped" && (
          <div className="voice-indicator stopped">
            <StopIcon />
            stopped at 90 seconds.{" "}
            <span className="voice-hint">enter to run what you said · esc to discard</span>
          </div>
        )}
        {/* The planner is working. 6-13s of it is the model, and an empty bar during that
            is indistinguishable from a hang. Shown for typed and dictated runs alike. */}
        {/* ...but not while it is waiting on a question: then it is the USER it is waiting for. */}
        {thinking && question === null && (
          <div className="voice-indicator thinking">
            <Dots />
            thinking…
          </div>
        )}
        {/* What the app is about to do inside another app, said before it does it. There is no
            undo for opening someone's reply box, so being told is the protection. */}
        {status !== null && <div className="command-status">{status}</div>}
        {voice === "transcribing" && (
          <div className="voice-indicator transcribing">
            <Dots />
            writing down what you said…
          </div>
        )}
  
        {heard !== null && <div className="voice-heard">heard: “{heard}”</div>}
        {/* M37b. What the voice is saying, sentence by sentence, only while it is saying it — and
            not when it is the whole result again (captionAddsSomething). */}
        {caption !== null && captionAddsSomething(caption, echo) && (
          <div className="command-caption" aria-live="polite">
            {caption}
          </div>
        )}
        {/* The result. Plain text, except that the issue links this app itself hands back are
            drawn as links — see ResultText for which, and for what a click does. */}
        {echo !== null && (
          <div className="command-echo">
            <ResultText text={echo} />
          </div>
        )}
      </div>
    </div>
  );
}

// M37b, from Sejal's live H1 (2026-12-06): "The capital of Maharashtra is Mumbai." was shown twice,
// as the caption and as the result under it, for as long as the voice spoke. A one-sentence answer
// IS its only spoken sentence, so the caption repeated it and added nothing. So the caption is drawn
// only when it differs from the result, compared with runs of whitespace treated as one space (the
// result may be laid out over lines that the voice reads as one). A longer answer still gets it.
export function captionAddsSomething(caption: string, result: string | null): boolean {
  if (result === null) return true;
  const squeeze = (text: string): string => text.replace(/\s+/g, " ").trim();
  return squeeze(caption) !== squeeze(result);
}

// What the buddy looks like: listening, working (thinking or transcribing) or at rest.
function mood(voice: VoiceState, thinking: boolean): "listening" | "working" | "idle" {
  if (voice === "recording") return "listening";
  if (thinking || voice === "transcribing") return "working";
  return "idle";
}

// The bar's entrance (B7b): a short pop each time it opens for a new instruction. Restarting a CSS
// animation needs the class off, a layout read, and the class back on. Transform only, never
// opacity: the message that triggers it arrives just after the window is shown, and a frame drawn
// before it must not flash from invisible to visible.
function popIn(bar: HTMLDivElement | null): void {
  if (bar === null) return;
  bar.classList.remove("pop");
  void bar.offsetWidth;
  bar.classList.add("pop");
}

// An instruction is one line. Any run of line breaks becomes a single space, so two pasted
// lines stay two words apart rather than fusing.
export function flattenNewlines(text: string): string {
  return text.replace(/\s*[\r\n]+\s*/g, " ");
}

function describe(error: unknown): string {
  if (error instanceof Error) {
    // The single most likely failure on Windows 11, and the message alone doesn't say it.
    if (error.name === "NotAllowedError") {
      return "microphone access was denied (Settings → Privacy → Microphone).";
    }
    if (error.name === "NotFoundError") return "no microphone was found.";
    return error.message;
  }
  return String(error);
}
