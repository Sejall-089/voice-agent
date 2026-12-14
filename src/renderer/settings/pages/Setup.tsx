import { useEffect, useRef, useState } from "react";
import { SETUP_STEPS, type SetupStep } from "../../../core/firstSetup.ts";
import type { HistoryItem } from "../../../core/history.ts";
import type { SettingsPayload } from "../../../core/settingsForm.ts";
import { barsFrom } from "../../audio/level.ts";
import { heardSomeone, micFailure, startMicMeter, type MicFailure, type MicMeter } from "../../audio/micMeter.ts";
import { HotkeySelect } from "../HotkeySelect.tsx";
import { CheckIcon, EyeIcon } from "../settingsIcons.tsx";
import { DISCLOSURE } from "../disclosure.ts";
import { CrashReportsSwitch, ScreenSwitch } from "./VoicePrivacy.tsx";

// M42c. The guided setup: the key, the microphone, one instruction, privacy. It takes the window's whole
// pane, with the steps where the sidebar's pages are, and can be skipped at any step. Which step to be on
// is main's (core/firstSetup.ts), because saving the key restarts the app.

const TITLES: Readonly<Record<SetupStep, string>> = {
  key: "Add your OpenAI key",
  microphone: "Check your microphone",
  try: "Try it",
  privacy: "Choose what it can see",
};

const SHORT: Readonly<Record<SetupStep, string>> = {
  key: "OpenAI key",
  microphone: "Microphone",
  try: "Try it",
  privacy: "Privacy",
};

export interface SetupProps {
  step: SetupStep;
  payload: SettingsPayload;
  setPayload: (next: SettingsPayload) => void;
  reload: () => Promise<void>;
  onStep: (step: SetupStep | "done") => void;
}

export function SetupSteps({ step }: { step: SetupStep }): JSX.Element {
  const at = SETUP_STEPS.indexOf(step);
  return (
    <ol className="sidebar setup-steps" aria-label="Setup">
      {SETUP_STEPS.map((id, index) => (
        <li key={id} className={index === at ? "on" : index < at ? "past" : ""} aria-current={index === at ? "step" : undefined}>
          <span className="setup-number">{index < at ? <CheckIcon /> : index + 1}</span>
          {SHORT[id]}
        </li>
      ))}
    </ol>
  );
}

export function Setup(props: SetupProps): JSX.Element {
  const { step, onStep } = props;
  const at = SETUP_STEPS.indexOf(step);
  const next = SETUP_STEPS[at + 1];
  return (
    <div className="setup">
      <header className="page-head">
        <h1>{TITLES[step]}</h1>
      </header>
      {step === "key" && <KeyStep />}
      {step === "microphone" && <MicrophoneStep />}
      {step === "try" && <TryStep {...props} />}
      {step === "privacy" && <PrivacyStep {...props} />}
      <div className="setup-foot">
        {next !== undefined && (
          <button type="button" className="link" onClick={() => onStep("done")}>
            Skip setup
          </button>
        )}
        <span className="setup-foot-gap" />
        {/* Never back to the key: it is saved, and Accounts is where it is changed. */}
        {at > 1 && (
          <button type="button" className="btn" onClick={() => onStep(SETUP_STEPS[at - 1]!)}>
            Back
          </button>
        )}
        {step !== "key" && (
          <button type="button" className="btn primary" onClick={() => onStep(next ?? "done")}>
            {next === undefined ? "Finish" : "Continue"}
          </button>
        )}
      </div>
    </div>
  );
}

type KeyState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "saved"; restart: "now" | "manual" }
  | { kind: "refused"; sentence: string; canSaveAnyway: boolean };

function KeyStep(): JSX.Element {
  const [key, setKey] = useState("");
  const [shown, setShown] = useState(false);
  const [state, setState] = useState<KeyState>({ kind: "idle" });

  const send = async (anyway: boolean): Promise<void> => {
    setState({ kind: "checking" });
    const reply = await window.settings.setupKey(key, anyway);
    if (reply === null) setState({ kind: "refused", sentence: "Nothing was saved. Try again.", canSaveAnyway: false });
    else if (reply.saved) setState({ kind: "saved", restart: reply.restart });
    else setState({ kind: "refused", sentence: reply.sentence, canSaveAnyway: reply.canSaveAnyway });
  };
  const busy = state.kind === "checking" || state.kind === "saved";

  return (
    <form
      className="card"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && key.trim() !== "") void send(false);
      }}
    >
      <p className="intro">
        Voice Agent runs on your own OpenAI account. You need an API key, and some credit on the account: this is
        paid for as you use it, separately from ChatGPT.
      </p>
      <p className="setup-links">
        <button type="button" className="link" onClick={() => void window.settings.help("openai-keys")}>
          1. Create a key
        </button>
        <button type="button" className="link" onClick={() => void window.settings.help("openai-billing")}>
          2. Add credit
        </button>
      </p>
      <label htmlFor="setup-key" className="setup-label">
        3. Paste the key here
      </label>
      <span className="secret">
        <input
          id="setup-key"
          type={shown ? "text" : "password"}
          autoComplete="off"
          spellCheck={false}
          autoFocus
          disabled={busy}
          value={key}
          placeholder="sk-…"
          onChange={(e) => {
            setKey(e.target.value);
            setState({ kind: "idle" });
          }}
        />
        <button
          type="button"
          className="icon-button eye"
          aria-label={shown ? "Hide what you typed" : "Show what you typed"}
          aria-pressed={shown}
          onClick={() => setShown((now) => !now)}
        >
          <EyeIcon open={shown} />
        </button>
      </span>
      <p className="hint">It's kept on this PC, encrypted by Windows, and sent only to OpenAI.</p>
      <div className="card-actions">
        {state.kind === "refused" && (
          <p className="save-error" role="alert">
            {state.sentence}
          </p>
        )}
        {state.kind === "checking" && <span role="status">Checking it with OpenAI…</span>}
        {state.kind === "saved" && (
          <span role="status">
            {state.restart === "now" ? "Saved. Restarting…" : "Saved. Stop npm run dev and start it again to carry on."}
          </span>
        )}
        {state.kind === "refused" && state.canSaveAnyway && (
          <button type="button" className="btn" onClick={() => void send(true)}>
            Save it anyway
          </button>
        )}
        <button type="submit" className="btn primary" disabled={busy || key.trim() === ""}>
          Check and continue
        </button>
      </div>
      <p className="disclosure">{DISCLOSURE}</p>
    </form>
  );
}

const BARS = 32;
export const QUIET_AFTER_MS = 6_000;

const FAILED: Readonly<Record<MicFailure, string>> = {
  blocked:
    "Windows is blocking the microphone. In its settings, turn on “Microphone access” and “Let desktop apps access your microphone”.",
  none: "No microphone was found. Plug one in, then try again.",
  busy: "The microphone couldn't be opened. Another program may be using it.",
};

function MicrophoneStep(): JSX.Element {
  const [attempt, setAttempt] = useState(0);
  const [name, setName] = useState<string | null>(null);
  const [levels, setLevels] = useState<number[]>([]);
  const [heard, setHeard] = useState(false);
  const [quiet, setQuiet] = useState(false);
  const [failed, setFailed] = useState<MicFailure | null>(null);
  const [looking, setLooking] = useState(!document.hidden);

  // The microphone is open only while this is on screen: not minimised, not on another step.
  useEffect(() => {
    const onVisible = (): void => setLooking(!document.hidden);
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  useEffect(() => {
    if (!looking) return;
    let left = false;
    let meter: MicMeter | null = null;
    let all: number[] = [];
    setFailed(null);
    setQuiet(false);
    void startMicMeter((level) => {
      if (left) return;
      all = [...all.slice(-200), level];
      setLevels(all.slice(-BARS));
      if (heardSomeone(all)) setHeard(true);
    }).then(
      (started) => {
        // Moved on while Windows was still opening it.
        if (left) return started.stop();
        meter = started;
        setName(started.name);
      },
      (error: unknown) => {
        if (!left) setFailed(micFailure(error));
      },
    );
    const timer = setTimeout(() => setQuiet(true), QUIET_AFTER_MS);
    return () => {
      left = true;
      clearTimeout(timer);
      meter?.stop();
      setLevels([]);
    };
  }, [attempt, looking]);

  const again = (
    <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>
      Try again
    </button>
  );

  return (
    <div className="card">
      {failed === null ? (
        <>
          <p className="intro">Say something. The bars move when it hears you. Nothing is recorded or sent.</p>
          <div className={heard ? "mic-bars heard" : "mic-bars"} aria-hidden="true">
            {barsFrom(levels, BARS).map((height, index) => (
              <span key={index} style={{ height: `${Math.round(height * 100)}%` }} />
            ))}
          </div>
          <p className="mic-name">{name ?? "Opening the microphone…"}</p>
          {heard ? (
            <p className="setup-ok" role="status">
              <CheckIcon /> It hears you.
            </p>
          ) : (
            quiet && (
              <div className="card-actions">
                <span role="status">I can't hear anything yet. Check it isn't muted, or choose another microphone.</span>
                <button type="button" className="btn" onClick={() => void window.settings.help("sound-input")}>
                  Open sound settings
                </button>
                {again}
              </div>
            )
          )}
        </>
      ) : (
        <>
          <p role="alert">{FAILED[failed]}</p>
          <p className="intro">You can also carry on and type instead of speaking.</p>
          <div className="card-actions">
            {failed === "blocked" && (
              <button type="button" className="btn" onClick={() => void window.settings.help("microphone-privacy")}>
                Open microphone settings
              </button>
            )}
            {again}
          </div>
        </>
      )}
    </div>
  );
}

export const TRY_POLL_MS = 1_000;

// Watches the history for the first instruction to finish after this step opened.
function TryStep({ payload, reload }: SetupProps): JSX.Element {
  const opened = useRef(Date.now());
  const [answer, setAnswer] = useState<HistoryItem | null>(null);

  useEffect(() => {
    const timer = setInterval(() => {
      void window.settings.historyPage("").then((items) => {
        const newest = items?.[0];
        if (newest !== undefined && newest.createdAt >= opened.current) setAnswer(newest);
      });
    }, TRY_POLL_MS);
    return () => clearInterval(timer);
  }, []);

  const keys = payload.hotkey.current?.label ?? null;
  return (
    <div className="card">
      {keys !== null && (
        <>
          <p className="setup-say">
            Hold <kbd>{keys}</kbd>, say <strong>“what time is it”</strong>, then let go.
          </p>
          <p className="intro">Or press it once, say it or type it, and press Enter.</p>
        </>
      )}
      <div className="field">
        <span>Hotkey</span>
        <HotkeySelect hotkey={payload.hotkey} reload={reload} />
      </div>
      <div className="setup-answer" role="status">
        {answer === null ? (
          <span className="status-detail">Your answer will show up here too.</span>
        ) : (
          <>
            <span className="status-detail">“{answer.instruction}”</span>
            <span>{answer.result ?? "No answer."}</span>
            {answer.state === "done" && (
              <span className="setup-ok">
                <CheckIcon /> It works.
              </span>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function PrivacyStep({ payload, setPayload }: SetupProps): JSX.Element {
  return (
    <>
      <div className="card">
        <ScreenSwitch payload={payload} setPayload={setPayload} />
      </div>
      <div className="card">
        <CrashReportsSwitch payload={payload} setPayload={setPayload} />
      </div>
      <p className="intro">
        You can change these, and more, in Voice and privacy. Closing this window leaves Voice Agent running, ready for
        the hotkey. To stop it, use Quit on the Status page.
      </p>
    </>
  );
}
