import { useState } from "react";
import type { SaveReply, SettingsPayload } from "../../core/settingsForm.ts";

// M39g. Each card saves itself (the Save footer is gone). The rules are M35's, now per card:
//   - a secret box starts EMPTY, always: a saved key is never in the page ("Saved — type to
//     replace");
//   - Save sends only the fields of THIS card the user changed: a secret only when something was
//     typed into it, or Remove was pressed (then ""); an emptied box you typed into means "never
//     mind", not "delete my saved key";
//   - `visible` (Slack's switch): fields of the way not shown are never sent, so saving one way
//     never clears the other's key;
//   - a save main refuses keeps everything typed (Sejal's B2b addition 1).

export type CardSave = { kind: "idle" } | { kind: "saving" } | { kind: "done"; reply: SaveReply };

export interface CardForm {
  value(key: string): string;
  removed(key: string): boolean;
  change(key: string, value: string): void;
  remove(key: string): void;
  changes(visible?: readonly string[]): Record<string, string>;
  hasChanges(visible?: readonly string[]): boolean;
  save(visible?: readonly string[]): Promise<SaveReply | null>;
  state: CardSave;
}

export function useCardForm(keys: readonly string[], payload: SettingsPayload, onSaved: (reply: SaveReply) => void): CardForm {
  const initial = (): Record<string, string> => {
    const plain: Record<string, string> = {};
    for (const key of keys) {
      const field = payload.view[key];
      if (field !== undefined && !field.secret) plain[key] = field.value;
    }
    return plain;
  };
  const [typed, setTyped] = useState<Record<string, string>>(initial);
  const [dirty, setDirty] = useState<ReadonlySet<string>>(new Set());
  const [removedKeys, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [state, setState] = useState<CardSave>({ kind: "idle" });

  const changes = (visible: readonly string[] = keys): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const key of dirty) {
      if (!visible.includes(key)) continue;
      const value = typed[key] ?? "";
      if (payload.view[key]?.secret === true && value.trim() === "") continue;
      out[key] = value;
    }
    for (const key of removedKeys) if (visible.includes(key)) out[key] = "";
    return out;
  };

  return {
    value: (key) => typed[key] ?? "",
    removed: (key) => removedKeys.has(key),
    change: (key, value) => {
      setTyped((now) => ({ ...now, [key]: value }));
      setDirty((now) => new Set(now).add(key));
      setRemoved((now) => {
        const next = new Set(now);
        next.delete(key); // typing again cancels a Remove
        return next;
      });
      setState({ kind: "idle" });
    },
    remove: (key) => {
      setTyped((now) => ({ ...now, [key]: "" }));
      setRemoved((now) => new Set(now).add(key));
      setState({ kind: "idle" });
    },
    changes,
    hasChanges: (visible) => Object.keys(changes(visible)).length > 0,
    save: async (visible) => {
      setState({ kind: "saving" });
      const reply = await window.settings.save(changes(visible));
      const done: SaveReply = reply ?? { ok: false, error: "Nothing was saved." };
      setState({ kind: "done", reply: done });
      if (done.ok) {
        // Saved: the secret boxes empty again; plain values stay as typed (they are saved now).
        setTyped((now) => {
          const next = { ...now };
          for (const key of keys) if (payload.view[key]?.secret === true) next[key] = "";
          return next;
        });
        setDirty(new Set());
        setRemoved(new Set());
        onSaved(done);
      }
      return done;
    },
    state,
  };
}
