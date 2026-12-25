// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { HistoryItem } from "../../core/history.ts";
import type { HotkeyChoice } from "../../core/hotkeyLabel.ts";
import type { SettingsTarget } from "../../core/notch/look.ts";
import { featureStatus, type SettingsPayload, type SetupKeyReply } from "../../core/settingsForm.ts";
import { METER_EVERY_MS } from "../audio/micMeter.ts";
import { DISCLOSURE } from "./disclosure.ts";
import { QUIET_AFTER_MS, TRY_POLL_MS } from "./pages/Setup.tsx";
import { VoiceAgent } from "./VoiceAgent.tsx";

// M42c. The guided setup, the hotkey choice and Quit, in the Voice Agent window, against a fake bridge and
// a fake microphone. The real microphone and the real restart are looked at in the built app.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = "sk-proj-TYPED-IN-SETUP-SENTINEL";
const HOTKEY: HotkeyChoice = {
  current: { combo: "Alt+Space", label: "Alt+Space" },
  options: [
    { combo: "Alt+Space", label: "Alt+Space" },
    { combo: "CommandOrControl+Shift+Space", label: "Ctrl+Shift+Space" },
  ],
  fromEnv: false,
  taken: null,
};

function payload(overrides: Partial<SettingsPayload> = {}): SettingsPayload {
  return {
    view: {},
    status: featureStatus({}, { google: { services: [] }, connectorStubs: [] }),
    firstRun: false,
    spend: { usd: 0.42, unpriced: 0, since: null, limit: null, reached: false },
    updates: { version: "1.0.0-beta.1", state: { kind: "current" as const }, sentence: "It's up to date." },
    packaged: true,
    canRestart: true,
    includeClipboard: true,
    seeScreen: true,
    voiceMode: { mode: "realtime", unavailable: null },
    sendWhileSpeaking: true,
    privateDictation: false,
    tidyDictation: false,
    hearMyNames: false,
    crashReports: true,
    startWithWindows: { on: false, canChange: true, note: null },
    chrome: { active: false, fromEnv: false, verified: false },
    browsers: { on: false, folder: "C:\\data\\browser\\extension", browsers: [] },
    google: { setup: "app", services: [{ id: "calendar", state: "none" }], waiting: null, last: null, restart: false },
    data: { folder: "C:\\x", wiped: null },
    voice: { state: { state: "not-installed" }, sizeLabel: "about 240 MB" },
    hotkeys: [{ label: "Open the notch and listen", keys: "Alt+Space" }],
    hotkey: HOTKEY,
    setup: null,
    ...overrides,
  };
}

function fakeBridge(initial: SettingsPayload) {
  const calls: unknown[][] = [];
  const said = {
    key: { saved: true, restart: "now" } as SetupKeyReply | null,
    hotkey: { ok: true, sentence: null as string | null },
    quit: { quitting: true } as { quitting: true } | { quitting: false; sentence: string },
    history: [] as HistoryItem[],
    target: null as SettingsTarget | null,
  };
  let current = initial;
  let onPing: (() => void) | null = null;
  const record = <T,>(name: string, reply: () => T) => (...args: unknown[]): Promise<T> => {
    calls.push([name, ...args]);
    return Promise.resolve(reply());
  };
  const bridge = {
    get: () => Promise.resolve(current),
    updates: () => Promise.resolve(current.updates),
    google: () => Promise.resolve(current.google),
    takeTarget: () => {
      const taken = said.target;
      said.target = null;
      return Promise.resolve(taken);
    },
    onNavigate: (callback: () => void) => {
      onPing = callback;
      return () => (onPing = null);
    },
    historyPage: () => Promise.resolve(said.history),
    setupKey: record("setupKey", () => said.key),
    setupStep: record("setupStep", () => null),
    help: record("help", () => null),
    quit: record("quit", () => said.quit),
    setHotkey: (combo: string) => {
      calls.push(["setHotkey", combo]);
      if (said.hotkey.ok) {
        const chosen = HOTKEY.options.find((option) => option.combo === combo)!;
        current = { ...current, hotkey: { ...current.hotkey, current: chosen } };
      }
      return Promise.resolve({ ...said.hotkey, hotkey: current.hotkey });
    },
    setScreen: (on: boolean) => {
      calls.push(["setScreen", on]);
      return Promise.resolve({ seeScreen: on });
    },
    setCrashReports: (on: boolean) => {
      calls.push(["setCrashReports", on]);
      return Promise.resolve({ crashReports: on });
    },
  };
  return { bridge, calls, said, ping: () => onPing?.() };
}

// Opening takes time, as Windows' does, so a step can be left before it has opened. `loud` is what the
// microphone hears; `fails` is the DOMException name getUserMedia rejects with.
const mic = { loud: 0, fails: null as string | null, opened: 0, live: 0, openMs: 20 };
function installMicrophone(): void {
  Object.assign(mic, { loud: 0, fails: null, opened: 0, live: 0, openMs: 20 });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: async () => {
        await new Promise((done) => setTimeout(done, mic.openMs));
        if (mic.fails !== null) throw new DOMException("the browser's own words", mic.fails);
        mic.opened += 1;
        mic.live += 1;
        const track = { label: "Default - Microphone Array", stop: () => void (mic.live -= 1) };
        return { getTracks: () => [track], getAudioTracks: () => [track] };
      },
    },
  });
  vi.stubGlobal(
    "AudioContext",
    class {
      createAnalyser() {
        return { fftSize: 0, getFloatTimeDomainData: (frame: Float32Array) => void frame.fill(mic.loud) };
      }
      createMediaStreamSource() {
        return { connect: () => undefined };
      }
      close() {
        return Promise.resolve();
      }
    },
  );
}

let host: HTMLDivElement | null = null;
let root: Root | null = null;
async function mount(bridge: unknown): Promise<void> {
  (window as unknown as { settings: unknown }).settings = bridge;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<VoiceAgent />));
  await act(async () => undefined);
}
const unmount = (): void => {
  if (root !== null) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
};
beforeEach(() => {
  vi.useFakeTimers();
  installMicrophone();
});
afterEach(() => {
  unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const text = (): string => host!.textContent ?? "";
const h1 = (): string => host!.querySelector("h1")?.textContent ?? "";
const pageName = (): string | null => host!.querySelector(".pane")!.getAttribute("data-page");
const button = (label: string): HTMLButtonElement | undefined =>
  [...host!.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
async function press(label: string): Promise<void> {
  const found = button(label);
  if (found === undefined) throw new Error(`no button "${label}"`);
  await act(async () => found.click());
}
async function pass(ms: number): Promise<void> {
  await act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
}
async function setValue(element: HTMLInputElement | HTMLSelectElement, value: string): Promise<void> {
  const proto = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
}
const keyBox = (): HTMLInputElement => host!.querySelector("#setup-key")!;

describe("the guided setup", () => {
  it("a new person sees the key step, with the disclosure, and no way to the other pages but skipping", async () => {
    const { bridge, calls } = fakeBridge(payload({ firstRun: true, setup: "key" }));
    await mount(bridge);
    expect(h1()).toBe("Add your OpenAI key");
    expect(host!.querySelector(".disclosure")?.textContent).toBe(DISCLOSURE);
    expect([...host!.querySelectorAll(".setup-steps li")].map((li) => li.textContent)).toEqual(["1OpenAI key", "2Microphone", "3Try it", "4Privacy"]);
    expect(host!.querySelector(".nav")).toBeNull();
    expect(mic.opened).toBe(0);
    await press("Skip setup");
    expect(calls).toEqual([["setupStep", "done"]]);
    expect(pageName()).toBe("accounts");
    expect(h1()).toBe("Add your OpenAI key to start.");
  });

  it("no setup step: the window opens on History as before", async () => {
    await mount(fakeBridge(payload()).bridge);
    expect(pageName()).toBe("history");
  });

  it("the notch's 'Open settings' leaves the key step up; any other card opens as asked", async () => {
    const { bridge, said, ping } = fakeBridge(payload({ firstRun: true, setup: "key" }));
    await mount(bridge);
    await setValue(keyBox(), KEY);
    said.target = { page: "accounts", card: "openai" };
    await act(async () => ping());
    expect(pageName()).toBe("setup");
    expect(keyBox().value).toBe(KEY);
    said.target = { page: "accounts", card: "slack" };
    await act(async () => ping());
    expect(pageName()).toBe("accounts");
  });
});

describe("the key step", () => {
  it("links go by id; the key is sent once, checked, and then it says it is restarting", async () => {
    const { bridge, calls } = fakeBridge(payload({ firstRun: true, setup: "key" }));
    await mount(bridge);
    await press("1. Create a key");
    await press("2. Add credit");
    expect(button("Check and continue")!.disabled).toBe(true);
    await setValue(keyBox(), KEY);
    expect(keyBox().type).toBe("password");
    await press("Check and continue");
    expect(calls).toEqual([["help", "openai-keys"], ["help", "openai-billing"], ["setupKey", KEY, false]]);
    expect(text()).toContain("Saved. Restarting…");
    expect(button("Check and continue")!.disabled).toBe(true);
  });

  it("a rejected key: the sentence, and no way to save it anyway", async () => {
    const { bridge, said } = fakeBridge(payload({ firstRun: true, setup: "key" }));
    said.key = { saved: false, sentence: "OpenAI rejected that key.", canSaveAnyway: false };
    await mount(bridge);
    await setValue(keyBox(), KEY);
    await press("Check and continue");
    expect(host!.querySelector('[role="alert"]')?.textContent).toBe("OpenAI rejected that key.");
    expect(button("Save it anyway")).toBeUndefined();
    expect(h1()).toBe("Add your OpenAI key");
  });

  it("one that couldn't be checked can be saved anyway", async () => {
    const { bridge, calls, said } = fakeBridge(payload({ firstRun: true, setup: "key" }));
    said.key = { saved: false, sentence: "I couldn't reach OpenAI.", canSaveAnyway: true };
    await mount(bridge);
    await setValue(keyBox(), KEY);
    await press("Check and continue");
    said.key = { saved: true, restart: "manual" };
    await press("Save it anyway");
    expect(calls.at(-1)).toEqual(["setupKey", KEY, true]);
    expect(text()).toContain("start it again");
  });
});

describe("the microphone step", () => {
  it("says it hears you once there is a voice, not in a quiet room", async () => {
    await mount(fakeBridge(payload({ setup: "microphone" })).bridge);
    mic.loud = 0.002;
    await pass(mic.openMs + 20 * METER_EVERY_MS);
    expect(host!.querySelector(".mic-name")?.textContent).toBe("Microphone Array");
    expect(text()).not.toContain("It hears you.");
    mic.loud = 0.08;
    await pass(6 * METER_EVERY_MS);
    expect(text()).toContain("It hears you.");
  });

  it("silence: says so after a while, with Windows' sound settings", async () => {
    const { bridge, calls } = fakeBridge(payload({ setup: "microphone" }));
    await mount(bridge);
    await pass(QUIET_AFTER_MS - 100);
    expect(text()).not.toContain("I can't hear anything yet.");
    await pass(200);
    expect(text()).toContain("I can't hear anything yet.");
    await press("Open sound settings");
    expect(calls).toEqual([["help", "sound-input"]]);
  });

  it("blocked by Windows: says where to turn it on, and tries again", async () => {
    mic.fails = "NotAllowedError";
    const { bridge, calls } = fakeBridge(payload({ setup: "microphone" }));
    await mount(bridge);
    await pass(mic.openMs);
    expect(host!.querySelector('[role="alert"]')?.textContent).toContain("Windows is blocking the microphone.");
    expect(text()).not.toContain("the browser's own words");
    await press("Open microphone settings");
    expect(calls).toEqual([["help", "microphone-privacy"]]);
    mic.fails = null;
    await press("Try again");
    await pass(mic.openMs);
    expect(host!.querySelector('[role="alert"]')).toBeNull();
    expect(mic.live).toBe(1);
  });

  it.each([
    ["NotFoundError", "No microphone was found."],
    ["NotReadableError", "Another program may be using it."],
  ])("%s", async (name, sentence) => {
    mic.fails = name;
    await mount(fakeBridge(payload({ setup: "microphone" })).bridge);
    await pass(mic.openMs);
    expect(text()).toContain(sentence);
    expect(button("Open microphone settings")).toBeUndefined();
    expect(button("Continue")).toBeDefined();
  });

  it("the microphone is let go on the next step, when the window is minimised, and when left before it opened", async () => {
    const { bridge } = fakeBridge(payload({ setup: "microphone" }));
    await mount(bridge);
    await pass(mic.openMs);
    expect(mic.live).toBe(1);
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(mic.live).toBe(0);
    hidden.mockReturnValue(false);
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    await pass(mic.openMs);
    expect(mic.live).toBe(1);
    await press("Continue");
    expect(mic.live).toBe(0);
    hidden.mockRestore();

    await press("Back");
    expect(h1()).toBe("Check your microphone");
    await press("Continue");
    await pass(mic.openMs * 3);
    expect(mic.opened).toBe(3);
    expect(mic.live).toBe(0);
  });
});

describe("the try step", () => {
  const item = (createdAt: number, over: Partial<HistoryItem> = {}): HistoryItem => ({
    id: String(createdAt), instruction: "what time is it", result: "It's 2:51 PM.", state: "done", input: "spoken", createdAt, followUp: false, recent: true, ...over,
  } as HistoryItem);

  it("names the hotkey this PC granted, and shows the answer to what is asked now, not before", async () => {
    const { bridge, said } = fakeBridge(payload({ setup: "try", hotkey: { ...HOTKEY, current: { combo: "CommandOrControl+Shift+Space", label: "Ctrl+Shift+Space" } } }));
    said.history = [item(Date.now() - 1, { result: "an old answer" })];
    await mount(bridge);
    expect(host!.querySelector(".setup-say kbd")?.textContent).toBe("Ctrl+Shift+Space");
    await pass(TRY_POLL_MS * 2);
    expect(text()).not.toContain("an old answer");
    said.history = [item(Date.now()), ...said.history];
    await pass(TRY_POLL_MS);
    expect(host!.querySelector(".setup-answer")?.textContent).toContain("It's 2:51 PM.");
    expect(text()).toContain("It works.");
  });

  it("an instruction that failed shows its sentence, and doesn't say it works", async () => {
    const { bridge, said } = fakeBridge(payload({ setup: "try" }));
    await mount(bridge);
    said.history = [item(Date.now(), { state: "failed", result: "OpenAI says the account has no credit." })];
    await pass(TRY_POLL_MS);
    expect(text()).toContain("OpenAI says the account has no credit.");
    expect(text()).not.toContain("It works.");
  });
});

describe("the privacy step", () => {
  it("has both switches, and Finish ends the setup", async () => {
    const { bridge, calls } = fakeBridge(payload({ setup: "privacy" }));
    await mount(bridge);
    const [screen, crashes] = [...host!.querySelectorAll<HTMLInputElement>('input[role="switch"]')];
    await act(async () => screen!.click());
    await act(async () => crashes!.click());
    expect(button("Skip setup")).toBeUndefined();
    await press("Finish");
    expect(calls).toEqual([["setScreen", false], ["setCrashReports", false], ["setupStep", "done"]]);
    expect(pageName()).toBe("history");
  });
});

describe("Status", () => {
  async function status(over: Partial<SettingsPayload> = {}) {
    const fake = fakeBridge(payload(over));
    await mount(fake.bridge);
    await press("Status");
    return fake;
  }
  const picker = (): HTMLSelectElement => host!.querySelector(".hotkeys select")!;

  it("changes the hotkey at once, and shows the new one", async () => {
    const { calls } = await status();
    expect(picker().value).toBe("Alt+Space");
    await setValue(picker(), "CommandOrControl+Shift+Space");
    expect(calls).toEqual([["setHotkey", "CommandOrControl+Shift+Space"]]);
    expect(picker().value).toBe("CommandOrControl+Shift+Space");
  });

  it("refused: main's sentence, and the picker goes back to the one that works", async () => {
    const { said } = await status();
    said.hotkey = { ok: false, sentence: "Another program is using Ctrl+Shift+Space. Your hotkey is still Alt+Space." };
    await setValue(picker(), "CommandOrControl+Shift+Space");
    expect(text()).toContain("Your hotkey is still Alt+Space.");
    expect(picker().value).toBe("Alt+Space");
  });

  it("says when the chosen one was taken at the start; set in .env it can't be changed here", async () => {
    await status({ hotkey: { ...HOTKEY, taken: "Alt+Shift+Space" } });
    expect(text()).toContain("Another program was using Alt+Shift+Space when Voice Agent started, so it's using Alt+Space.");
    unmount();
    await status({ hotkey: { ...HOTKEY, fromEnv: true } });
    expect(picker()).toBeNull();
    expect(text()).toContain("Set by HOTKEY in .env");
  });

  it("opens the setup again: at the microphone, or at the key when there is none", async () => {
    const { calls } = await status();
    await press("Open setup again");
    expect(h1()).toBe("Check your microphone");
    expect(calls).toEqual([["setupStep", "microphone"]]);
    unmount();
    await status({ firstRun: true });
    await press("Open setup again");
    expect(h1()).toBe("Add your OpenAI key");
  });

  it("Quit quits; with something still running it asks once more", async () => {
    const { calls, said } = await status();
    said.quit = { quitting: false, sentence: "Something is still running, and quitting stops it." };
    await press("Quit Voice Agent");
    expect(text()).toContain("Something is still running");
    await press("Keep it running");
    await press("Quit Voice Agent");
    await press("Quit anyway");
    expect(calls).toEqual([["quit", false], ["quit", false], ["quit", true]]);
  });
});
