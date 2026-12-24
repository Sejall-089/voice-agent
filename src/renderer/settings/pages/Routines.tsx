import { useCallback, useEffect, useRef, useState } from "react";
import { HISTORY_UNDO_MS } from "../../../core/historySearch.ts";
import type { SettingsPayload } from "../../../core/settingsForm.ts";
import type { RoutineEditFields, RoutineItem, RoutineReply } from "../../../core/routines/page.ts";
import { PauseIcon, PencilIcon, PlayIcon, TrashIcon } from "../settingsIcons.tsx";

// M47e. Her routines, in the Voice Agent window. One is added by asking for it, not here.
//
//   - Every word shown comes from main (core/routines/page.ts). The page is read again every REFRESH_MS, since a run
//     starts and ends by itself.
//   - Run now, pause, edit, delete: each sends the routine's id. An edit is checked by main as a new routine is, which
//     takes a few seconds, and a refusal is shown under the fields with nothing lost.
//   - Start with Windows (M47f) shows what Windows has, on by default.
//   - Delete is instant, with Undo for HISTORY_UNDO_MS. The delete itself waits in main, and the routine doesn't run.

export const REFRESH_MS = 2_000;

const DAYS = [
  { code: "mon", letter: "M", name: "Monday" },
  { code: "tue", letter: "T", name: "Tuesday" },
  { code: "wed", letter: "W", name: "Wednesday" },
  { code: "thu", letter: "T", name: "Thursday" },
  { code: "fri", letter: "F", name: "Friday" },
  { code: "sat", letter: "S", name: "Saturday" },
  { code: "sun", letter: "S", name: "Sunday" },
] as const;

type Toast = { kind: "undo"; id: string } | { kind: "note"; sentence: string };

export function Routines({
  payload,
  setPayload,
}: {
  payload: SettingsPayload;
  setPayload: (next: SettingsPayload) => void;
}): JSX.Element {
  const start = payload.startWithWindows;
  const [items, setItems] = useState<RoutineItem[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  // A reply to an earlier read must not overwrite a later one.
  const readRef = useRef(0);

  const read = useCallback(async (): Promise<void> => {
    const read = ++readRef.current;
    const next = await window.settings.routines();
    if (read === readRef.current && next !== null) setItems(next);
  }, []);

  useEffect(() => {
    void read();
    const timer = setInterval(() => void read(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [read]);

  useEffect(() => {
    if (toast === null) return;
    const timer = setTimeout(() => setToast(null), HISTORY_UNDO_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  // Says a refusal, and shows how things now stand.
  const done = async (reply: RoutineReply | null): Promise<boolean> => {
    if (reply !== null && !reply.ok) setToast({ kind: "note", sentence: reply.sentence });
    await read();
    return reply?.ok === true;
  };

  const onDelete = async (id: string): Promise<void> => {
    if (await done(await window.settings.routineDelete(id))) setToast({ kind: "undo", id });
  };

  const onUndo = async (id: string): Promise<void> => {
    setToast(null);
    await window.settings.routineUndo(id);
    await read();
  };

  // Shown as Windows then has it, whatever was asked.
  const onStartWithWindows = async (on: boolean): Promise<void> => {
    const now = await window.settings.setStartWithWindows(on);
    if (now !== null) setPayload({ ...payload, startWithWindows: now });
  };

  return (
    <>
      <p className="intro">
        To add one, ask for it: “every weekday at 9, tell me the top AI news”. They run while the app is open.
      </p>
      {items !== null && items.length === 0 && (
        <p className="empty" role="status">
          No routines yet.
        </p>
      )}
      {items !== null && items.length > 0 && (
        <ul className="routines">
          {items.map((item) =>
            editing === item.id ? (
              <li key={item.id} className="routine editing" data-id={item.id}>
                <Edit
                  item={item}
                  onClose={() => {
                    setEditing(null);
                    void read();
                  }}
                />
              </li>
            ) : (
              <li key={item.id} className={item.paused ? "routine paused" : "routine"} data-id={item.id}>
                <div className="routine-main">
                  <div className="routine-what">{item.what}</div>
                  <div className="routine-line">
                    {[item.schedule, item.paused ? "Paused" : `Next: ${item.next}`, item.asks].filter(Boolean).join(" · ")}
                  </div>
                  {item.last !== null && (
                    <div className={item.last.needsYou ? "routine-line needs-you" : "routine-line"}>{item.last.text}</div>
                  )}
                </div>
                <div className="entry-actions">
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Run now"
                    title="Run now"
                    onClick={() => void window.settings.routineRun(item.id).then(done)}
                  >
                    <PlayIcon />
                  </button>
                  <button
                    type="button"
                    className={item.paused ? "icon-button pressed" : "icon-button"}
                    aria-label={item.paused ? "Resume" : "Pause"}
                    title={item.paused ? "Resume" : "Pause"}
                    onClick={() => void window.settings.routinePause(item.id, !item.paused).then(done)}
                  >
                    <PauseIcon />
                  </button>
                  <button type="button" className="icon-button" aria-label="Edit" title="Edit" onClick={() => setEditing(item.id)}>
                    <PencilIcon />
                  </button>
                  <button type="button" className="icon-button" aria-label="Delete" title="Delete" onClick={() => void onDelete(item.id)}>
                    <TrashIcon />
                  </button>
                </div>
              </li>
            ),
          )}
        </ul>
      )}
      <div className="start-with-windows">
        <label className="toggle">
          <input
            type="checkbox"
            role="switch"
            checked={start.on}
            disabled={!start.canChange}
            onChange={(event) => void onStartWithWindows(event.target.checked)}
          />
          Start Voice Agent with Windows
        </label>
        <p className="intro">So routines don’t miss their time. It starts quietly, with no window.</p>
        {start.note !== null && <p className="env-note">{start.note}</p>}
      </div>
      {toast !== null && (
        <div className="toast" role="status">
          {toast.kind === "undo" ? (
            <>
              <span>Deleted.</span>
              <button type="button" className="link" onClick={() => void onUndo(toast.id)}>
                Undo
              </button>
            </>
          ) : (
            <span>{toast.sentence}</span>
          )}
        </div>
      )}
    </>
  );
}

// The fields start from the routine as it was when Edit was pressed, and keep what is typed while the list refreshes.
function Edit({ item, onClose }: { item: RoutineItem; onClose: () => void }): JSX.Element {
  const [fields, setFields] = useState<RoutineEditFields>({ what: item.what, days: item.days, time: item.time });
  const [checking, setChecking] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const save = async (): Promise<void> => {
    setChecking(true);
    setRefusal(null);
    const reply = await window.settings.routineEdit(item.id, fields);
    setChecking(false);
    if (reply?.ok === true) onClose();
    else setRefusal(reply?.sentence ?? "That couldn't be saved. Try again.");
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !checking) onClose();
      }}
    >
      <label className="routine-field">
        <span>What to do</span>
        <input
          type="text"
          autoFocus
          value={fields.what}
          disabled={checking}
          onChange={(event) => setFields({ ...fields, what: event.target.value })}
        />
      </label>
      <div className="routine-when">
        <div className="days" role="group" aria-label="Days">
          {DAYS.map(({ code, letter, name }) => {
            const on = fields.days.includes(code);
            return (
              <button
                key={code}
                type="button"
                className={on ? "day-button on" : "day-button"}
                aria-label={name}
                aria-pressed={on}
                disabled={checking}
                onClick={() => setFields({ ...fields, days: on ? fields.days.filter((day) => day !== code) : [...fields.days, code] })}
              >
                {letter}
              </button>
            );
          })}
        </div>
        <input
          type="time"
          aria-label="Time"
          value={fields.time}
          disabled={checking}
          onChange={(event) => setFields({ ...fields, time: event.target.value })}
        />
        <div className="routine-buttons">
          <button type="button" className="btn" disabled={checking} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={checking || fields.days.length === 0 || fields.what.trim() === ""}>
            {checking ? "Checking…" : "Save"}
          </button>
        </div>
      </div>
      {refusal !== null && (
        <p className="save-error" role="alert">
          {refusal}
        </p>
      )}
    </form>
  );
}
