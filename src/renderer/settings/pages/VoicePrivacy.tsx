import { useEffect, useState } from "react";
import { VOICE_ACTIVE, VOICE_READY, type VoiceState } from "../../../core/speech/voiceState.ts";
import { SECTIONS, type SaveReply, type SettingsPayload } from "../../../core/settingsForm.ts";
import { Card, type Spot } from "../Card.tsx";
import { Field, SaveRow } from "../Field.tsx";
import { useCardForm } from "../useCardForm.ts";

// M39g. Voice and privacy: VOICE (the optional download, M35 B7), HOW IT HEARS YOU (M37b, two
// choice cards), and WHAT IT CAN SEE: Pointing (moved here; saved like any setting, applied at the
// next start), "Let it see my screen" (M36) and "Include what I copied" (M35), both applied at
// once. The sentences are today's.

export function VoicePrivacy(props: {
  payload: SettingsPayload;
  spot: Spot | null;
  onSaved: (reply: SaveReply) => void;
  setPayload: (next: SettingsPayload) => void;
  onRestart: () => void;
}): JSX.Element {
  const { payload, spot, setPayload, onRestart } = props;

  const onClipboard = async (on: boolean): Promise<void> => {
    const reply = await window.settings.setClipboard(on);
    if (reply !== null) setPayload({ ...payload, includeClipboard: reply.includeClipboard });
  };
  const onSendWhileSpeaking = async (on: boolean): Promise<void> => {
    const reply = await window.settings.setSendWhileSpeaking(on);
    if (reply !== null) setPayload({ ...payload, sendWhileSpeaking: reply.sendWhileSpeaking });
  };
  const onPrivateDictation = async (on: boolean): Promise<void> => {
    const reply = await window.settings.setPrivateDictation(on);
    if (reply !== null) setPayload({ ...payload, privateDictation: reply.privateDictation });
  };
  const onTidyDictation = async (on: boolean): Promise<void> => {
    const reply = await window.settings.setTidyDictation(on);
    if (reply !== null) setPayload({ ...payload, tidyDictation: reply.tidyDictation });
  };
  const onHearMyNames = async (on: boolean): Promise<void> => {
    const reply = await window.settings.setHearMyNames(on);
    if (reply !== null) setPayload({ ...payload, hearMyNames: reply.hearMyNames });
  };
  const onVoiceMode = async (mode: "realtime" | "local"): Promise<void> => {
    const reply = await window.settings.setVoiceMode(mode);
    if (reply !== null) setPayload({ ...payload, voiceMode: { ...payload.voiceMode, mode: reply.mode } });
  };

  return (
    <>
      <h2 className="group">Voice</h2>
      <VoiceCard
        initial={payload.voice.state}
        sizeLabel={payload.voice.sizeLabel}
        canRestart={payload.canRestart}
        spot={spot}
        onRestart={onRestart}
      />

      <h2 className="group" id="h-hears">
        How it hears you
      </h2>
      <div className="choices" role="radiogroup" aria-labelledby="h-hears">
        <button
          type="button"
          role="radio"
          aria-checked={payload.voiceMode.mode === "realtime"}
          className={payload.voiceMode.mode === "realtime" ? "choice on" : "choice"}
          onClick={() => void onVoiceMode("realtime")}
        >
          <strong>OpenAI Realtime</strong>
          <span>Faster; your recording goes to OpenAI.</span>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={payload.voiceMode.mode === "local"}
          className={payload.voiceMode.mode === "local" ? "choice on" : "choice"}
          onClick={() => void onVoiceMode("local")}
        >
          <strong>On this computer (whisper)</strong>
          <span>Slower; your recording stays on this PC.</span>
        </button>
      </div>
      <p className="intro">
        Applies at the next press. Either way, replies are spoken on this PC, and what you said goes
        to OpenAI as text so it can be planned. Dictation (Ctrl+M) goes the same way as the choice
        here, unless Private dictation is on.
      </p>
      {payload.voiceMode.unavailable !== null && (
        <p className="intro" role="status">
          {payload.voiceMode.unavailable}
        </p>
      )}
      {payload.voiceMode.mode === "realtime" && (
        <Card id="send-while-speaking" spot={spot}>
          <label className="toggle">
            <input
              type="checkbox"
              role="switch"
              checked={payload.sendWhileSpeaking}
              onChange={(e) => void onSendWhileSpeaking(e.target.checked)}
            />
            Send while I speak
          </label>
          <p className="intro">
            Faster: your voice goes to OpenAI as you talk, so the words are ready when you stop. If
            you press Escape or start typing, what you said has already reached OpenAI, and nothing
            is done with it. When it is off, the recording goes only when you press Enter. The same
            goes for dictation.
          </p>
        </Card>
      )}
      {payload.voiceMode.mode === "realtime" && (
        <Card id="hear-my-names" spot={spot}>
          <label className="toggle">
            <input
              type="checkbox"
              role="switch"
              checked={payload.hearMyNames}
              onChange={(e) => void onHearMyNames(e.target.checked)}
            />
            Help it hear my names
          </label>
          <p className="intro">
            Sends a short list of names with each recording, so OpenAI spells them your way: your
            Slack channels, the apps it opens, the services it connects to, and short things you asked
            it to remember. Never what you copied, your screen or your history.
          </p>
        </Card>
      )}
      {payload.voiceMode.mode === "realtime" && (
        <Card id="private-dictation" spot={spot}>
          <label className="toggle">
            <input
              type="checkbox"
              role="switch"
              checked={payload.privateDictation}
              onChange={(e) => void onPrivateDictation(e.target.checked)}
            />
            Private dictation
          </label>
          <p className="intro">
            When it is off, what you dictate goes to OpenAI, which writes it down. When it is on,
            dictation is heard on this PC by whisper, which needs the voice files.
          </p>
        </Card>
      )}
      {payload.voiceMode.mode === "realtime" && !payload.privateDictation && (
        <Card id="tidy-dictation" spot={spot}>
          <label className="toggle">
            <input
              type="checkbox"
              role="switch"
              checked={payload.tidyDictation}
              onChange={(e) => void onTidyDictation(e.target.checked)}
            />
            Tidy what I dictate
          </label>
          <p className="intro">
            What OpenAI wrote down goes back to it once more: “um” and “uh” out, punctuation and
            capitals fixed. Your words are never changed: if the tidied text says anything else, what
            you said is typed as heard. It adds about a second before typing, sometimes more.
          </p>
        </Card>
      )}

      <h2 className="group">What it can see</h2>
      <PointingCard {...props} />
      <Card id="screen" spot={spot}>
        <ScreenSwitch payload={payload} setPayload={setPayload} />
      </Card>
      <Card id="clipboard" spot={spot}>
        <label className="toggle">
          <input
            type="checkbox"
            role="switch"
            checked={payload.includeClipboard}
            onChange={(e) => void onClipboard(e.target.checked)}
          />
          Include what I copied
        </label>
        <p className="intro">
          Applies immediately. When it is off, “summarize this” and “send this” can't see what you
          copied.
        </p>
      </Card>

      <h2 className="group">When something breaks</h2>
      <Card id="crash-reports" spot={spot}>
        <CrashReportsSwitch payload={payload} setPayload={setPayload} />
      </Card>
    </>
  );
}

// These two are in the guided setup as well (Setup.tsx), in the same words.
interface SwitchProps {
  payload: SettingsPayload;
  setPayload: (next: SettingsPayload) => void;
}

export function ScreenSwitch({ payload, setPayload }: SwitchProps): JSX.Element {
  const onScreen = async (on: boolean): Promise<void> => {
    const reply = await window.settings.setScreen(on);
    if (reply !== null) setPayload({ ...payload, seeScreen: reply.seeScreen });
  };
  return (
    <>
      <label className="toggle">
        <input type="checkbox" role="switch" checked={payload.seeScreen} onChange={(e) => void onScreen(e.target.checked)} />
        Let it see my screen when I ask
      </label>
      <p className="intro">
        When you press the hotkey, a picture of the screen your pointer is on goes to the model
        with your question, so it can answer “what's this error?”. It is never saved. When it is
        off, no picture is taken.
      </p>
    </>
  );
}

export function CrashReportsSwitch({ payload, setPayload }: SwitchProps): JSX.Element {
  const onCrashReports = async (on: boolean): Promise<void> => {
    const reply = await window.settings.setCrashReports(on);
    if (reply !== null) setPayload({ ...payload, crashReports: reply.crashReports });
  };
  return (
    <>
      <label className="toggle">
        <input
          type="checkbox"
          role="switch"
          checked={payload.crashReports}
          onChange={(e) => void onCrashReports(e.target.checked)}
        />
        Send crash reports
      </label>
      <p className="intro">
        If the app crashes, it tells the developer what broke: the app, Windows and Electron versions,
        the kind of error, and where in the app's code it happened. Never what you said, copied or have
        on screen, your files, your keys, or who you are.
      </p>
    </>
  );
}

function PointingCard(props: { payload: SettingsPayload; spot: Spot | null; onSaved: (reply: SaveReply) => void }): JSX.Element {
  const { payload, spot, onSaved } = props;
  const section = SECTIONS.find((candidate) => candidate.id === "pointing")!;
  const form = useCardForm(
    section.fields.map((field) => field.key),
    payload,
    onSaved,
  );
  return (
    <Card id="pointing" spot={spot}>
      {section.fields.map((field) => (
        <Field key={field.key} field={field} payload={payload} form={form} />
      ))}
      <p className="intro">{section.intro}</p>
      <SaveRow form={form} />
    </Card>
  );
}

// M35 (B7). The optional voice download. Main does everything — the URLs, the checksums, the
// unzip, the install; this card only asks and shows. It polls while something is happening, so
// every channel stays a request with a reply.
const megabytes = (bytes: number): string => `${Math.round(bytes / 1_000_000)} MB`;

export function VoiceCard(props: {
  initial: VoiceState;
  sizeLabel: string;
  canRestart: boolean;
  spot: Spot | null;
  onRestart: () => void;
}): JSX.Element {
  const [voice, setVoice] = useState<VoiceState>(props.initial);
  const busy = voice.state === "downloading" || voice.state === "installing";

  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => {
      void window.settings.voiceStatus().then((next) => {
        if (next !== null) setVoice(next);
      });
    }, 500);
    return () => clearInterval(timer);
  }, [busy]);

  const act = async (call: () => Promise<VoiceState | null>): Promise<void> => {
    const next = await call();
    if (next !== null) setVoice(next);
  };

  return (
    <Card id="voice" spot={props.spot}>
      <h3 className="card-heading">Voice files (optional)</h3>
      <p className="intro">
        Speak instructions and hear replies. The voice files are downloaded once, from GitHub and Hugging
        Face ({props.sizeLabel}), checked against their expected checksums and kept on this PC. Typing
        works without them.
      </p>
      {voice.state === "not-installed" && (
        <div className="card-actions">
          <button type="button" className="btn primary" onClick={() => void act(() => window.settings.voiceStart())}>
            Download voice files ({props.sizeLabel})
          </button>
        </div>
      )}
      {voice.state === "downloading" && (
        <div className="voice-progress">
          <progress value={voice.received} max={voice.total} aria-label="Voice download progress" />
          <span role="status">
            Downloading {voice.label}: {megabytes(voice.received)} of {megabytes(voice.total)}
          </span>
          <div className="card-actions">
            <button type="button" className="btn" onClick={() => void act(() => window.settings.voiceCancel())}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {voice.state === "installing" && <p role="status">Checking and installing the voice files…</p>}
      {voice.state === "failed" && (
        <div className="card-actions">
          <span className="test-result" role="status">
            {voice.sentence}
          </span>
          {voice.canRetry && (
            <button type="button" className="btn" onClick={() => void act(() => window.settings.voiceStart())}>
              Retry
            </button>
          )}
        </div>
      )}
      {voice.state === "needs-vc-runtime" && (
        <div className="card-actions">
          <span className="test-result" role="status">
            {voice.sentence}
          </span>
          <button type="button" className="link" onClick={() => void window.settings.help("vc-redist")}>
            Get the Visual C++ Redistributable (Microsoft)
          </button>
          <button type="button" className="btn" onClick={() => void act(() => window.settings.voiceCheck())}>
            Check again
          </button>
        </div>
      )}
      {voice.state === "installed" && (
        <div className="card-actions">
          <span className="test-result" role="status">
            {voice.restartToApply ? VOICE_READY : VOICE_ACTIVE}
          </span>
          {voice.restartToApply && props.canRestart && (
            <button type="button" className="btn primary nowrap" onClick={props.onRestart}>
              Restart now
            </button>
          )}
        </div>
      )}
    </Card>
  );
}
