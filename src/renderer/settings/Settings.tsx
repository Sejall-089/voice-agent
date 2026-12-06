import { useCallback, useEffect, useState } from "react";
import { VOICE_ACTIVE, VOICE_READY, type VoiceState } from "../../core/speech/voiceState.ts";
import {
  SECTIONS,
  type FieldDef,
  type SaveReply,
  type SectionDef,
  type SettingsPayload,
} from "../../core/settingsForm.ts";

// The settings window (M35). Everything it shows comes from main as a `SettingsPayload`, which
// never holds a key: a saved secret is drawn as an empty password box with "Saved — type to
// replace". It sends only the fields the user changed; main validates and saves them.

// The first-run disclosure (approved by Sejal 2026-11-19; the screen added at M36, 2026-12-04).
export const DISCLOSURE =
  "Each request sends your instruction and the window title to OpenAI, and — unless you turn " +
  "them off below — your clipboard's text, a picture of the screen you're on, and the recording " +
  "of what you say.";

type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "done"; reply: SaveReply };

export function Settings(): JSX.Element {
  const [payload, setPayload] = useState<SettingsPayload | null>(null);
  // What is in each box now. Secrets start empty, always; plain values start as saved.
  const [typed, setTyped] = useState<Record<string, string>>({});
  // Keys the user changed (typed into, or Remove for a secret).
  const [dirty, setDirty] = useState<ReadonlySet<string>>(new Set());
  // Secrets the user asked to REMOVE, with the Remove button. Kept apart from typing: emptying a
  // box you typed into means "never mind", not "delete my saved key".
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const [tests, setTests] = useState<Record<string, string>>({});
  const [restartNote, setRestartNote] = useState<string | null>(null);
  const [chrome, setChrome] = useState<{ busy: boolean; sentence: string | null; restartToApply: boolean }>({
    busy: false,
    sentence: null,
    restartToApply: false,
  });
  // M35 (B5). "Your data": the export checkbox (off by default), each button's last sentence, and
  // the after-a-wipe sentence, kept here because main sends it only once.
  const [includeContent, setIncludeContent] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);
  const [deleteNote, setDeleteNote] = useState<string | null>(null);
  const [clearNote, setClearNote] = useState<string | null>(null);
  const [wipedNote, setWipedNote] = useState<string | null>(null);

  const load = useCallback(async (keepTyped: boolean) => {
    const next = await window.settings.get();
    if (next === null) return;
    setPayload(next);
    if (next.data.wiped !== null) setWipedNote(next.data.wiped);
    if (!keepTyped) {
      const plain: Record<string, string> = {};
      for (const [key, field] of Object.entries(next.view)) if (!field.secret) plain[key] = field.value;
      setTyped(plain);
      setDirty(new Set());
      setRemoved(new Set());
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  if (payload === null) return <main className="settings">Loading…</main>;

  const change = (key: string, value: string): void => {
    setTyped((current) => ({ ...current, [key]: value }));
    setDirty((current) => new Set(current).add(key));
    setRemoved((current) => {
      const next = new Set(current);
      next.delete(key); // typing again cancels a Remove
      return next;
    });
    setSave({ kind: "idle" });
  };

  const remove = (key: string): void => {
    setTyped((current) => ({ ...current, [key]: "" }));
    setRemoved((current) => new Set(current).add(key));
    setSave({ kind: "idle" });
  };

  // What Save sends: plain fields the user changed; a secret only when something was typed into
  // it, or Remove was pressed (then ""). An empty secret box otherwise means "leave it as saved".
  const changes = (): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const key of dirty) {
      const value = typed[key] ?? "";
      if (payload.view[key]?.secret === true && value.trim() === "") continue;
      out[key] = value;
    }
    for (const key of removed) out[key] = "";
    return out;
  };

  // `andRestart`: the "Save and restart" button. It restarts ONLY after a save that succeeded — a
  // refused key ("Your key was not saved: …") stays on screen with what was typed, and nothing
  // restarts. The clipboard toggle never needs this: it applies at once.
  const onSave = async (andRestart = false): Promise<void> => {
    setSave({ kind: "saving" });
    const reply = await window.settings.save(changes());
    if (reply === null) {
      setSave({ kind: "done", reply: { ok: false, error: "Nothing was saved." } });
      return;
    }
    setSave({ kind: "done", reply });
    // Saved: show the new state, clear the secret boxes. Not saved: keep everything typed, so
    // nothing the user pasted is lost (Sejal's B2b addition 1).
    if (!reply.ok) return;
    await load(false);
    if (andRestart) await onRestart();
  };

  const onTest = async (section: SectionDef): Promise<void> => {
    if (section.test === undefined) return;
    const subset: Record<string, string> = {};
    for (const field of section.fields) subset[field.key] = typed[field.key] ?? "";
    setTests((current) => ({ ...current, [section.id]: "Checking…" }));
    const reply = await window.settings.test(section.test, subset);
    setTests((current) => ({ ...current, [section.id]: reply?.sentence ?? "The check couldn't run." }));
  };

  const onRestart = async (): Promise<void> => {
    const reply = await window.settings.restart();
    if (reply !== null && !reply.restarted) setRestartNote(reply.sentence);
  };

  const onChrome = async (launch: boolean): Promise<void> => {
    setChrome({ busy: true, sentence: launch ? "Starting Chrome…" : "Checking…", restartToApply: false });
    const reply = launch ? await window.settings.chromeLaunch() : await window.settings.chromeCheck();
    setChrome({
      busy: false,
      sentence: reply?.sentence ?? "The check couldn't run.",
      restartToApply: reply?.restartToApply === true,
    });
    if (reply?.ok === true) await load(true);
  };

  const onClipboard = async (on: boolean): Promise<void> => {
    const reply = await window.settings.setClipboard(on);
    if (reply !== null) setPayload({ ...payload, includeClipboard: reply.includeClipboard });
  };

  const onScreen = async (on: boolean): Promise<void> => {
    const reply = await window.settings.setScreen(on);
    if (reply !== null) setPayload({ ...payload, seeScreen: reply.seeScreen });
  };

  const onVoiceMode = async (mode: "realtime" | "local"): Promise<void> => {
    const reply = await window.settings.setVoiceMode(mode);
    if (reply !== null) setPayload({ ...payload, voiceMode: { ...payload.voiceMode, mode: reply.mode } });
  };

  const onExport = async (): Promise<void> => {
    setExportNote("Exporting…");
    const reply = await window.settings.exportLog(includeContent);
    setExportNote(reply?.sentence ?? "The log couldn't be exported.");
  };

  // M38c. Main shows the native confirm; the page only asks, and shows main's sentence.
  const onClearHistory = async (): Promise<void> => {
    const reply = await window.settings.clearHistory();
    setClearNote(reply?.sentence ?? null);
  };

  const onDeleteAll = async (): Promise<void> => {
    const reply = await window.settings.deleteAll();
    setDeleteNote(reply?.sentence ?? null);
  };

  const hasChanges = Object.keys(changes()).length > 0;

  return (
    <main className="settings">
      {payload.firstRun ? (
        <header className="first-run">
          <h1>Add your OpenAI key to start.</h1>
          <p className="disclosure">{DISCLOSURE}</p>
        </header>
      ) : (
        <header>
          <h1>Settings</h1>
        </header>
      )}

      {wipedNote !== null && (
        <p className="wiped" role="status">
          {wipedNote}
        </p>
      )}

      {SECTIONS.map((section) => (
        <section key={section.id} className="section" aria-labelledby={`h-${section.id}`}>
          <h2 id={`h-${section.id}`}>{section.title}</h2>
          <p className="intro">{section.intro}</p>
          {section.fields
            .filter((field) => field.advanced !== true)
            .map((field) => (
              <Field
                key={field.key}
                field={field}
                payload={payload}
                value={typed[field.key] ?? ""}
                removed={removed.has(field.key)}
                onChange={(value) => change(field.key, value)}
                onRemove={() => remove(field.key)}
              />
            ))}
          {/* H-B2b-1: model and effort choices are jargon to a new user, so they sit under
              "Advanced", closed by default. A native <details>: keyboard and screen readers get
              the open/closed state for free, and the fields inside still save as before. */}
          {section.fields.some((field) => field.advanced === true) && (
            <details className="advanced">
              <summary>Advanced</summary>
              <p className="intro">Which OpenAI models the app uses. The defaults suit most people.</p>
              {section.fields
                .filter((field) => field.advanced === true)
                .map((field) => (
                  <Field
                    key={field.key}
                    field={field}
                    payload={payload}
                    value={typed[field.key] ?? ""}
                    removed={removed.has(field.key)}
                    onChange={(value) => change(field.key, value)}
                    onRemove={() => remove(field.key)}
                  />
                ))}
            </details>
          )}
          <div className="section-actions">
            {section.help !== undefined && (
              <button type="button" className="link" onClick={() => void window.settings.help(section.help!)}>
                Where do I get this?
              </button>
            )}
            {section.test !== undefined && (
              <button type="button" onClick={() => void onTest(section)}>
                Test
              </button>
            )}
            {tests[section.id] !== undefined && (
              <span className="test-result" role="status">
                {tests[section.id]}
              </span>
            )}
          </div>
        </section>
      ))}

      <VoiceSection initial={payload.voice.state} sizeLabel={payload.voice.sizeLabel} canRestart={payload.canRestart} />

      <section className="section" aria-labelledby="h-chrome">
        <h2 id="h-chrome">Gmail and Notion (the agent's Chrome)</h2>
        <p className="intro">
          The app drives Gmail and Notion in a separate Chrome window of its own. While that window is
          open, any program on this PC can control it, so sign in there only to accounts you are
          comfortable with, and close it when you are not using it.
        </p>
        {payload.chrome.fromEnv && (
          <p className="env-note">Running from source with CHROME_DEBUG_URL set: that Chrome is used instead.</p>
        )}
        <div className="section-actions">
          <button type="button" disabled={chrome.busy} onClick={() => void onChrome(true)}>
            Launch Chrome for the agent
          </button>
          <button type="button" disabled={chrome.busy} onClick={() => void onChrome(false)}>
            Check connection
          </button>
          {chrome.sentence !== null && (
            <span className="test-result" role="status">
              {chrome.sentence}
            </span>
          )}
          {chrome.restartToApply && payload.canRestart && (
            <button type="button" onClick={() => void onRestart()}>
              Restart now
            </button>
          )}
        </div>
      </section>

      <section className="section" aria-labelledby="h-privacy">
        <h2 id="h-privacy">Privacy</h2>
        <label className="toggle">
          <input
            type="checkbox"
            checked={payload.includeClipboard}
            onChange={(e) => void onClipboard(e.target.checked)}
          />
          Include clipboard text in requests
        </label>
        <p className="intro">
          Applies immediately. When it is off, “summarize this” and “send this” can't see what you
          copied.
        </p>
        <label className="toggle">
          <input
            type="checkbox"
            checked={payload.seeScreen}
            onChange={(e) => void onScreen(e.target.checked)}
          />
          Let it see my screen when I ask
        </label>
        <p className="intro">
          When you press the hotkey, a picture of the screen your pointer is on goes to the model
          with your question, so it can answer “what's this error?”. It is never saved. When it is
          off, no picture is taken.
        </p>
        <fieldset className="choice" aria-label="How it hears you">
          <legend>How it hears you</legend>
          <label className="toggle">
            <input
              type="radio"
              name="voice-mode"
              checked={payload.voiceMode.mode === "realtime"}
              onChange={() => void onVoiceMode("realtime")}
            />
            OpenAI Realtime — faster; your recording goes to OpenAI
          </label>
          <label className="toggle">
            <input
              type="radio"
              name="voice-mode"
              checked={payload.voiceMode.mode === "local"}
              onChange={() => void onVoiceMode("local")}
            />
            On this computer (whisper) — slower; your recording stays on this PC
          </label>
        </fieldset>
        <p className="intro">
          Applies at the next press. Either way, replies are spoken on this PC, what you said goes to
          OpenAI as text so it can be planned, and dictation (Ctrl+M) stays on this PC.
        </p>
        {payload.voiceMode.unavailable !== null && (
          <p className="intro" role="status">
            {payload.voiceMode.unavailable}
          </p>
        )}
      </section>

      <section className="section" aria-labelledby="h-data">
        <h2 id="h-data">Your data</h2>
        <p className="intro">
          Everything the app keeps — memory, the action log, your saved keys, the logs and the agent's
          Chrome profile — is on this PC, in <code className="folder">{payload.data.folder}</code>
        </p>
        <div className="section-actions">
          <button type="button" onClick={() => void window.settings.openDataFolder()}>
            Open data folder
          </button>
        </div>
        <p className="intro">
          Export the log to attach to a bug report. Keys, email addresses and your Windows user folder
          are always masked.
        </p>
        <label className="toggle">
          <input type="checkbox" checked={includeContent} onChange={(e) => setIncludeContent(e.target.checked)} />
          Include what my instructions returned and what the model wrote (may contain personal text)
        </label>
        <div className="section-actions">
          <button type="button" onClick={() => void onExport()}>
            Export log…
          </button>
          {exportNote !== null && (
            <span className="test-result" role="status">
              {exportNote}
            </span>
          )}
        </div>
        <p className="intro">
          Your past instructions and their answers are kept so the bar can show them and a follow-up
          question can refer to them. Clear history deletes them and empties the log; remembered facts
          and settings stay.
        </p>
        <div className="section-actions">
          <button type="button" onClick={() => void onClearHistory()}>
            Clear history…
          </button>
          {clearNote !== null && (
            <span className="test-result" role="status">
              {clearNote}
            </span>
          )}
        </div>
        <div className="section-actions">
          <button type="button" className="danger" onClick={() => void onDeleteAll()}>
            Delete all my data…
          </button>
          {deleteNote !== null && (
            <span className="test-result" role="status">
              {deleteNote}
            </span>
          )}
        </div>
      </section>

      <section className="section" aria-labelledby="h-status">
        <h2 id="h-status">Status</h2>
        <ul className="status">
          {payload.status.map((row) => (
            <li key={row.label} className={`state-${row.state}`}>
              <span className="status-label">{row.label}</span>
              <span className="status-detail">{row.detail}</span>
            </li>
          ))}
        </ul>
      </section>

      <footer className="save-bar">
        {payload.canRestart && (
          <button
            type="button"
            className="primary"
            disabled={!hasChanges || save.kind === "saving"}
            onClick={() => void onSave(true)}
          >
            Save and restart
          </button>
        )}
        <button
          type="button"
          className={payload.canRestart ? "" : "primary"}
          disabled={!hasChanges || save.kind === "saving"}
          onClick={() => void onSave()}
        >
          Save
        </button>
        {save.kind === "done" && !save.reply.ok && (
          <p className="save-error" role="alert">
            {save.reply.error}
          </p>
        )}
        {save.kind === "done" && save.reply.ok && (
          <p className="save-ok" role="status">
            {save.reply.restart === "button" ? "Saved. Restart to apply." : "Saved. Restart the app to apply."}
            {save.reply.restart === "button" && (
              <button type="button" onClick={() => void onRestart()}>
                Restart now
              </button>
            )}
          </p>
        )}
        {restartNote !== null && <p className="save-ok">{restartNote}</p>}
      </footer>
    </main>
  );
}

function Field(props: {
  field: FieldDef;
  payload: SettingsPayload;
  value: string;
  removed: boolean;
  onChange: (value: string) => void;
  onRemove: () => void;
}): JSX.Element {
  const { field, payload, value, removed, onChange, onRemove } = props;
  const view = payload.view[field.key];
  const fromEnv = view?.source === "env";
  const id = `f-${field.key}`;
  let control: JSX.Element;
  switch (field.kind) {
    case "secret": {
      const set = view?.secret === true && view.set;
      control = (
        <span className="secret">
          <input
            id={id}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={value}
            placeholder={removed ? "Will be removed when you save" : set ? "Saved — type to replace" : "Not set"}
            onChange={(e) => onChange(e.target.value)}
          />
          {set && !fromEnv && !removed && (
            <button type="button" className="link" onClick={onRemove}>
              Remove
            </button>
          )}
        </span>
      );
      break;
    }
    case "select":
      control = (
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
          {(field.options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      );
      break;
    case "toggle":
      control = (
        <input id={id} type="checkbox" checked={value === "1"} onChange={(e) => onChange(e.target.checked ? "1" : "")} />
      );
      break;
    default:
      control = <input id={id} type="text" spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)} />;
  }
  return (
    <div className="field">
      <label htmlFor={id}>{field.label}</label>
      {control}
      {field.hint !== undefined && <span className="hint">{field.hint}</span>}
      {fromEnv && <span className="env-note">Set by .env (overrides this)</span>}
    </div>
  );
}

// M35 (B7). The optional voice download. Main does everything — the URLs, the checksums, the
// unzip, the install; this section only asks and shows. It polls while something is happening,
// so every channel stays a request with a reply.
const megabytes = (bytes: number): string => `${Math.round(bytes / 1_000_000)} MB`;

export function VoiceSection(props: { initial: VoiceState; sizeLabel: string; canRestart: boolean }): JSX.Element {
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
    <section className="section" aria-labelledby="h-voice">
      <h2 id="h-voice">Voice (optional)</h2>
      <p className="intro">
        Speak instructions and hear replies. The voice files are downloaded once, from GitHub and Hugging
        Face ({props.sizeLabel}), checked against their expected checksums and kept on this PC. Typing
        works without them.
      </p>
      {voice.state === "not-installed" && (
        <div className="section-actions">
          <button type="button" onClick={() => void act(() => window.settings.voiceStart())}>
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
          <div className="section-actions">
            <button type="button" onClick={() => void act(() => window.settings.voiceCancel())}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {voice.state === "installing" && <p role="status">Checking and installing the voice files…</p>}
      {voice.state === "failed" && (
        <div className="section-actions">
          <span className="test-result" role="status">
            {voice.sentence}
          </span>
          {voice.canRetry && (
            <button type="button" onClick={() => void act(() => window.settings.voiceStart())}>
              Retry
            </button>
          )}
        </div>
      )}
      {voice.state === "needs-vc-runtime" && (
        <div className="section-actions">
          <span className="test-result" role="status">
            {voice.sentence}
          </span>
          <button type="button" className="link" onClick={() => void window.settings.help("vc-redist")}>
            Get the Visual C++ Redistributable (Microsoft)
          </button>
          <button type="button" onClick={() => void act(() => window.settings.voiceCheck())}>
            Check again
          </button>
        </div>
      )}
      {voice.state === "installed" && (
        <div className="section-actions">
          <span className="test-result" role="status">
            {voice.restartToApply ? VOICE_READY : VOICE_ACTIVE}
          </span>
          {voice.restartToApply && props.canRestart && (
            <button type="button" onClick={() => void window.settings.restart()}>
              Restart now
            </button>
          )}
        </div>
      )}
    </section>
  );
}
