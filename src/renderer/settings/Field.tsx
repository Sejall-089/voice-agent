import { useState, type ReactNode } from "react";
import type { FieldDef, SettingsPayload } from "../../core/settingsForm.ts";
import type { CardForm } from "./useCardForm.ts";
import { EyeIcon } from "./settingsIcons.tsx";

// One setting's box (M35), in a card of the Voice Agent window (M39g). A secret is a password
// box; the eye shows what YOU typed into it, never a saved key, which the page does not have.

export function Field(props: { field: FieldDef; payload: SettingsPayload; form: CardForm }): JSX.Element {
  const { field, payload, form } = props;
  const [shown, setShown] = useState(false);
  const view = payload.view[field.key];
  const fromEnv = view?.source === "env";
  const id = `f-${field.key}`;
  const value = form.value(field.key);
  const removed = form.removed(field.key);
  let control: JSX.Element;
  switch (field.kind) {
    case "secret": {
      const set = view?.secret === true && view.set;
      control = (
        <span className="secret">
          <input
            id={id}
            type={shown ? "text" : "password"}
            autoComplete="off"
            spellCheck={false}
            value={value}
            placeholder={removed ? "Will be removed when you save" : set ? "Saved — type to replace" : "Not set"}
            onChange={(e) => form.change(field.key, e.target.value)}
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
          {set && !fromEnv && !removed && (
            <button type="button" className="link" onClick={() => form.remove(field.key)}>
              Remove
            </button>
          )}
        </span>
      );
      break;
    }
    case "select":
      control = (
        <select id={id} value={value} onChange={(e) => form.change(field.key, e.target.value)}>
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
        <input
          id={id}
          type="checkbox"
          role="switch"
          checked={value === "1"}
          onChange={(e) => form.change(field.key, e.target.checked ? "1" : "")}
        />
      );
      break;
    default:
      control = (
        <input id={id} type="text" spellCheck={false} value={value} onChange={(e) => form.change(field.key, e.target.value)} />
      );
  }
  // A switch is drawn like the page's other switches (box first, then its words), not in the
  // label | box grid, where the look recon showed it floating mid-row.
  if (field.kind === "toggle") {
    return (
      <div className="field field-toggle">
        <label className="toggle" htmlFor={id}>
          {control}
          <span>{field.label}</span>
        </label>
        {field.hint !== undefined && <span className="hint">{field.hint}</span>}
        {fromEnv && <span className="env-note">Set by .env (overrides this)</span>}
      </div>
    );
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

// The card's Save, and what main said. A refused save shows main's sentence and keeps the boxes.
export function SaveRow(props: { form: CardForm; visible?: readonly string[]; children?: ReactNode }): JSX.Element {
  const { form, visible, children } = props;
  return (
    <div className="card-actions">
      {children}
      <button
        type="button"
        className="btn primary"
        disabled={!form.hasChanges(visible) || form.state.kind === "saving"}
        onClick={() => void form.save(visible)}
      >
        Save
      </button>
      {form.state.kind === "done" && !form.state.reply.ok && (
        <p className="save-error" role="alert">
          {form.state.reply.error}
        </p>
      )}
    </div>
  );
}
