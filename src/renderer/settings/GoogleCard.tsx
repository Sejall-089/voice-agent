import { useEffect, useState } from "react";
import { GOOGLE_SERVICES, type GoogleServiceId, type GoogleState, type GoogleView } from "../../core/google/google.ts";
import { GOOGLE_SETUP_FIELDS, type SaveReply, type SettingsPayload } from "../../core/settingsForm.ts";
import { ServiceLogo } from "../notch/ServiceLogo.tsx";
import { Card, type Spot } from "./Card.tsx";
import { Field, SaveRow } from "./Field.tsx";
import { useCardForm } from "./useCardForm.ts";

// M47 part 2. Signing in with Google: a button each, because each is a sign-in of its own.

// How often a sign-in that is waiting for the browser is asked about.
export const GOOGLE_POLL_MS = 1_000;

const WHAT: Readonly<Record<GoogleServiceId, string>> = {
  calendar: "Read your calendar, and add or move events when you ask.",
  email: "Read your email, and nothing else: it can't send, delete or mark anything. What it reads goes to OpenAI to answer you.",
};
const connected = (state: GoogleState): boolean => state === "connected" || state === "env";

export function GoogleCard(props: {
  payload: SettingsPayload;
  spot: Spot | null;
  onSaved: (reply: SaveReply) => void;
  reload: () => Promise<void>;
  onRestart: () => void;
}): JSX.Element {
  const { payload, spot, onSaved, reload, onRestart } = props;
  const [view, setView] = useState<GoogleView>(payload.google);
  const keys = GOOGLE_SETUP_FIELDS.map((field) => field.key);
  const form = useCardForm(keys, payload, onSaved);
  // What another card's save, or this one's, changed.
  useEffect(() => setView(payload.google), [payload.google]);

  // The payload is as old as the window; Google may have ended a sign-in since.
  useEffect(() => void window.settings.google().then((next) => next !== null && setView(next)), []);

  const { waiting } = view;
  useEffect(() => {
    if (waiting === null) return;
    const timer = setInterval(() => {
      void window.settings.google().then((next) => {
        if (next === null) return;
        setView(next);
        if (next.waiting === null) void reload();
      });
    }, GOOGLE_POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, reload]);

  const ask = async (call: Promise<GoogleView | null>): Promise<void> => {
    const next = await call;
    if (next === null) return;
    setView(next);
    if (next.waiting === null) await reload();
  };
  const on = view.services.some(({ state }) => connected(state));

  return (
    <Card
      id="google"
      spot={spot}
      initiallyOpen={waiting !== null}
      title="Google"
      icon={<ServiceLogo feature="calendar" />}
      badge={<span className={`badge ${on ? "badge-ok" : "badge-off"}`}>{on ? "Connected" : "Not set up"}</span>}
    >
      {view.setup !== null && (
        <p className="intro">
          You sign in in your own browser, and the app never sees your password. Google first says it hasn't checked this app: choose
          Advanced, then Go to Voice Agent.
        </p>
      )}
      {view.services.map(({ id, state }) => (
        <div key={id} className="google-row" data-service={id}>
          <span className="google-what">
            <strong>{GOOGLE_SERVICES[id].label}</strong>
            <span className="hint">{WHAT[id]}</span>
          </span>
          {state === "env" ? (
            <span className="hint">Signed in through .env. To sign in here instead, take {GOOGLE_SERVICES[id].tokenKey} out of it.</span>
          ) : waiting === id ? (
            <button type="button" className="btn" onClick={() => void ask(window.settings.googleCancel())}>
              Cancel
            </button>
          ) : (
            <>
              {state !== "none" && (
                <button type="button" className="btn" disabled={waiting !== null} onClick={() => void ask(window.settings.googleDisconnect(id))}>
                  Disconnect
                </button>
              )}
              {state !== "connected" && view.setup !== null && (
                <button type="button" className="btn primary" disabled={waiting !== null} onClick={() => void ask(window.settings.googleStart(id))}>
                  {state === "again" ? "Sign in again" : "Sign in with Google"}
                </button>
              )}
            </>
          )}
        </div>
      ))}
      {waiting !== null && (
        <p className="test-result" role="status">
          Finish signing in in your browser.
        </p>
      )}
      {waiting === null && view.last !== null && (
        <p className={view.last.ok ? "test-result" : "save-error"} role={view.last.ok ? "status" : "alert"}>
          {view.last.sentence}{" "}
          {view.last.limit && (
            <button type="button" className="link" onClick={() => void window.settings.help("google-limit")}>
              Tell the developer
            </button>
          )}
        </p>
      )}
      {view.restart && (
        <div className="card-actions">
          <span className="test-result">Restart the app to start using it.</span>
          {payload.canRestart && (
            <button type="button" className="btn primary nowrap" onClick={onRestart}>
              Restart now
            </button>
          )}
        </div>
      )}
      <details className="advanced" open={view.setup === null || undefined}>
        <summary>Use your own Google setup</summary>
        <p className="intro">
          {view.setup === null ? "This version of the app has no Google sign-in of its own, so it needs yours. " : ""}
          Both are needed, and changing them means signing in again.
        </p>
        {GOOGLE_SETUP_FIELDS.map((field) => (
          <Field key={field.key} field={field} payload={payload} form={form} />
        ))}
        <SaveRow form={form}>
          <button type="button" className="link" onClick={() => void window.settings.help("google-setup")}>
            How do I make one?
          </button>
        </SaveRow>
      </details>
    </Card>
  );
}
