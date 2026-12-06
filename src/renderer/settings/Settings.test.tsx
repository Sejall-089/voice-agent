// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { FieldView } from "../../core/secrets.ts";
import type { SaveReply, SettingsPayload } from "../../core/settingsForm.ts";
import { DISCLOSURE, Settings } from "./Settings.tsx";

// M35. The settings window's page, against a fake bridge. The real window, real IPC and real
// safeStorage are scripts/ask-recon/settings-window.ts.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SENTINEL = "sk-proj-TYPED-IN-THE-WINDOW-SENTINEL";

function view(overrides: Record<string, FieldView> = {}): Record<string, FieldView> {
  const secret = (set = false): FieldView => ({ secret: true, set, source: set ? "settings" : null });
  const plain = (value = "", source: FieldView["source"] = null): FieldView => ({ secret: false, value, source });
  return {
    OPENAI_API_KEY: secret(),
    ANTHROPIC_API_KEY: secret(),
    SLACK_BOT_TOKEN: secret(),
    SLACK_WEBHOOK_URL: secret(),
    LINEAR_API_KEY: secret(),
    GITHUB_TOKEN: secret(),
    GOOGLE_CLIENT_ID: secret(),
    GOOGLE_CLIENT_SECRET: secret(),
    GOOGLE_REFRESH_TOKEN: secret(),
    SLACK_WEBHOOK_CHANNEL: plain(),
    POINTING_ENABLED: plain(),
    LLM_PLANNING_MODEL: plain("gpt-5-mini", "default"),
    LLM_PLANNING_REASONING_EFFORT: plain("low", "default"),
    LLM_TASK_MODEL: plain("gpt-5-mini", "default"),
    LLM_TASK_REASONING_EFFORT: plain("low", "default"),
    LINEAR_TEAM: plain(),
    GITHUB_OWNER: plain(),
    GITHUB_REPO: plain(),
    ...overrides,
  };
}

function payload(overrides: Partial<SettingsPayload> = {}): SettingsPayload {
  return {
    view: view(),
    status: [],
    firstRun: false,
    packaged: true,
    canRestart: true,
    includeClipboard: true,
    seeScreen: true,
    voiceMode: { mode: "realtime", unavailable: null },
    chrome: { active: false, fromEnv: false, verified: false },
    data: { folder: "C:\\Users\\me\\AppData\\Roaming\\voice-agent", wiped: null },
    voice: { state: { state: "not-installed" }, sizeLabel: "about 240 MB" },
    ...overrides,
  };
}

function fakeBridge(
  initial: SettingsPayload,
  saveReply: SaveReply = { ok: true, restart: "button" },
  chromeReply: { ok: boolean; sentence: string; restartToApply: boolean } = {
    ok: true,
    sentence: "Connected to the agent's Chrome. Sign in to Gmail and Notion in that window. Restart to turn on Gmail and Notion.",
    restartToApply: true,
  },
) {
  const calls: unknown[][] = [];
  let current = initial;
  const bridge = {
    get: () => {
      calls.push(["get"]);
      return Promise.resolve(current);
    },
    save: (changes: Record<string, string>) => {
      calls.push(["save", changes]);
      return Promise.resolve(saveReply);
    },
    setClipboard: (on: boolean) => {
      calls.push(["setClipboard", on]);
      current = { ...current, includeClipboard: on };
      return Promise.resolve({ includeClipboard: on });
    },
    setScreen: (on: boolean) => {
      calls.push(["setScreen", on]);
      current = { ...current, seeScreen: on };
      return Promise.resolve({ seeScreen: on });
    },
    setVoiceMode: (mode: "realtime" | "local") => {
      calls.push(["setVoiceMode", mode]);
      current = { ...current, voiceMode: { ...current.voiceMode, mode } };
      return Promise.resolve({ mode });
    },
    test: (section: string, typed: Record<string, string>) => {
      calls.push(["test", section, typed]);
      return Promise.resolve({ sentence: "OpenAI accepted the key." });
    },
    restart: () => {
      calls.push(["restart"]);
      return Promise.resolve({ restarted: true as const });
    },
    help: (id: string) => {
      calls.push(["help", id]);
      return Promise.resolve(null);
    },
    chromeLaunch: () => {
      calls.push(["chromeLaunch"]);
      return Promise.resolve(chromeReply);
    },
    chromeCheck: () => {
      calls.push(["chromeCheck"]);
      return Promise.resolve(chromeReply);
    },
    openDataFolder: (...args: unknown[]) => {
      calls.push(["openDataFolder", ...args]);
      return Promise.resolve(null);
    },
    exportLog: (...args: unknown[]) => {
      calls.push(["exportLog", ...args]);
      return Promise.resolve({ saved: true, sentence: "Saved the log as voice-agent-log-20261120-1405.txt." });
    },
    deleteAll: (...args: unknown[]) => {
      calls.push(["deleteAll", ...args]);
      return Promise.resolve({ started: false, sentence: "Nothing was deleted." });
    },
    clearHistory: (...args: unknown[]) => {
      calls.push(["clearHistory", ...args]);
      return Promise.resolve({ cleared: true, sentence: "History cleared." });
    },
    // M35 (B7): a scripted download — each status poll returns the next state.
    voiceSteps: [] as unknown[],
    voiceStart: (...args: unknown[]) => {
      calls.push(["voiceStart", ...args]);
      return Promise.resolve(bridge.voiceSteps.shift() ?? null);
    },
    voiceStatus: () => {
      calls.push(["voiceStatus"]);
      return Promise.resolve(bridge.voiceSteps.length > 1 ? bridge.voiceSteps.shift() : (bridge.voiceSteps[0] ?? null));
    },
    voiceCancel: () => {
      calls.push(["voiceCancel"]);
      return Promise.resolve({ state: "failed", sentence: "Download cancelled. Nothing was installed.", canRetry: true });
    },
    voiceCheck: () => {
      calls.push(["voiceCheck"]);
      return Promise.resolve({ state: "installed", restartToApply: true });
    },
    setNext: (next: SettingsPayload) => void (current = next),
  };
  return { bridge, calls };
}

let host: HTMLDivElement;
let root: Root;

async function mount(bridge: unknown): Promise<void> {
  (window as unknown as { settings: unknown }).settings = bridge;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root.render(<Settings />));
}

beforeEach(() => undefined);
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const input = (key: string): HTMLInputElement => {
  const element = host.querySelector(`#f-${key}`);
  if (!(element instanceof HTMLInputElement)) throw new Error(`no input for ${key}`);
  return element;
};

async function type(key: string, text: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(input(key), text);
    input(key).dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function click(element: Element | null): Promise<void> {
  if (element === null) throw new Error("nothing to click");
  await act(async () => (element as HTMLElement).click());
}

const button = (label: string): HTMLButtonElement | null =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) ?? null;

const everythingVisible = (): string =>
  host.innerHTML + [...host.querySelectorAll("input")].map((i) => i.value).join("|");

describe("first run", () => {
  it("shows the disclosure line, verbatim", async () => {
    const { bridge } = fakeBridge(payload({ firstRun: true }));
    await mount(bridge);
    expect(host.querySelector(".first-run h1")?.textContent).toBe("Add your OpenAI key to start.");
    expect(host.querySelector(".disclosure")?.textContent).toBe(DISCLOSURE);
    expect(DISCLOSURE).toBe(
      "Each request sends your instruction and the window title to OpenAI, and — unless you turn them off below — your clipboard's text, a picture of the screen you're on, and the recording of what you say.",
    );
  });

  it("is not shown once a key is set", async () => {
    const { bridge } = fakeBridge(payload());
    await mount(bridge);
    expect(host.querySelector(".disclosure")).toBeNull();
  });
});

describe("the clipboard toggle", () => {
  it("is on by default and switches at once, through its own call, without Save", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    const toggle = host.querySelector<HTMLInputElement>(".toggle input");
    expect(toggle?.checked).toBe(true);
    await click(toggle);
    expect(calls).toContainEqual(["setClipboard", false]);
    expect(calls.some((c) => c[0] === "save")).toBe(false);
    expect(host.querySelector<HTMLInputElement>(".toggle input")?.checked).toBe(false);
  });
});

describe("the screen toggle (M36)", () => {
  const screenToggle = (): HTMLInputElement | null =>
    [...host.querySelectorAll<HTMLLabelElement>(".toggle")]
      .find((l) => l.textContent?.includes("see my screen"))
      ?.querySelector("input") ?? null;

  it("is on by default and switches at once, through its own call, without Save", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    expect(screenToggle()?.checked).toBe(true);
    await click(screenToggle());
    expect(calls).toContainEqual(["setScreen", false]);
    expect(calls.some((c) => c[0] === "save" || c[0] === "setClipboard")).toBe(false);
    expect(screenToggle()?.checked).toBe(false);
  });
});

describe("how it hears you (M37b)", () => {
  const radio = (text: string): HTMLInputElement | null =>
    [...host.querySelectorAll<HTMLLabelElement>(".choice label")]
      .find((l) => l.textContent?.includes(text))
      ?.querySelector("input") ?? null;

  it("says where the recording goes for each choice, and switches at once without Save", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    expect(radio("your recording goes to OpenAI")?.checked).toBe(true);
    expect(radio("your recording stays on this PC")?.checked).toBe(false);
    await click(radio("your recording stays on this PC"));
    expect(calls).toContainEqual(["setVoiceMode", "local"]);
    expect(calls.some((c) => c[0] === "save" || c[0] === "setScreen" || c[0] === "setClipboard")).toBe(false);
    expect(radio("your recording stays on this PC")?.checked).toBe(true);
  });

  it("shows why Realtime cannot be used, when it cannot", async () => {
    const why = "OpenAI Realtime needs an OpenAI key, so every press is heard on this computer.";
    const { bridge } = fakeBridge(payload({ voiceMode: { mode: "realtime", unavailable: why } }));
    await mount(bridge);
    expect(host.textContent).toContain(why);
  });
});

describe("secrets", () => {
  it("a saved key is an empty box saying it is saved — never its value", async () => {
    const { bridge } = fakeBridge(payload({ view: view({ OPENAI_API_KEY: { secret: true, set: true, source: "settings" } }) }));
    await mount(bridge);
    expect(input("OPENAI_API_KEY").type).toBe("password");
    expect(input("OPENAI_API_KEY").value).toBe("");
    expect(input("OPENAI_API_KEY").placeholder).toBe("Saved — type to replace");
  });

  it("after a successful save, the typed key is gone from the page", async () => {
    const { bridge } = fakeBridge(payload());
    await mount(bridge);
    await type("OPENAI_API_KEY", SENTINEL);
    expect(everythingVisible()).toContain(SENTINEL); // the precondition: it was on the page
    bridge.setNext(payload({ view: view({ OPENAI_API_KEY: { secret: true, set: true, source: "settings" } }) }));
    await click(button("Save"));
    expect(everythingVisible()).not.toContain(SENTINEL);
  });

  it("shows 'Set by .env' where the value comes from .env", async () => {
    const { bridge } = fakeBridge(payload({ view: view({ LINEAR_API_KEY: { secret: true, set: true, source: "env" } }) }));
    await mount(bridge);
    expect(input("LINEAR_API_KEY").closest(".field")?.textContent).toContain("Set by .env (overrides this)");
  });
});

// M35 (B5). "Your data". The page asks; main does — the folder, the dialogs and the masking are
// main's (tests/settingsHandlers.test.ts). Here: what the page shows and exactly what it sends.
describe("Your data", () => {
  const dataSection = (): Element => host.querySelector('[aria-labelledby="h-data"]')!;

  it("shows where the data is, and opening it sends nothing but the request", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    expect(dataSection().textContent).toContain("C:\\Users\\me\\AppData\\Roaming\\voice-agent");
    await click(button("Open data folder"));
    expect(calls.find((c) => c[0] === "openDataFolder")).toEqual(["openDataFolder"]);
  });

  it("Export: the content box is OFF by default, its state is what is sent, and main's sentence is shown", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    const box = dataSection().querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(box.checked).toBe(false);
    await click(button("Export log…"));
    expect(calls.filter((c) => c[0] === "exportLog")).toEqual([["exportLog", false]]);
    expect(dataSection().textContent).toContain("Saved the log as voice-agent-log-20261120-1405.txt.");
    await click(box);
    await click(button("Export log…"));
    expect(calls.filter((c) => c[0] === "exportLog").at(-1)).toEqual(["exportLog", true]);
  });

  it("Delete asks main (which shows the native confirm) and shows its answer; the page confirms nothing itself", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await click(button("Delete all my data…"));
    expect(calls.filter((c) => c[0] === "deleteAll")).toEqual([["deleteAll"]]);
    expect(dataSection().textContent).toContain("Nothing was deleted.");
    expect(host.querySelector("dialog, [role=dialog], [role=alertdialog]")).toBeNull();
  });

  it("Clear history (M38c) asks main (which shows the native confirm) and shows its answer; the page confirms nothing itself", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await click(button("Clear history…"));
    expect(calls.filter((c) => c[0] === "clearHistory")).toEqual([["clearHistory"]]);
    expect(calls.filter((c) => c[0] === "deleteAll")).toEqual([]);
    expect(dataSection().textContent).toContain("History cleared.");
    expect(host.querySelector("dialog, [role=dialog], [role=alertdialog]")).toBeNull();
  });

  it("after a wipe: main's sentence at the top, kept even after a later reload clears it", async () => {
    const { bridge } = fakeBridge(payload({ firstRun: true, data: { folder: "C:\\x", wiped: "Your data was deleted." } }));
    await mount(bridge);
    expect(host.querySelector(".wiped")?.textContent).toBe("Your data was deleted.");
    bridge.setNext(payload({ firstRun: true, data: { folder: "C:\\x", wiped: null } }));
    await type("OPENAI_API_KEY", "sk-new");
    await click(button("Save"));
    expect(host.querySelector(".wiped")?.textContent).toBe("Your data was deleted.");
  });

  it("no wipe: no sentence", async () => {
    const { bridge } = fakeBridge(payload());
    await mount(bridge);
    expect(host.querySelector(".wiped")).toBeNull();
  });
});

// M35 (B7). The Voice section: it only asks and shows; main downloads, checks and installs.
describe("Voice (optional)", () => {
  const voiceSection = (): Element => host.querySelector('[aria-labelledby="h-voice"]')!;

  it("offers the download with its size, and sends nothing but the request", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    expect(voiceSection().textContent).toContain("Typing works without them.");
    bridge.voiceSteps.push({ state: "downloading", label: "the voice (ljspeech)", received: 0, total: 242_000_000 });
    await click(button("Download voice files (about 240 MB)"));
    expect(calls.filter((c) => c[0] === "voiceStart")).toEqual([["voiceStart"]]);
    expect(voiceSection().querySelector("progress")).not.toBeNull();
  });

  it("while downloading: a progress bar with x of y MB that moves as main reports, and Cancel", async () => {
    vi.useFakeTimers();
    try {
      const { bridge, calls } = fakeBridge(
        payload({ voice: { state: { state: "downloading", label: "the voice (ljspeech)", received: 10_000_000, total: 242_000_000 }, sizeLabel: "about 240 MB" } }),
      );
      bridge.voiceSteps.push({ state: "downloading", label: "the voice (ljspeech)", received: 121_000_000, total: 242_000_000 });
      await mount(bridge);
      expect(voiceSection().textContent).toContain("Downloading the voice (ljspeech): 10 MB of 242 MB");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });
      expect(calls.some((c) => c[0] === "voiceStatus")).toBe(true);
      expect((voiceSection().querySelector("progress") as HTMLProgressElement).value).toBe(121_000_000);
      expect(voiceSection().textContent).toContain("121 MB of 242 MB");
      await click(button("Cancel"));
      expect(voiceSection().textContent).toContain("Download cancelled. Nothing was installed.");
      expect(button("Retry")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a failure shows main's sentence and Retry", async () => {
    const sentence = "The download of the voice (ljspeech) didn't match its expected checksum, so it was deleted. Nothing was installed. Press Retry.";
    const { bridge, calls } = fakeBridge(payload({ voice: { state: { state: "failed", sentence, canRetry: true }, sizeLabel: "about 240 MB" } }));
    await mount(bridge);
    expect(voiceSection().textContent).toContain(sentence);
    await click(button("Retry"));
    expect(calls.some((c) => c[0] === "voiceStart")).toBe(true);
  });

  it("the VC++ runtime missing: the sentence, Microsoft's link by its fixed id, and Check again", async () => {
    const { bridge, calls } = fakeBridge(payload({ voice: { state: { state: "needs-vc-runtime", sentence: "…missing the Microsoft Visual C++ Redistributable (x64)…" }, sizeLabel: "about 240 MB" } }));
    await mount(bridge);
    await click(button("Get the Visual C++ Redistributable (Microsoft)"));
    expect(calls.find((c) => c[0] === "help")).toEqual(["help", "vc-redist"]);
    await click(button("Check again"));
    expect(voiceSection().textContent).toContain("Voice is ready. Restart to turn it on.");
  });

  it("installed: ready-to-restart with Restart, or simply on", async () => {
    const { bridge, calls } = fakeBridge(payload({ voice: { state: { state: "installed", restartToApply: true }, sizeLabel: "about 240 MB" } }));
    await mount(bridge);
    await click(button("Restart now"));
    expect(calls.some((c) => c[0] === "restart")).toBe(true);
    act(() => root.unmount());
    host.remove();
    const on = fakeBridge(payload({ voice: { state: { state: "installed", restartToApply: false }, sizeLabel: "about 240 MB" } }));
    await mount(on.bridge);
    expect(voiceSection().textContent).toContain("Voice is installed and on.");
    expect(button("Restart now")).toBeNull();
  });
});

// H-B2b-1: the four model and effort dropdowns were jargon to a new user.
describe("Advanced", () => {
  const advancedKeys = ["LLM_PLANNING_MODEL", "LLM_PLANNING_REASONING_EFFORT", "LLM_TASK_MODEL", "LLM_TASK_REASONING_EFFORT"];

  it("holds the four model and effort choices, closed by default; the API key stays outside it", async () => {
    const { bridge } = fakeBridge(payload());
    await mount(bridge);
    const panels = [...host.querySelectorAll("details.advanced")];
    expect(panels).toHaveLength(1);
    const panel = panels[0] as HTMLDetailsElement;
    expect(panel.open).toBe(false);
    expect(panel.querySelector("summary")?.textContent).toBe("Advanced");
    expect(panel.closest('[aria-labelledby="h-openai"]')).not.toBeNull();
    for (const key of advancedKeys) expect(panel.querySelector(`#f-${key}`), key).not.toBeNull();
    expect(panel.querySelectorAll("select")).toHaveLength(4);
    expect(panel.querySelector("#f-OPENAI_API_KEY")).toBeNull();
    expect(host.querySelector("#f-OPENAI_API_KEY")).not.toBeNull();
    // Nothing else lives outside the panel as a select in the OpenAI section.
    const openai = host.querySelector('[aria-labelledby="h-openai"]')!;
    expect([...openai.querySelectorAll("select")].every((select) => panel.contains(select))).toBe(true);
  });

  it("a choice made inside it is saved like any other", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await click(host.querySelector("details.advanced summary"));
    expect((host.querySelector("details.advanced") as HTMLDetailsElement).open).toBe(true);
    const select = host.querySelector("#f-LLM_TASK_MODEL") as HTMLSelectElement;
    await act(async () => {
      select.value = "gpt-5";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click(button("Save"));
    expect(calls.find((c) => c[0] === "save")).toEqual(["save", { LLM_TASK_MODEL: "gpt-5" }]);
  });
});

describe("Save", () => {
  it("sends only what changed — no untouched select, no empty secret box", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await type("LINEAR_TEAM", "Engineering");
    await type("OPENAI_API_KEY", "sk-new");
    await click(button("Save"));
    expect(calls.find((c) => c[0] === "save")).toEqual(["save", { LINEAR_TEAM: "Engineering", OPENAI_API_KEY: "sk-new" }]);
  });

  it("typing into a saved key's box and clearing it again does NOT remove the saved key", async () => {
    const { bridge, calls } = fakeBridge(
      payload({ view: view({ GITHUB_TOKEN: { secret: true, set: true, source: "settings" } }) }),
    );
    await mount(bridge);
    await type("GITHUB_TOKEN", "oops");
    await type("GITHUB_TOKEN", "");
    await type("GITHUB_OWNER", "octo");
    await click(button("Save"));
    expect(calls.find((c) => c[0] === "save")).toEqual(["save", { GITHUB_OWNER: "octo" }]);
  });

  it("Remove sends an empty value for that key", async () => {
    const { bridge, calls } = fakeBridge(
      payload({ view: view({ GITHUB_TOKEN: { secret: true, set: true, source: "settings" } }) }),
    );
    await mount(bridge);
    await click(input("GITHUB_TOKEN").parentElement?.querySelector("button") ?? null);
    expect(input("GITHUB_TOKEN").placeholder).toBe("Will be removed when you save");
    await click(button("Save"));
    expect(calls.find((c) => c[0] === "save")).toEqual(["save", { GITHUB_TOKEN: "" }]);
  });

  it("when the key was NOT saved: shows main's sentence and keeps what was typed", async () => {
    const sentence = "Your key was not saved: Windows refused to encrypt it. Nothing was changed. Try again, or restart the app and try again.";
    const { bridge } = fakeBridge(payload(), { ok: false, error: sentence });
    await mount(bridge);
    await type("OPENAI_API_KEY", "sk-keep-me");
    await click(button("Save"));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(sentence);
    expect(input("OPENAI_API_KEY").value).toBe("sk-keep-me");
  });

  it("offers Restart only in the installed app", async () => {
    const installed = fakeBridge(payload(), { ok: true, restart: "button" });
    await mount(installed.bridge);
    await type("LINEAR_TEAM", "Eng");
    await click(button("Save"));
    expect(host.textContent).toContain("Saved. Restart to apply.");
    await click(button("Restart now"));
    expect(installed.calls).toContainEqual(["restart"]);
    act(() => root.unmount());
    host.remove();

    const source = fakeBridge(payload({ packaged: false, canRestart: false }), { ok: true, restart: "manual" });
    await mount(source.bridge);
    await type("LINEAR_TEAM", "Eng");
    await click(button("Save"));
    expect(host.textContent).toContain("Saved. Restart the app to apply.");
    expect(button("Restart now")).toBeNull();
  });
});

// M35 follow-up: "Save and restart". It restarts only after a save that went through.
describe("Save and restart", () => {
  it("saves, then asks main to restart", async () => {
    const { bridge, calls } = fakeBridge(payload(), { ok: true, restart: "button" });
    await mount(bridge);
    await type("LINEAR_TEAM", "Eng");
    await click(button("Save and restart"));
    const order = calls.map((c) => c[0]).filter((name) => name === "save" || name === "restart");
    expect(order).toEqual(["save", "restart"]);
  });

  it("does NOT restart when the key was not saved — the sentence and the typed key stay", async () => {
    const sentence = "Your key was not saved: Windows refused to encrypt it. Nothing was changed. Try again, or restart the app and try again.";
    const { bridge, calls } = fakeBridge(payload(), { ok: false, error: sentence });
    await mount(bridge);
    await type("OPENAI_API_KEY", "sk-keep-me");
    await click(button("Save and restart"));
    expect(calls.some((c) => c[0] === "restart")).toBe(false);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(sentence);
    expect(input("OPENAI_API_KEY").value).toBe("sk-keep-me");
  });

  it("is not offered when this run cannot restart itself (the dev server)", async () => {
    const { bridge } = fakeBridge(payload({ canRestart: false }));
    await mount(bridge);
    expect(button("Save and restart")).toBeNull();
    expect(button("Save")).not.toBeNull();
  });

  it("is disabled until something has changed, like Save", async () => {
    const { bridge } = fakeBridge(payload());
    await mount(bridge);
    expect(button("Save and restart")?.disabled).toBe(true);
    await type("LINEAR_TEAM", "Eng");
    expect(button("Save and restart")?.disabled).toBe(false);
  });
});

describe("Test and help", () => {
  it("Test sends that section's boxes and shows the sentence; help sends an id, never a URL", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await type("OPENAI_API_KEY", "sk-try");
    const openai = host.querySelector('[aria-labelledby="h-openai"]');
    await click([...(openai?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Test") ?? null);
    const test = calls.find((c) => c[0] === "test");
    expect(test?.[1]).toBe("openai");
    expect((test?.[2] as Record<string, string>)["OPENAI_API_KEY"]).toBe("sk-try");
    expect(openai?.querySelector(".test-result")?.textContent).toBe("OpenAI accepted the key.");
    await click([...(openai?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Where do I get this?") ?? null);
    expect(calls).toContainEqual(["help", "openai-keys"]);
  });
});

// M35 (B3). The agent's Chrome section: the window only asks main to launch or check, and shows
// what main said. It never starts anything itself and never names a port or a path.
describe("the agent's Chrome", () => {
  const section = () => host.querySelector('[aria-labelledby="h-chrome"]');
  const sectionButton = (label: string) =>
    [...(section()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === label) ?? null;

  it("Launch asks main to launch, shows its sentence, and offers Restart when Gmail is not on yet", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await click(sectionButton("Launch Chrome for the agent"));
    expect(calls).toContainEqual(["chromeLaunch"]);
    expect(section()?.querySelector(".test-result")?.textContent).toMatch(/^Connected to the agent's Chrome\./);
    await click(sectionButton("Restart now"));
    expect(calls).toContainEqual(["restart"]);
  });

  it("a failed check shows its sentence and offers no restart", async () => {
    const sentence = "The agent's Chrome isn't open. Press Launch Chrome for the agent.";
    const { bridge, calls } = fakeBridge(payload(), undefined, { ok: false, sentence, restartToApply: false });
    await mount(bridge);
    await click(sectionButton("Check connection"));
    expect(calls).toContainEqual(["chromeCheck"]);
    expect(section()?.querySelector(".test-result")?.textContent).toBe(sentence);
    expect(sectionButton("Restart now")).toBeNull();
  });

  it("names the risk, and says when .env's CHROME_DEBUG_URL is used instead", async () => {
    const { bridge } = fakeBridge(payload({ chrome: { active: true, fromEnv: true, verified: false } }));
    await mount(bridge);
    expect(section()?.textContent).toContain("any program on this PC can control it");
    expect(section()?.textContent).toContain("CHROME_DEBUG_URL set: that Chrome is used instead");
  });
});
