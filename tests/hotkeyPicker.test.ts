import { describe, expect, it } from "vitest";
import { InMemorySettings } from "../src/core/settings.ts";
import { HOTKEYS, HotkeyPicker } from "../src/main/HotkeyPicker.ts";

// M42c. Windows' side, with its own rules: a combination is held by one owner, and registering one that is
// held (by anybody, this app included) is refused.
function world(options: { takenByOthers?: string[]; env?: string; saved?: string } = {}) {
  const others = new Set(options.takenByOthers ?? []);
  const ours = new Map<string, () => void>();
  const store = new InMemorySettings();
  if (options.saved !== undefined) store.set("hotkey.instruction", options.saved);
  const logged: string[] = [];
  let pressed = 0;
  const picker = new HotkeyPicker({
    register: (combo, onTrigger) => {
      if (others.has(combo) || ours.has(combo)) return false;
      ours.set(combo, onTrigger);
      return true;
    },
    unregister: (combo) => void ours.delete(combo),
    store,
    fromEnv: options.env,
    onTrigger: () => void (pressed += 1),
    log: (line) => void logged.push(line),
  });
  return { picker, others, ours, store, logged, press: (combo: string) => ours.get(combo)?.(), pressed: () => pressed };
}

describe("which hotkey the app gets", () => {
  it("the first of the list that Windows grants, and only that one", () => {
    const w = world({ takenByOthers: ["Alt+Space"] });
    expect(w.picker.start()).toBe("CommandOrControl+Shift+Space");
    expect([...w.ours.keys()]).toEqual(["CommandOrControl+Shift+Space"]);
    expect(w.logged.join()).toContain("fell back to CommandOrControl+Shift+Space");
  });

  it("the one the person chose comes first; when another program has it, the rest are tried and it says so", () => {
    expect(world({ saved: "Alt+Shift+Space" }).picker.start()).toBe("Alt+Shift+Space");
    const w = world({ saved: "Alt+Shift+Space", takenByOthers: ["Alt+Shift+Space"] });
    expect(w.picker.start()).toBe("Alt+Space");
    expect(w.picker.choice()).toMatchObject({ current: { label: "Alt+Space" }, taken: "Alt+Shift+Space" });
  });

  it("a saved value that is not on the list is ignored", () => {
    const w = world({ saved: "F1" });
    expect(w.picker.start()).toBe("Alt+Space");
    expect(w.picker.choice().taken).toBeNull();
  });

  it("every one taken: none, and the app carries on", () => {
    const w = world({ takenByOthers: [...HOTKEYS] });
    expect(w.picker.start()).toBeNull();
    expect(w.picker.choice().current).toBeNull();
    expect(w.logged.join()).toContain("no hotkey available");
  });

  it("HOTKEY in .env is the only one tried, and can't be changed in the window", () => {
    const w = world({ env: "CommandOrControl+J", saved: "Alt+Space" });
    expect(w.picker.start()).toBe("CommandOrControl+J");
    expect(w.picker.choice()).toMatchObject({ fromEnv: true, current: { label: "Ctrl+J" }, taken: null });
    expect(w.picker.choose("Alt+Space").ok).toBe(false);
    expect([...w.ours.keys()]).toEqual(["CommandOrControl+J"]);
    const blank = world({ env: "  " });
    expect(blank.picker.start()).toBe("Alt+Space");
    expect(blank.picker.choice().fromEnv).toBe(false);
  });
});

describe("changing it", () => {
  it("works at once: the new one fires, the old one is let go, and it is remembered", () => {
    const w = world();
    w.picker.start();
    expect(w.picker.choose("CommandOrControl+Alt+M")).toEqual({ ok: true, sentence: null });
    expect([...w.ours.keys()]).toEqual(["CommandOrControl+Alt+M"]);
    w.press("Alt+Space");
    expect(w.pressed()).toBe(0);
    w.press("CommandOrControl+Alt+M");
    expect(w.pressed()).toBe(1);
    expect(w.picker.current()).toBe("CommandOrControl+Alt+M");
    expect(w.store.get("hotkey.instruction")).toBe("CommandOrControl+Alt+M");
  });

  it("one another program has: refused, the old one still works, nothing is remembered", () => {
    const w = world({ takenByOthers: ["CommandOrControl+Shift+Space"] });
    w.picker.start();
    expect(w.picker.choose("CommandOrControl+Shift+Space")).toEqual({
      ok: false,
      sentence: "Another program is using Ctrl+Shift+Space. Your hotkey is still Alt+Space.",
    });
    w.press("Alt+Space");
    expect(w.pressed()).toBe(1);
    expect(w.store.get("hotkey.instruction")).toBeNull();
  });

  it("picking the one it already has keeps it, and remembers it", () => {
    const w = world({ saved: "CommandOrControl+Shift+Space", takenByOthers: ["CommandOrControl+Shift+Space"] });
    w.picker.start();
    expect(w.picker.choose("Alt+Space").ok).toBe(true);
    expect([...w.ours.keys()]).toEqual(["Alt+Space"]);
    expect(w.picker.choice().taken).toBeNull();
  });

  it("from none at all: the first one that frees up can be picked", () => {
    const w = world({ takenByOthers: [...HOTKEYS] });
    w.picker.start();
    expect(w.picker.choose("Alt+Space").sentence).toBe("Another program is using Alt+Space.");
    w.others.delete("Alt+Space");
    expect(w.picker.choose("Alt+Space").ok).toBe(true);
    expect(w.picker.current()).toBe("Alt+Space");
  });

  it("anything not on the list is refused, and nothing is registered for it", () => {
    const w = world();
    w.picker.start();
    expect(w.picker.choose("Return").ok).toBe(false);
    expect([...w.ours.keys()]).toEqual(["Alt+Space"]);
  });
});
