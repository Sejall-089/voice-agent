import { useCallback, useEffect, useRef, useState } from "react";
import { HISTORY_UNDO_MS } from "../../../core/historySearch.ts";
import type { SettingsPayload } from "../../../core/settingsForm.ts";
import type { ScheduleFields } from "../../../core/routines/schedule.ts";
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

// How it repeats, as the first field shows it: `repeat` and `everyWeeks` in one.
const REPEATS = [
  { value: "1", label: "Every week" },
  { value: "2", label: "Every other week" },
  { value: "3", label: "Every 3 weeks" },
  { value: "4", label: "Every 4 weeks" },
  { value: "monthly", label: "Every month" },
  { value: "once", label: "Once" },
] as const;

const NTH = ["First", "Second", "Third", "Fourth", "Last"] as const;
const MOST_TIMES = 24;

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
                    {[item.schedule, item.paused ? "Paused" : item.next === null ? "Finished" : `Next: ${item.next}`, item.asks].filter(Boolean).join(" · ")}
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
  const [fields, setFields] = useState<RoutineEditFields>({ what: item.what, when: item.when });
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
      <When when={fields.when} disabled={checking} onChange={(when) => setFields({ ...fields, when })} />
      <div className="routine-when">
        <div className="routine-buttons">
          <button type="button" className="btn" disabled={checking} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={checking || !isWhole(fields.when) || fields.what.trim() === ""}>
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

// Is every field that is showing filled in? Main judges what they say.
function isWhole({ repeat, days, monthWeek, date, times }: ScheduleFields): boolean {
  if (times.length === 0 || times.includes("")) return false;
  return repeat === "weekly" ? days.length > 0 : repeat === "once" ? date !== null && date !== "" : monthWeek === null || days.length === 1;
}

// An hour after the last one, while the day has one left.
function anotherTime(times: readonly string[]): string {
  const last = [...times].sort().at(-1) ?? "08:00";
  const hour = Number(last.slice(0, 2)) + 1;
  return `${String(hour > 23 ? 9 : hour).padStart(2, "0")}:${last.slice(3) || "00"}`;
}

function When({ when, disabled, onChange }: { when: ScheduleFields; disabled: boolean; onChange: (next: ScheduleFields) => void }): JSX.Element {
  const { repeat, days, everyWeeks, monthDay, monthWeek, date, times } = when;
  const onRepeat = (value: string): void => {
    if (value === "once") onChange({ ...when, repeat: "once" });
    else if (value === "monthly") onChange({ ...when, repeat: "monthly", monthDay: monthWeek === null ? (monthDay ?? 1) : null });
    else onChange({ ...when, repeat: "weekly", everyWeeks: Number(value) });
  };
  // "3" is the 3rd, "nth 1" the first of a weekday.
  const onMonth = (value: string): void => {
    if (value.startsWith("nth ")) onChange({ ...when, monthDay: null, monthWeek: Number(value.slice(4)), days: [days[0] ?? "mon"] });
    else onChange({ ...when, monthDay: Number(value), monthWeek: null });
  };
  return (
    <>
      <div className="routine-when">
        <select aria-label="Repeats" value={repeat === "weekly" ? String(everyWeeks) : repeat} disabled={disabled} onChange={(event) => onRepeat(event.target.value)}>
          {REPEATS.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        {repeat === "weekly" && (
          <div className="days" role="group" aria-label="Days">
            {DAYS.map(({ code, letter, name }) => {
              const on = days.includes(code);
              return (
                <button
                  key={code}
                  type="button"
                  className={on ? "day-button on" : "day-button"}
                  aria-label={name}
                  aria-pressed={on}
                  disabled={disabled}
                  onClick={() => onChange({ ...when, days: on ? days.filter((day) => day !== code) : [...days, code] })}
                >
                  {letter}
                </button>
              );
            })}
          </div>
        )}
        {repeat === "monthly" && (
          <select
            aria-label="Day of the month"
            value={monthWeek === null ? String(monthDay) : `nth ${monthWeek}`}
            disabled={disabled}
            onChange={(event) => onMonth(event.target.value)}
          >
            {Array.from({ length: 31 }, (_, i) => (
              <option key={i} value={String(i + 1)}>
                {i === 30 ? "Last day" : `Day ${i + 1}`}
              </option>
            ))}
            {NTH.map((name, i) => (
              <option key={name} value={`nth ${i + 1}`}>
                {name}…
              </option>
            ))}
          </select>
        )}
        {repeat === "monthly" && monthWeek !== null && (
          <select aria-label="Weekday" value={days[0]} disabled={disabled} onChange={(event) => onChange({ ...when, days: [event.target.value] })}>
            {DAYS.map(({ code, name }) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        )}
        {repeat === "once" && (
          <input type="date" aria-label="Date" value={date ?? ""} disabled={disabled} onChange={(event) => onChange({ ...when, date: event.target.value })} />
        )}
      </div>
      <div className="routine-when">
        {times.map((time, i) => (
          <span className="routine-time" key={i}>
            <input
              type="time"
              aria-label="Time"
              value={time}
              disabled={disabled}
              onChange={(event) => onChange({ ...when, times: times.map((old, at) => (at === i ? event.target.value : old)) })}
            />
            {times.length > 1 && (
              <button
                type="button"
                className="link"
                aria-label={`Remove ${time}`}
                disabled={disabled}
                onClick={() => onChange({ ...when, times: times.filter((_, at) => at !== i) })}
              >
                ×
              </button>
            )}
          </span>
        ))}
        {times.length < MOST_TIMES && (
          <button type="button" className="link" disabled={disabled} onClick={() => onChange({ ...when, times: [...times, anotherTime(times)] })}>
            Add a time
          </button>
        )}
      </div>
    </>
  );
}
