import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { MicRecorder } from "./audio/recorder.ts";
import { SpeechPlayer } from "./audio/player.ts";
import { ChimePlayer } from "./audio/chime.ts";
import chimeUrl from "./assets/needs-you.wav";
import { ResultText } from "./ResultText.tsx";
import { GearIcon } from "./icons.tsx";
import { Notch, type NotchReport } from "./notch/Notch.tsx";
import { Bars } from "./notch/Bars.tsx";
import { createSpeechFeed, useLitWords } from "./notch/useLitWords.ts";
import {
  AlertIcon,
  CheckCircleIcon,
  CircleIcon,
  EarIcon,
  HandIcon,
  InfoIcon,
  KeyIcon,
  KeyboardIcon,
  MicIcon,
  PointerIcon,
  QuestionIcon,
  StopSquareIcon,
} from "./notch/icons.tsx";
import { ServiceLogo } from "./notch/ServiceLogo.tsx";
import { RollingAnswer } from "./notch/RollingAnswer.tsx";
import { dictationDetail, dictationLine, type DictationView } from "../core/notch/dictation.ts";
import { readMarker } from "../core/island.ts";
import type { Rect } from "../core/jobs/pill.ts";
import { splitSent, vouchedSources, type NotchEcho } from "../core/notch/look.ts";
import type { StepsView } from "../core/notch/steps.ts";
import { ANSWER_TEXT_WIDTH, type NotchKind } from "../core/notch/shape.ts";
import { answerIsLong, barsMode, notchKind, type BarVoice } from "../core/notch/view.ts";
import { WAITING_FOR_OK } from "../core/notch/confirm.ts";
import { RESTART_TO_UPDATE } from "../core/updates.ts";
import { CHOOSE_FILE } from "../core/notch/look.ts";

// M39b. The command bar, drawn as a notch at the top of the screen (docs/M39-plan.md, Part A).
// It shows ONE state at a time, picked by core/notch/view.ts notchKind: typing, listening, the
// 90 s stop, a question (amber), a chain's steps, a result by its look (answer, error, can't do,
// not set up, first run), the narration line, and
// thinking. The shape, its morph and the window's size are renderer/notch/Notch.tsx.
//
// M39i, the fixes from live pass 1 (spec.md §9 M39i): the notch is as wide as what it holds (F1);
// no caret but while typing or answering a question (F2); no words while what was said is written
// down (F3); the pointer icon while a window is read for pointing (F4); a fold to one row clear of
// the pointing marker, at the top, never the bottom (F5); a long answer rolls in three lines and a
// click opens it (F7); a long question wraps (F9); the gear shows while the pointer is over the
// notch (F11).
//
// THE BOX IS ALWAYS THE SAME TEXTAREA, at the same place in the tree, in every state: it holds
// the focus, the typed text, a question's answer and the M38 F3 "answered" line. In the states
// after an instruction it is drawn as the grey question line (an ear icon: "what it heard"),
// with the violet sweep over it while thinking. Typing still replaces the answered line, and a
// click still keeps it for editing.
//
// The microphone, the speaker and the chime are here as before: this is the only window that
// records and plays sound, so it is never recreated.

// M38 F3. Keys that only modify another key: pressing one alone leaves the answered line as it is.
const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "AltGraph"]);

// Does this key put text in or take text out, so that it should replace the answered line? A
// printable character, a paste, Backspace, Delete, or an IME composition ("Process").
export function replacesAnsweredLine(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): boolean {
  if ((e.ctrlKey || e.metaKey) && !e.altKey) return e.key.toLowerCase() === "v";
  if (e.key === "Backspace" || e.key === "Delete" || e.key === "Process") return true;
  return e.key.length === 1;
}

// The states whose first row is the grey question line rather than the input.
const LINE_KINDS: ReadonlySet<NotchKind> = new Set([
  "thinking",
  "waiting",
  "status",
  "steps",
  "answer",
  "error",
  "cantDo",
  "notSetUp",
  "firstRun",
]);
// The states the violet sweep runs over the question in.
const SWEEP_KINDS: ReadonlySet<NotchKind> = new Set(["thinking", "status", "steps"]);

// M39i (F2): the states a caret is drawn in. Everywhere else the box keeps the keyboard, so typing
// still replaces what is there, but only the bars show.
const CARET_KINDS: ReadonlySet<NotchKind> = new Set(["typing", "ask"]);
// M39i (F11): the states the gear can appear in while the pointer is over the notch. Not dictation
// (the bar is only its indicator, and must not take focus from the app typed into), and not a
// question (its box is the answer).
const GEAR_KINDS: ReadonlySet<NotchKind> = new Set([
  "typing",
  "listening",
  "thinking",
  "stopped",
  "waiting",
  "status",
  "steps",
  "answer",
  "error",
  "cantDo",
  "notSetUp",
  "firstRun",
]);

export function CommandBar(): JSX.Element {
  const [text, setText] = useState("");
  const [echo, setEcho] = useState<NotchEcho | null>(null);
  const [voice, setVoice] = useState<BarVoice>("idle");
  const [thinking, setThinking] = useState(false);
  // Narration for a `caution` action (M10): "Reading the open email and drafting a reply…".
  // Separate from `echo` because it is what is ABOUT to happen, not the result.
  const [status, setStatus] = useState<string | null>(null);
  // A question the app is waiting on (`askUser`). While it is up the input is the ANSWER box:
  // Enter submits whatever is there, an empty line included. Main owns when it ends.
  const [question, setQuestion] = useState<string | null>(null);
  // M39b: a chain's steps and how far it has got, while it runs.
  const [steps, setSteps] = useState<StepsView | null>(null);
  // M39c. Dictation (Ctrl+M) into another app: what it is doing, or how it ended.
  const [dictation, setDictation] = useState<DictationView | null>(null);
  // M39e. The confirm window is up for this island's own job: "Waiting for your OK".
  const [waiting, setWaiting] = useState(false);
  // M39f. The pointer is drawn on screen: the answer gets its blue dot.
  const [pointing, setPointing] = useState(false);
  // M39i (F5): where the pointing marker is, relative to the island's origin, while one is up.
  const [marker, setMarker] = useState<Rect | null>(null);
  // M39i (F4): the window is being read for pointing: the pointer icon, no words.
  const [reading, setReading] = useState(false);
  // M39i (F7): a long answer was clicked open.
  const [expanded, setExpanded] = useState(false);
  // M39b: the voice is saying something now (the bars fade out).
  const [speaking, setSpeaking] = useState(false);
  // M39b: the answer is longer than three lines (M39i: it rolls).
  const [long, setLong] = useState(false);
  // M39b: changes on every show and reset, so the notch takes its next shape at once.
  const [instantKey, setInstantKey] = useState(0);
  // M41 F1: at rest, from a reset (the bar was hidden) until main says it is on screen again, the
  // notch draws nothing: a hidden window keeps its last picture, and it must be an empty one.
  const [resting, setResting] = useState(true);
  // M39b: the box was changed since the instruction it holds was sent: drawn as ordinary text,
  // not as the grey question line.
  const [editing, setEditing] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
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
  // What the bars read. Stable for the window's lifetime, like the recorder it reads.
  const readLevel = useCallback(() => recorder.level(), [recorder]);
  // The voice's sentences, shared by the lit words and the bars.
  const feedRef = useRef<ReturnType<typeof createSpeechFeed> | null>(null);
  const feed = (feedRef.current ??= createSpeechFeed());
  const lit = useLitWords(echo, feed);
  const reportSize = useCallback((size: NotchReport) => window.api.reportSize(size), []);
  // One "I started typing" signal per bar opening, not one per keystroke.
  const typedRef = useRef(false);
  // M38 F3. The instruction last sent from the box, until its answer arrives: then, if the box
  // still holds exactly that, it is marked `answered`. Null when there is nothing to mark (a
  // question's answer, or the answer has come).
  const submittedRef = useRef<string | null>(null);
  // M38 F3, as Sejal asked (2026-12-07: the blue selection "doesn't look good"). The box holds the
  // instruction just answered: it is drawn grey, with NO selection, and the first key that types
  // or deletes replaces all of it (selected at that keystroke, inside the same key event, so the
  // selection is never drawn). A click or a caret key means the user wants to EDIT it: it turns
  // ordinary text again, and is kept.
  const [answered, setAnswered] = useState(false);
  // Read inside IPC callbacks, which close over the first render's state otherwise.
  const voiceRef = useRef<BarVoice>("idle");
  voiceRef.current = voice;

  useEffect(() => {
    const focusInput = (): void => {
      // Defer so focus lands after the window is actually shown/visible.
      requestAnimationFrame(() => inputRef.current?.focus());
    };
    const clear = (): void => {
      setText("");
      setEcho(null);
      setThinking(false);
      setStatus(null);
      setQuestion(null);
      setSteps(null);
      setDictation(null);
      setWaiting(false);
      setPointing(false);
      setMarker(null);
      setReading(false);
      setExpanded(false);
      setSpeaking(false);
      setLong(false);
      setEditing(false);
      setAnswered(false);
      setInstantKey((key) => key + 1);
    };

    const offOpened = window.api.onOpened(() => setResting(false));
    const offShow = window.api.onShow((prefill, listening) => {
      clear();
      // M41 F1. A spoken press opens listening, in the same render as the reset, so the typing notch
      // is never drawn first. Main says "recording" in the same moment (VoiceSession.begin).
      if (listening === true) setVoice("recording");
      typedRef.current = false;
      submittedRef.current = null;
      // M39g, "Ask again": the earlier instruction in the box, caret at its end. No microphone
      // was opened for it, so there is nothing for "I started typing" to cancel.
      if (prefill !== undefined) {
        typedRef.current = true;
        setText(prefill);
        requestAnimationFrame(() => {
          const box = inputRef.current;
          if (box === null) return;
          box.focus();
          box.setSelectionRange(box.value.length, box.value.length);
        });
        return;
      }
      focusInput();
    });
    const offAsk = window.api.onAsk((value) => {
      setQuestion(value);
      setAnswered(false);
      setEditing(false);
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
      setReading(false);
      setExpanded(false);
      setEcho(value);
      // M38 F3: the island takes the next instruction. The one just answered is marked, so typing
      // replaces it, but ONLY if the box still holds exactly it: anything typed while the answer
      // was on its way is the user's next line, and must not be wiped by the next keystroke.
      const sent = submittedRef.current;
      submittedRef.current = null;
      const box = inputRef.current;
      if (sent !== null && box !== null && box.value === sent) setAnswered(true);
    });
    // M39i (F4): a narration drawn as the pointer icon is not a line of words.
    const offStatus = window.api.onStatus((value, icon) => {
      if (icon === "pointing") {
        // The pointer icon is what is happening now: an earlier line of words goes with it
        // (notch-page-recon, M39i: the two were drawn together).
        setReading(value !== null);
        setStatus(null);
        return;
      }
      setReading(false);
      setStatus(value);
    });
    const offReset = window.api.onReset(() => {
      clear();
      setResting(true);
    });
    const offSteps = window.api.onSteps((view) => setSteps(view));
    const offDictation = window.api.onDictation((view) => setDictation(view));
    const offConfirmWaiting = window.api.onConfirmWaiting((on) => setWaiting(on));
    const offPointing = window.api.onPointing((on) => setPointing(on));
    const offMarker = window.api.onMarker((value) => setMarker(readMarker(value)));

    const offThinking = window.api.onThinking((on) => setThinking(on));
    const offCaption = window.api.onCaption((caption) => {
      setSpeaking(caption !== null);
      feed.caption(caption);
    });
    const offSpeechQueued = window.api.onSpeechQueued(() => feed.queued());

    // --- Voice (M7). Main owns the state machine; the renderer just runs the microphone. ---

    const offVoiceStart = window.api.onVoiceStart(() => {
      setEcho(null);
      void recorder
        // M41c: every frame goes to main as it is spoken; main decides whether it goes further.
        .start((pcm) => window.api.sendVoiceChunk(pcm))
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
      setVoice(state as BarVoice);
      // M39b: what was heard goes in the box, as the question line, like a typed instruction: the
      // answer marks it, and typing replaces it.
      if (state === "idle" && detail) {
        const heard = flattenNewlines(detail);
        setText(heard);
        setEditing(false);
        submittedRef.current = heard;
      }
    });

    // --- Speech output (M14). Same division as voice: main owns the queue, this owns the
    // device. Every path reports back exactly once, because the queue upstream is drained by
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
      offOpened();
      offShow();
      offAsk();
      offFocusInput();
      offEcho();
      offReset();
      offSteps();
      offDictation();
      offConfirmWaiting();
      offPointing();
      offMarker();
      offThinking();
      offCaption();
      offSpeechQueued();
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

  // Is the answer too long for the notch? Measured as drawn, at the notch's text width, in a
  // hidden copy (core/notch/view.ts answerIsLong).
  useLayoutEffect(() => {
    if (echo === null || echo.look.kind !== "answer") {
      setLong(false);
      return;
    }
    const height = measureRef.current?.getBoundingClientRect().height ?? 0;
    setLong(answerIsLong(echo.text, height));
  }, [echo]);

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
    setEditing(true);
    if (!typedRef.current && value.length > 0) {
      typedRef.current = true;
      window.api.notifyTyping();
    }
  };

  const listening = voiceRef.current === "recording" || voiceRef.current === "stopped";
  const kind = notchKind({ voice, thinking, question, status, steps, echo, dictation, waiting, reading });
  const line = LINE_KINDS.has(kind) && !editing;
  const sweep = SWEEP_KINDS.has(kind) && !editing && text.length > 0;
  // M39i (F2): no caret but while typing or answering a question, or once the user types.
  const caret = CARET_KINDS.has(kind) || editing;

  // THE BOX GROWS WITH ITS TEXT (M39i: in width as well as height). A hidden copy of the text sits
  // in the same grid cell as the textarea (styles.css .input-wrap): the copy's natural width is
  // what the notch measures, and its wrapped height is the row's height, up to about four lines,
  // past which the textarea scrolls. The question line wraps the same way (F9: never cut off).

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (answered && e.key !== "Enter" && e.key !== "Escape" && !MODIFIER_KEYS.has(e.key)) {
      // A key that types or deletes replaces the answered instruction: select it all now, and the
      // key's own default action replaces the selection. Any other key (a caret key, Ctrl+A) means
      // the user is editing it. Either way it is ordinary text from here.
      if (replacesAnsweredLine(e)) e.currentTarget.select();
      setAnswered(false);
      setEditing(true);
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
        // A new instruction (not a question's answer, which belongs to the turn still running):
        // the answer that was showing goes, and the box becomes its question line.
        if (question === null) {
          setEcho(null);
          setEditing(false);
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

  const placeholder =
    kind === "ask"
      ? "Type your answer"
      : kind === "listening"
        ? "Listening…"
        : kind === "stopped"
          ? "Stopped at 90 seconds"
          : line
            ? // M39i (F3): a question line has no placeholder. Writing down what was said is a
              // thinking state, so it is a line too: no "Writing down what you said…", the bars
              // say it. (A separate transcribing clause here survived its mutation: redundant.)
              ""
            : "Ask me anything, or just talk";
  const showBars = kind !== "typing" && kind !== "ask" && kind !== "stopped" && kind !== "dictation";
  const echoText = echo?.text ?? "";
  // M43a. The pages a search answer cited, for its found-on line's links (core/notch/look.ts).
  const sources = vouchedSources(echo?.look);
  // M39i pass 2 (P2). A send's result, split where its tool put the break (core/notch/look.ts).
  const sent = echo !== null && echo.look.kind === "answer" && echo.look.sent === true ? splitSent(echo.text) : null;
  const gear = GEAR_KINDS.has(kind);

  // M39i (F5): what one folded row shows while the island keeps clear of the marker: the pointer's
  // blue dot and the line being spoken. Only a result folds; nothing before it is tall enough.
  const foldRow =
    echo !== null && (kind === "answer" || kind === "error" || kind === "cantDo") ? (
      <div className="notch-row fold-row">
        <span className="pointing-dot" aria-hidden="true" />
        <div className="echo-text">
          <RollingAnswer key={echo.text} text={echo.text} lit={lit} lines={1} sources={sources} />
        </div>
      </div>
    ) : null;

  return (
    <>
      <Notch
        kind={kind}
        instantKey={instantKey}
        resting={resting}
        availHeight={window.screen.availHeight}
        report={reportSize}
        marker={marker}
        foldRow={foldRow}
      >
        {/* A question the app is waiting on: amber, above the box that answers it. */}
        {kind === "ask" && (
          <div className="notch-row ask-head">
            <span className="lead amber">
              <QuestionIcon />
            </span>
            <span className="command-question">{question}</span>
          </div>
        )}
        <div className={`notch-row input-row kind-${kind}${line ? " as-line" : ""}${text.length === 0 && line ? " empty" : ""}`}>
          <span className="lead" aria-hidden="true">
            {kind === "typing" ? (
              <span className="typing-dot" />
            ) : kind === "listening" ? (
              <span className="teal">
                <MicIcon />
              </span>
            ) : kind === "stopped" ? (
              <span className="amber">
                <StopSquareIcon />
              </span>
            ) : kind === "ask" ? null : reading ? (
              // M39i (F4): the window is being read for pointing.
              <span className="pointer-lead">
                <PointerIcon />
              </span>
            ) : (
              <EarIcon />
            )}
          </span>
          <div className="input-wrap">
            {/* The box's text, hidden, in the same grid cell: the notch's width and the row's height. */}
            <span className="input-sizer" aria-hidden="true">
              {(text.length > 0 ? text : placeholder) + " "}
            </span>
            {sweep && (
              <div className="line-sweep" aria-hidden="true">
                {text}
              </div>
            )}
            <textarea
              ref={inputRef}
              className={["command-input", answered ? "answered" : "", sweep ? "under-sweep" : "", caret ? "" : "no-caret"]
                .filter(Boolean)
                .join(" ")}
              rows={1}
              wrap="soft"
              placeholder={placeholder}
              value={text}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={onKeyDown}
              // A click puts the caret where the user wants to edit: the answered line is kept, as
              // ordinary text.
              onMouseDown={() => {
                setAnswered(false);
                setEditing(true);
              }}
              autoFocus
            />
          </div>
          {kind === "typing" && (
            <span className="trail">
              <span className="mic-hint" title="Or just talk: the hotkey listens" aria-hidden="true">
                <MicIcon />
              </span>
            </span>
          )}
          {kind === "stopped" && <span className="trail notch-hint-inline">enter to run · esc to discard</span>}
          {/* M39i (F11): the right-hand slot. The bars, and the gear over them while the pointer is
              on the notch (or the gear has the keyboard). */}
          {(showBars || gear) && (
            <span className="trail slot">
              {showBars && (
                <span className="slot-bars">
                  <Bars mode={barsMode(kind, speaking)} read={readLevel} />
                </span>
              )}
              {/* M35: the way into Settings from the bar. It opens the settings window and nothing else. */}
              {gear && (
                <button
                  type="button"
                  className="settings-gear"
                  aria-label="Settings"
                  title="Settings"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => window.api.openSettings()}
                >
                  <GearIcon />
                </button>
              )}
            </span>
          )}
        </div>

        {kind === "ask" && <div className="notch-hint">enter to answer · esc to cancel, nothing is sent</div>}

        {/* M39e. Its own job is waiting at the confirm window: amber, it needs you. The window is
            where it is answered; nothing here can answer it. */}
        {kind === "waiting" && (
          <div className="notch-row waiting-row" role="status">
            <span className="lead amber" aria-hidden="true">
              <HandIcon />
            </span>
            <span className="waiting-text">{WAITING_FOR_OK}</span>
          </div>
        )}

        {/* M39c. Dictating into another app. The box above is hidden (styles.css): this bar is
            only dictation's indicator, and never takes focus from the app being typed into. */}
        {kind === "dictation" && dictation !== null && <DictationRows view={dictation} read={readLevel} />}

        {/* What the app is about to do inside another app, said before it does it. There is no
            undo for opening someone's reply box, so being told is the protection. */}
        {status !== null && (kind === "status" || kind === "steps") && <div className="command-status">{status}</div>}

        {kind === "steps" && steps !== null && <StepsList view={steps} />}

        {/* The result. Plain text, except that the issue links this app itself hands back are
            drawn as links — see ResultText for which, and for what a click does. */}
        {kind === "answer" && (
          <div className={pointing ? "command-echo look-answer pointing" : "command-echo look-answer"}>
            {/* M39f. The pointer's own blue, while it is on screen: this answer is what it shows. */}
            {pointing && <span className="pointing-dot" aria-hidden="true" />}
            <div className="echo-text">
              {sent !== null && echo !== null ? (
                // M39i pass 2 (P2, Sejal's call): a send's outcome as a status line with a check,
                // and the exact text it sent quoted under it. Only the outcome is read aloud, so
                // only its words light; the quote is drawn as it is.
                <>
                  <div className="sent-outcome">
                    <span className="sent-check" aria-hidden="true">
                      <CheckCircleIcon />
                    </span>
                    <ResultText text={sent.outcome} lit={lit} />
                  </div>
                  <div className="sent-quote" aria-label="What was sent">
                    {long ? (
                      <RollingAnswer
                        key={echo.text}
                        text={sent.sent}
                        lit={undefined}
                        long={long}
                        expanded={expanded}
                        onExpand={() => setExpanded(true)}
                      />
                    ) : (
                      <ResultText text={sent.sent} />
                    )}
                  </div>
                </>
              ) : long && echo !== null ? (
                // M39i (F7): three lines at a time, rolling as they are spoken; a click opens it.
                <RollingAnswer
                  key={echo.text}
                  text={echo.text}
                  lit={lit}
                  long={long}
                  expanded={expanded}
                  onExpand={() => setExpanded(true)}
                  sources={sources}
                />
              ) : (
                <ResultText text={echoText} lit={lit} sources={sources} />
              )}
            </div>
          </div>
        )}
        {(kind === "error" || kind === "cantDo") && (
          <div className={`command-echo look-${kind}`}>
            <span className="lead">{kind === "error" ? <AlertIcon /> : <InfoIcon />}</span>
            <div className="echo-text">
              <ResultText text={echoText} lit={lit} />
            </div>
          </div>
        )}
        {(kind === "notSetUp" || kind === "firstRun") && (
          <div className={`command-echo look-${kind}`}>
            <span className="lead">
              {kind === "firstRun" ? <KeyIcon /> : echo?.look.kind === "overLimit" || echo?.look.kind === "update" || echo?.look.kind === "chooseFile" ? <InfoIcon /> : echo?.look.kind === "notSetUp" && echo.look.features[0] !== undefined ? <ServiceLogo feature={echo.look.features[0]} /> : null}
            </span>
            <div className="echo-text">
              <ResultText text={echoText} lit={lit} />
            </div>
            {echo?.button != null && (
              <button type="button" className="setup-button" onClick={() => window.api.openSetup(echo.button!.target)}>
                {echo.button.label}
              </button>
            )}
            {echo?.look.kind === "update" && (
              <button type="button" className="setup-button" onClick={() => window.api.restartToUpdate()}>
                {RESTART_TO_UPDATE}
              </button>
            )}
            {echo?.look.kind === "chooseFile" && (
              <button type="button" className="setup-button" onClick={() => window.api.chooseFile()}>
                {CHOOSE_FILE}
              </button>
            )}
          </div>
        )}
      </Notch>
      {/* The answer, drawn hidden at the notch's widest text, to tell whether it fits (long). */}
      <div className="notch-measure" ref={measureRef} style={{ width: ANSWER_TEXT_WIDTH }} aria-hidden="true">
        {echo !== null && echo.look.kind === "answer" && <ResultText text={echo.text} sources={sources} />}
      </div>
    </>
  );
}

// M39c. Dictation's line (core/notch/dictation.ts decides the words and colours), its bars, the
// input host's own sentence under a refusal, and "Copy what you said".
function DictationRows({ view, read }: { view: DictationView; read: () => number }): JSX.Element {
  const line = dictationLine(view);
  const detail = dictationDetail(view);
  const icon =
    view.kind === "typed" ? (
      <CheckCircleIcon />
    ) : view.kind === "paused" ? (
      <StopSquareIcon />
    ) : line.tone === "red" ? (
      <AlertIcon />
    ) : line.tone === "grey" ? (
      <InfoIcon />
    ) : (
      <KeyboardIcon />
    );
  return (
    <div className={`dictation tone-${line.tone}`} data-dictation={view.kind}>
      <div className="notch-row">
        <span className="lead">{icon}</span>
        <span className="dictation-text">{line.text}</span>
        {(line.hint !== null || line.bars !== "off") && (
          <span className="trail">
            {line.hint !== null && <span className="notch-hint-inline">{line.hint}</span>}
            {line.bars !== "off" && <Bars mode={line.bars} read={read} />}
          </span>
        )}
      </div>
      {detail !== null && <div className="dictation-detail">{detail}</div>}
      {line.copy && <CopyWhatYouSaid key={JSON.stringify(view)} />}
    </div>
  );
}

// The chip under a refusal. The page holds no dictated text: main copies what it held back, and
// says whether there was anything (a new dictation since, and there is not).
function CopyWhatYouSaid(): JSX.Element {
  const [state, setState] = useState<"ready" | "copied" | "gone">("ready");
  if (state === "gone") return <></>;
  return (
    <div className="dictation-actions">
      <button
        type="button"
        className="chip-button"
        disabled={state === "copied"}
        onClick={() => {
          void window.api.copyDictation().then((ok) => setState(ok ? "copied" : "gone"));
        }}
      >
        {state === "copied" ? "Copied" : "Copy what you said"}
      </button>
    </div>
  );
}

// A chain's steps (Part A): each ticks as it finishes, the one running spins, and a hand marks a
// step that will ask for the user's OK.
function StepsList({ view }: { view: StepsView }): JSX.Element {
  const total = view.labels.length;
  const at = view.running !== null ? view.running + 1 : Math.min(view.done, total);
  return (
    <div className="notch-steps">
      <div className="steps-head">
        <span className="spin" aria-hidden="true" />
        Working through {total} steps
        <span className="steps-count">
          {at} of {total}
        </span>
      </div>
      <ol className="steps-list">
        {view.labels.map((label, i) => {
          const state = i < view.done ? "done" : i === view.running ? "running" : "pending";
          return (
            <li key={i} className={`step step-${state}`}>
              <span className="step-mark" aria-hidden="true">
                {state === "done" ? <CheckCircleIcon /> : state === "running" ? <span className="spin small" /> : <CircleIcon />}
              </span>
              <span className="step-label">{label}</span>
              {view.asksOk[i] === true && (
                <span className="step-asks" title="Asks for your OK">
                  <HandIcon />
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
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
