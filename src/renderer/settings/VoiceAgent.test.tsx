// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { HistoryItem } from "../../core/history.ts";
import { HISTORY_PAGE_SIZE } from "../../core/historyPageSize.ts";
import { HISTORY_UNDO_MS } from "../../core/historySearch.ts";
import type { RoutineItem, RoutineReply } from "../../core/routines/page.ts";
import type { GoogleView } from "../../core/google/google.ts";
import type { SettingsTarget } from "../../core/notch/look.ts";
import type { FieldView } from "../../core/secrets.ts";
import { featureStatus, type SaveReply, type SettingsPayload } from "../../core/settingsForm.ts";
import { LIT_MS } from "./Card.tsx";
import { COPIED_MS, SEARCH_DEBOUNCE_MS } from "./pages/History.tsx";
import { REFRESH_MS } from "./pages/Routines.tsx";
import { DISCLOSURE } from "./disclosure.ts";
import { VoiceAgent } from "./VoiceAgent.tsx";

// M39g. The Voice Agent window's pages, against a fake bridge. The cases from M35-M38's one-page
// Settings window are here, each on the page it moved to and re-read for what changed: the Save
// footer is gone (each card saves itself), "Save and restart" became Save then the banner's
// "Restart now", and the clear and delete confirms are main's own window, not a native one. The
// real window, real IPC and real safeStorage are scripts/ask-recon/settings-window.ts.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SENTINEL = "sk-proj-TYPED-IN-THE-WINDOW-SENTINEL";

function view(overrides: Record<string, FieldView> = {}): Record<string, FieldView> {
  const secret = (set = false): FieldView => ({ secret: true, set, source: set ? "settings" : null });
  const plain = (value = "", source: FieldView["source"] = null): FieldView => ({ secret: false, value, source });
  return {
    OPENAI_API_KEY: secret(),
    SLACK_BOT_TOKEN: secret(),
    SLACK_WEBHOOK_URL: secret(),
    LINEAR_API_KEY: secret(),
    GITHUB_TOKEN: secret(),
    SLACK_WEBHOOK_CHANNEL: plain(),
    POINTING_ENABLED: plain(),
    LLM_PLANNING_MODEL: plain("gpt-6.1-terra", "default"),
    LLM_PLANNING_REASONING_EFFORT: plain("low", "default"),
    LLM_TASK_MODEL: plain("gpt-6.1-terra", "default"),
    LLM_TASK_REASONING_EFFORT: plain("low", "default"),
    LINEAR_TEAM: plain(),
    GITHUB_OWNER: plain(),
    GITHUB_REPO: plain(),
    ...overrides,
  };
}

const GOOGLE: GoogleView = { setup: "app", services: [{ id: "calendar", state: "none" }], waiting: null, last: null, restart: false };

function payload(overrides: Partial<SettingsPayload> = {}): SettingsPayload {
  return {
    view: view(),
    status: featureStatus({}, { google: GOOGLE, connectorStubs: [] }),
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
    startWithWindows: { on: true, canChange: true, note: null },
    chrome: { active: false, fromEnv: false, verified: false },
    browsers: { on: false, folder: "C:\\data\\browser\\extension", browsers: [] },
    google: GOOGLE,
    data: { folder: "C:\\Users\\me\\AppData\\Roaming\\voice-agent", wiped: null },
    voice: { state: { state: "not-installed" }, sizeLabel: "about 240 MB" },
    hotkeys: [
      { label: "Open the notch and listen", keys: "Ctrl+Shift+Space" },
      { label: "Dictate into any app", keys: null },
    ],
    hotkey: {
      current: { combo: "CommandOrControl+Shift+Space", label: "Ctrl+Shift+Space" },
      options: [{ combo: "CommandOrControl+Shift+Space", label: "Ctrl+Shift+Space" }],
      fromEnv: false,
      taken: null,
    },
    // The guided setup has its own file (Setup.test.tsx): here it is finished or skipped.
    setup: null,
    ...overrides,
  };
}

const NOW = new Date(2026, 11, 8, 15, 0).getTime();
const item = (id: string, minutesAgo: number, over: Partial<HistoryItem> = {}): HistoryItem => ({
  id,
  instruction: `instruction ${id}`,
  result: `answer ${id}`,
  state: "done",
  input: "typed",
  createdAt: NOW - minutesAgo * 60_000,
  followUp: false,
  recent: false,
  ...over,
});

function fakeBridge(
  initial: SettingsPayload,
  options: {
    saveReply?: SaveReply;
    chromeReply?: { ok: boolean; sentence: string; restartToApply: boolean };
    history?: HistoryItem[];
    target?: SettingsTarget | null;
    deleteReply?: { deleted: true } | { deleted: false; sentence: string };
    routines?: RoutineItem[];
    // What each of the page's buttons is answered.
    routineReply?: RoutineReply;
  } = {},
) {
  const calls: unknown[][] = [];
  let current = initial;
  let target = options.target ?? null;
  let navigateListener: (() => void) | null = null;
  // The history main would page: a plain filter here, the real search is tested in main.
  const history = [...(options.history ?? [])];
  const deletedRoutines = new Set<string>();
  const routineCall = (...call: unknown[]): Promise<RoutineReply> => {
    calls.push(call);
    return Promise.resolve(options.routineReply ?? { ok: true });
  };
  const bridge = {
    get: () => {
      calls.push(["get"]);
      return Promise.resolve(current);
    },
    save: (changes: Record<string, string>) => {
      calls.push(["save", changes]);
      return Promise.resolve(options.saveReply ?? { ok: true, restart: "button" });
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
    setSendWhileSpeaking: (on: boolean) => {
      calls.push(["setSendWhileSpeaking", on]);
      current = { ...current, sendWhileSpeaking: on };
      return Promise.resolve({ sendWhileSpeaking: on });
    },
    setPrivateDictation: (on: boolean) => {
      calls.push(["setPrivateDictation", on]);
      current = { ...current, privateDictation: on };
      return Promise.resolve({ privateDictation: on });
    },
    setTidyDictation: (on: boolean) => {
      calls.push(["setTidyDictation", on]);
      current = { ...current, tidyDictation: on };
      return Promise.resolve({ tidyDictation: on });
    },
    // As main's: what Windows then has. Here it refuses to turn on.
    setStartWithWindows: (on: boolean) => {
      calls.push(["setStartWithWindows", on]);
      return Promise.resolve({ on: false, canChange: true, note: on ? "Windows didn't save that." : null });
    },
    setCrashReports: (on: boolean) => {
      calls.push(["setCrashReports", on]);
      current = { ...current, crashReports: on };
      return Promise.resolve({ crashReports: on });
    },
    setHearMyNames: (on: boolean) => {
      calls.push(["setHearMyNames", on]);
      current = { ...current, hearMyNames: on };
      return Promise.resolve({ hearMyNames: on });
    },
    setVoiceMode: (mode: "realtime" | "local") => {
      calls.push(["setVoiceMode", mode]);
      current = { ...current, voiceMode: { ...current.voiceMode, mode } };
      return Promise.resolve({ mode });
    },
    google: () => Promise.resolve(GOOGLE),
    test: (section: string, typed: Record<string, string>) => {
      calls.push(["test", section, typed]);
      return Promise.resolve({ sentence: "OpenAI accepted the key." });
    },
    restart: (from?: { page: string; card?: string }) => {
      calls.push(["restart", from]);
      return Promise.resolve(
        current.canRestart
          ? { restarted: true as const }
          : { restarted: false as const, sentence: "Running under the dev server: stop npm run dev and start it again to apply." },
      );
    },
    help: (id: string) => {
      calls.push(["help", id]);
      return Promise.resolve(null);
    },
    chromeLaunch: () => {
      calls.push(["chromeLaunch"]);
      return Promise.resolve(
        options.chromeReply ?? {
          ok: true,
          sentence: "Connected to the agent's Chrome. Sign in to Gmail and Notion in that window. Restart to turn on Gmail and Notion.",
          restartToApply: true,
        },
      );
    },
    chromeCheck: () => {
      calls.push(["chromeCheck"]);
      return Promise.resolve(options.chromeReply ?? { ok: true, sentence: "Connected.", restartToApply: false });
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
    updates: () => Promise.resolve(current.updates),
    // M39g
    takeTarget: () => {
      calls.push(["takeTarget"]);
      const taken = target;
      target = null;
      return Promise.resolve(taken);
    },
    onNavigate: (callback: () => void) => {
      navigateListener = callback;
      return () => (navigateListener = null);
    },
    historyPage: (query: string, before?: number) => {
      calls.push(["historyPage", query, before]);
      const q = query.trim().toLowerCase();
      const page = history
        .filter((entry) => q === "" || entry.instruction.toLowerCase().includes(q))
        .filter((entry) => before === undefined || entry.createdAt < before)
        .slice(0, HISTORY_PAGE_SIZE);
      return Promise.resolve(page);
    },
    historyDelete: (id: string) => {
      calls.push(["historyDelete", id]);
      return Promise.resolve(options.deleteReply ?? { deleted: true });
    },
    historyUndo: (id: string) => {
      calls.push(["historyUndo", id]);
      return Promise.resolve({ restored: true });
    },
    historyCopy: (id: string) => {
      calls.push(["historyCopy", id]);
      return Promise.resolve({ copied: history.find((entry) => entry.id === id)?.result != null });
    },
    historyAskAgain: (id: string) => {
      calls.push(["historyAskAgain", id]);
      return Promise.resolve({ opened: true });
    },
    // Main hides a deleted routine from the list, and an Undo brings it back.
    routines: () => {
      calls.push(["routines"]);
      return Promise.resolve((options.routines ?? []).filter((routine) => !deletedRoutines.has(routine.id)));
    },
    routineRun: (id: string) => routineCall("routineRun", id),
    routinePause: (id: string, paused: boolean) => routineCall("routinePause", id, paused),
    routineEdit: (id: string, given: unknown) => routineCall("routineEdit", id, given),
    routineDelete: (id: string) => {
      if (options.routineReply?.ok !== false) deletedRoutines.add(id);
      return routineCall("routineDelete", id);
    },
    routineUndo: (id: string) => {
      calls.push(["routineUndo", id]);
      return Promise.resolve({ restored: deletedRoutines.delete(id) });
    },
    openLink: (url: string) => {
      calls.push(["openLink", url]);
      return Promise.resolve(null);
    },
    setNext: (next: SettingsPayload) => void (current = next),
    // Main's ping for a window already open.
    ping: (next: SettingsTarget) => {
      target = next;
      navigateListener?.();
    },
  };
  return { bridge, calls };
}

let host: HTMLDivElement | null = null;
let root: Root | null = null;

async function mount(bridge: unknown): Promise<void> {
  (window as unknown as { settings: unknown }).settings = bridge;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<VoiceAgent />));
  // The first history read, the target and the payload are all promises.
  await act(async () => undefined);
}

function unmount(): void {
  if (root !== null) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
}
afterEach(() => {
  unmount();
  vi.useRealTimers();
});

const page = (): HTMLElement => host!.querySelector(".pane") as HTMLElement;
const pageName = (): string | null => page().getAttribute("data-page");
const card = (id: string): HTMLElement => {
  const found = host!.querySelector(`[data-card="${id}"]`);
  if (found === null) throw new Error(`no card ${id}`);
  return found as HTMLElement;
};

const input = (key: string): HTMLInputElement => {
  const element = host!.querySelector(`#f-${key}`);
  if (!(element instanceof HTMLInputElement)) throw new Error(`no input for ${key}`);
  return element;
};

async function setValue(element: HTMLInputElement, text: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(element, text);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const type = (key: string, text: string): Promise<void> => setValue(input(key), text);

async function click(element: Element | null | undefined): Promise<void> {
  if (element === null || element === undefined) throw new Error("nothing to click");
  await act(async () => (element as HTMLElement).click());
}

const buttonIn = (scope: ParentNode, label: string): HTMLButtonElement | null =>
  [...scope.querySelectorAll("button")].find((b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label) ??
  null;
const button = (label: string): HTMLButtonElement | null => buttonIn(host!, label);

async function goTo(title: string): Promise<void> {
  await click([...host!.querySelectorAll(".sidebar .nav")].find((b) => b.textContent?.trim() === title));
}

async function openCard(id: string): Promise<void> {
  const head = card(id).querySelector(".card-head");
  if (head?.getAttribute("aria-expanded") !== "true") await click(head);
}

const everythingVisible = (): string =>
  host!.innerHTML + [...host!.querySelectorAll("input")].map((i) => i.value).join("|");

describe("the window", () => {
  it("has the six pages in the sidebar, in order, and opens on History", async () => {
    const { bridge } = fakeBridge(payload());
    await mount(bridge);
    expect([...host!.querySelectorAll(".sidebar .nav")].map((b) => b.textContent?.trim())).toEqual([
      "History",
      "Routines",
      "Accounts",
      "Voice and privacy",
      "Your data",
      "Status",
    ]);
    expect(pageName()).toBe("history");
    expect(host!.querySelector(".nav.on")?.getAttribute("aria-current")).toBe("page");
  });

  it("the top strip is the drag region, under Windows' own window buttons", async () => {
    const { bridge } = fakeBridge(payload());
    await mount(bridge);
    expect(host!.querySelector(".titlebar")).not.toBeNull();
  });
});

describe("first run", () => {
  it("opens on Accounts with the OpenAI card open, and shows the disclosure, verbatim", async () => {
    const { bridge } = fakeBridge(payload({ firstRun: true }));
    await mount(bridge);
    expect(pageName()).toBe("accounts");
    expect(page().querySelector("h1")?.textContent).toBe("Add your OpenAI key to start.");
    expect(host!.querySelector(".disclosure")?.textContent).toBe(DISCLOSURE);
    // M39g: the switches are on their own page now, so the sentence names it instead of "below".
    expect(DISCLOSURE).toBe(
      "Each request sends your instruction and the window title to OpenAI, and — unless you turn them off in Voice and privacy — your clipboard's text, a picture of the screen you're on, and the recording of what you say.",
    );
    expect(host!.querySelector("#f-OPENAI_API_KEY")).not.toBeNull();
  });

  it("is not shown once a key is set", async () => {
    const { bridge } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Accounts");
    expect(host!.querySelector(".disclosure")).toBeNull();
  });
});

// M39g. A "Set up" button names a page and a card; the window opens there, that card open and lit.
describe("deep links", () => {
  it("a target waiting at load: that page, that card open and lit, then unlit after LIT_MS", async () => {
    vi.useFakeTimers();
    const { bridge } = fakeBridge(payload(), { target: { page: "accounts", card: "slack" } });
    await mount(bridge);
    expect(pageName()).toBe("accounts");
    expect(card("slack").classList.contains("lit")).toBe(true);
    expect(card("slack").querySelector(".card-head")?.getAttribute("aria-expanded")).toBe("true");
    expect(card("linear").querySelector(".card-head")?.getAttribute("aria-expanded")).toBe("false");
    await act(async () => void vi.advanceTimersByTime(LIT_MS));
    expect(card("slack").classList.contains("lit")).toBe(false);
  });

  it("a window already open goes to the target main pings it with", async () => {
    const { bridge } = fakeBridge(payload());
    await mount(bridge);
    expect(pageName()).toBe("history");
    await act(async () => bridge.ping({ page: "voice-privacy", card: "pointing" }));
    await act(async () => undefined);
    expect(pageName()).toBe("voice-privacy");
    expect(card("pointing").classList.contains("lit")).toBe(true);
  });

  it("Status: 'Set up →' on a row that is not set takes you to its card; a set row has none", async () => {
    const status = featureStatus({ OPENAI_API_KEY: "sk-x" }, { google: GOOGLE, connectorStubs: [] });
    const { bridge } = fakeBridge(payload({ status }));
    await mount(bridge);
    await goTo("Status");
    const row = (label: string): Element =>
      [...page().querySelectorAll(".status li")].find((li) => li.querySelector(".status-label")?.textContent === label)!;
    expect(buttonIn(row("OpenAI"), "Set up →")).toBeNull();
    expect(buttonIn(row("Google Calendar"), "Set up →")).not.toBeNull();
    await click(buttonIn(row("Linear"), "Set up →"));
    expect(pageName()).toBe("accounts");
    expect(card("linear").classList.contains("lit")).toBe(true);
  });

  it("Status shows the hotkeys main was granted, and says so when one was not", async () => {
    const { bridge } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Status");
    // M42c: the notch's own is a choice now (Setup.test.tsx); dictation's is shown.
    const picker = page().querySelector<HTMLSelectElement>(".hotkeys select");
    expect(picker?.selectedOptions[0]?.textContent).toBe("Ctrl+Shift+Space");
    expect(page().querySelector(".hotkeys")?.textContent).toContain("None free");
  });
});

describe("Voice and privacy: the switches apply at once", () => {
  const toggle = (text: string): HTMLInputElement | null =>
    [...host!.querySelectorAll<HTMLLabelElement>(".toggle")].find((l) => l.textContent?.includes(text))?.querySelector("input") ??
    null;

  it("Include what I copied: on by default, its own call, no Save", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Voice and privacy");
    expect(toggle("Include what I copied")?.checked).toBe(true);
    await click(toggle("Include what I copied"));
    expect(calls).toContainEqual(["setClipboard", false]);
    expect(calls.some((c) => c[0] === "save")).toBe(false);
    expect(toggle("Include what I copied")?.checked).toBe(false);
  });

  it("Let it see my screen (M36): on by default, its own call, no Save", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Voice and privacy");
    expect(toggle("see my screen")?.checked).toBe(true);
    await click(toggle("see my screen"));
    expect(calls).toContainEqual(["setScreen", false]);
    expect(calls.some((c) => c[0] === "save" || c[0] === "setClipboard")).toBe(false);
    expect(toggle("see my screen")?.checked).toBe(false);
  });

  it("Send while I speak (M41c): on by default, its own call, no Save; it says a cancelled recording was sent", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Voice and privacy");
    expect(toggle("Send while I speak")?.checked).toBe(true);
    expect(host!.textContent).toContain("what you said has already reached OpenAI");
    await click(toggle("Send while I speak"));
    expect(calls).toContainEqual(["setSendWhileSpeaking", false]);
    expect(calls.some((c) => c[0] === "save" || c[0] === "setScreen" || c[0] === "setVoiceMode")).toBe(false);
    expect(toggle("Send while I speak")?.checked).toBe(false);
  });

  it("Private dictation (M41f): off by default, its own call, no Save; it says what goes to OpenAI", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Voice and privacy");
    expect(toggle("Private dictation")?.checked).toBe(false);
    expect(host!.textContent).toContain("what you dictate goes to OpenAI");
    await click(toggle("Private dictation"));
    expect(calls).toContainEqual(["setPrivateDictation", true]);
    expect(calls.some((c) => c[0] === "save" || c[0] === "setSendWhileSpeaking" || c[0] === "setVoiceMode")).toBe(false);
    expect(toggle("Private dictation")?.checked).toBe(true);
  });

  it("Tidy what I dictate (M41f): off by default, its own call, no Save; says words are never changed and what it costs", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Voice and privacy");
    expect(toggle("Tidy what I dictate")?.checked).toBe(false);
    expect(host!.textContent).toContain("Your words are never changed");
    expect(host!.textContent).toContain("adds about a second");
    await click(toggle("Tidy what I dictate"));
    expect(calls).toContainEqual(["setTidyDictation", true]);
    expect(calls.some((c) => c[0] === "save" || c[0] === "setPrivateDictation")).toBe(false);
    expect(toggle("Tidy what I dictate")?.checked).toBe(true);
  });

  it("Send crash reports (M42b): on by default, its own call, no Save; says what is sent and what never is", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Voice and privacy");
    expect(toggle("Send crash reports")?.checked).toBe(true);
    expect(host!.textContent).toContain("where in the app's code it happened");
    expect(host!.textContent).toContain("Never what you said, copied or have on screen");
    await click(toggle("Send crash reports"));
    expect(calls).toContainEqual(["setCrashReports", false]);
    expect(calls.some((c) => c[0] === "save")).toBe(false);
    expect(toggle("Send crash reports")?.checked).toBe(false);
  });

  it("Help it hear my names (M41e): off by default, its own call, no Save; names what is sent and what never is", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Voice and privacy");
    expect(toggle("Help it hear my names")?.checked).toBe(false);
    expect(host!.textContent).toContain("your Slack channels");
    expect(host!.textContent).toContain("Never what you copied, your screen or your history");
    await click(toggle("Help it hear my names"));
    expect(calls).toContainEqual(["setHearMyNames", true]);
    expect(calls.some((c) => c[0] === "save" || c[0] === "setTidyDictation")).toBe(false);
    expect(toggle("Help it hear my names")?.checked).toBe(true);
  });

  it("Tidy what I dictate is not shown with Private dictation on (nothing goes to OpenAI to tidy)", async () => {
    const { bridge } = fakeBridge(payload({ privateDictation: true }));
    await mount(bridge);
    await goTo("Voice and privacy");
    expect(toggle("Private dictation")?.checked).toBe(true);
    expect(toggle("Tidy what I dictate")).toBeNull();
  });

  it("Send while I speak is not shown when the voice is on this computer (nothing is sent to stream)", async () => {
    const { bridge } = fakeBridge(payload({ voiceMode: { mode: "local", unavailable: null } }));
    await mount(bridge);
    await goTo("Voice and privacy");
    expect(toggle("Send while I speak")).toBeNull();
    // Nor Private dictation: with the voice on this computer, dictation already stays here.
    expect(toggle("Private dictation")).toBeNull();
    expect(toggle("Tidy what I dictate")).toBeNull();
    expect(toggle("Help it hear my names")).toBeNull();
  });

  it("how it hears you (M37b): two choice cards saying where the recording goes; switches at once", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Voice and privacy");
    const choice = (text: string) => [...host!.querySelectorAll(".choice")].find((c) => c.textContent?.includes(text))!;
    expect(choice("your recording goes to OpenAI").getAttribute("aria-checked")).toBe("true");
    expect(choice("your recording stays on this PC").getAttribute("aria-checked")).toBe("false");
    await click(choice("your recording stays on this PC"));
    expect(calls).toContainEqual(["setVoiceMode", "local"]);
    expect(calls.some((c) => c[0] === "save" || c[0] === "setScreen" || c[0] === "setClipboard")).toBe(false);
    expect(choice("your recording stays on this PC").getAttribute("aria-checked")).toBe("true");
  });

  it("shows why Realtime cannot be used, when it cannot", async () => {
    const why = "OpenAI Realtime needs an OpenAI key, so every press is heard on this computer.";
    const { bridge } = fakeBridge(payload({ voiceMode: { mode: "realtime", unavailable: why } }));
    await mount(bridge);
    await goTo("Voice and privacy");
    expect(page().textContent).toContain(why);
  });

  it("Pointing moved here: its own card saves it, and the restart banner follows", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Voice and privacy");
    await click(input("POINTING_ENABLED"));
    await click(buttonIn(card("pointing"), "Save"));
    expect(calls.find((c) => c[0] === "save")).toEqual(["save", { POINTING_ENABLED: "1" }]);
    expect(host!.querySelector(".banner")?.textContent).toContain("Saved. Restart to apply.");
  });
});

describe("secrets", () => {
  it("a saved key is an empty box saying it is saved — never its value", async () => {
    const { bridge } = fakeBridge(payload({ view: view({ OPENAI_API_KEY: { secret: true, set: true, source: "settings" } }) }));
    await mount(bridge);
    await goTo("Accounts");
    await openCard("openai");
    expect(input("OPENAI_API_KEY").type).toBe("password");
    expect(input("OPENAI_API_KEY").value).toBe("");
    expect(input("OPENAI_API_KEY").placeholder).toBe("Saved — type to replace");
  });

  it("the eye shows what YOU typed, and hides it again", async () => {
    const { bridge } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Accounts");
    await openCard("openai");
    await type("OPENAI_API_KEY", "sk-mine");
    await click(buttonIn(card("openai"), "Show what you typed"));
    expect(input("OPENAI_API_KEY").type).toBe("text");
    await click(buttonIn(card("openai"), "Hide what you typed"));
    expect(input("OPENAI_API_KEY").type).toBe("password");
  });

  it("after a successful save, the typed key is gone from the page", async () => {
    const { bridge } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Accounts");
    await openCard("openai");
    await type("OPENAI_API_KEY", SENTINEL);
    expect(everythingVisible()).toContain(SENTINEL); // the precondition: it was on the page
    bridge.setNext(payload({ view: view({ OPENAI_API_KEY: { secret: true, set: true, source: "settings" } }) }));
    await click(buttonIn(card("openai"), "Save"));
    expect(everythingVisible()).not.toContain(SENTINEL);
  });

  it("shows 'Set by .env' where the value comes from .env", async () => {
    const { bridge } = fakeBridge(payload({ view: view({ LINEAR_API_KEY: { secret: true, set: true, source: "env" } }) }));
    await mount(bridge);
    await goTo("Accounts");
    await openCard("linear");
    expect(input("LINEAR_API_KEY").closest(".field")?.textContent).toContain(
      "Set by LINEAR_API_KEY in .env, which overrides this. Remove that line from .env and restart to use this.",
    );
    // It cannot change anything from source, so it cannot be typed into either.
    expect(input("LINEAR_API_KEY").disabled).toBe(true);
  });

  // M39 live 2.3 (Sejal, 2026-12-10): with POINTING_ENABLED=1 in .env she switched Pointing off,
  // and Pointing stayed on. The switch moved and saved; .env won, as core/config.ts says it does
  // from source. Now a switch .env holds cannot be flipped, and says which line holds it.
  it("a switch held by .env is disabled and names the line; the same switch from settings is enabled", async () => {
    const held = fakeBridge(payload({ view: view({ POINTING_ENABLED: { secret: false, value: "1", source: "env" } }) }));
    await mount(held.bridge);
    await goTo("Voice and privacy");
    expect(input("POINTING_ENABLED").checked).toBe(true);
    expect(input("POINTING_ENABLED").disabled).toBe(true);
    expect(input("POINTING_ENABLED").closest(".field")?.textContent).toContain("Set by POINTING_ENABLED in .env");
    await click(input("POINTING_ENABLED"));
    expect(input("POINTING_ENABLED").checked).toBe(true);
    expect(held.calls.some((c) => c[0] === "save")).toBe(false);
    unmount();

    const own = fakeBridge(payload({ view: view({ POINTING_ENABLED: { secret: false, value: "1", source: "settings" } }) }));
    await mount(own.bridge);
    await goTo("Voice and privacy");
    expect(input("POINTING_ENABLED").disabled).toBe(false);
    expect(input("POINTING_ENABLED").closest(".field")?.textContent).not.toContain(".env");
  });
});

// M39g: each card saves itself. Re-justified from M35's one Save: a card's Save must send THAT
// card's changes and no other card's, so the first case types into two cards.
describe("each card saves itself", () => {
  it("sends only this card's changes — not another card's, no untouched select, no empty secret box", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Accounts");
    await openCard("linear");
    await openCard("openai");
    await type("LINEAR_TEAM", "Engineering");
    await type("OPENAI_API_KEY", "sk-new");
    await click(buttonIn(card("linear"), "Save"));
    expect(calls.filter((c) => c[0] === "save")).toEqual([["save", { LINEAR_TEAM: "Engineering" }]]);
    await click(buttonIn(card("openai"), "Save"));
    expect(calls.filter((c) => c[0] === "save").at(-1)).toEqual(["save", { OPENAI_API_KEY: "sk-new" }]);
  });

  it("Save is disabled until that card has a change", async () => {
    const { bridge } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Accounts");
    await openCard("linear");
    expect(buttonIn(card("linear"), "Save")?.disabled).toBe(true);
    await type("LINEAR_TEAM", "Eng");
    expect(buttonIn(card("linear"), "Save")?.disabled).toBe(false);
  });

  it("typing into a saved key's box and clearing it again does NOT remove the saved key", async () => {
    const { bridge, calls } = fakeBridge(payload({ view: view({ GITHUB_TOKEN: { secret: true, set: true, source: "settings" } }) }));
    await mount(bridge);
    await goTo("Accounts");
    await openCard("github");
    await type("GITHUB_TOKEN", "oops");
    await type("GITHUB_TOKEN", "");
    await type("GITHUB_OWNER", "octo");
    await click(buttonIn(card("github"), "Save"));
    expect(calls.find((c) => c[0] === "save")).toEqual(["save", { GITHUB_OWNER: "octo" }]);
  });

  it("Remove sends an empty value for that key", async () => {
    const { bridge, calls } = fakeBridge(payload({ view: view({ GITHUB_TOKEN: { secret: true, set: true, source: "settings" } }) }));
    await mount(bridge);
    await goTo("Accounts");
    await openCard("github");
    await click(buttonIn(card("github"), "Remove"));
    expect(input("GITHUB_TOKEN").placeholder).toBe("Will be removed when you save");
    await click(buttonIn(card("github"), "Save"));
    expect(calls.find((c) => c[0] === "save")).toEqual(["save", { GITHUB_TOKEN: "" }]);
  });

  it("when the key was NOT saved: main's sentence in the card, what was typed kept, and NO restart offered", async () => {
    const sentence = "Your key was not saved: Windows refused to encrypt it. Nothing was changed. Try again, or restart the app and try again.";
    const { bridge, calls } = fakeBridge(payload(), { saveReply: { ok: false, error: sentence } });
    await mount(bridge);
    await goTo("Accounts");
    await openCard("openai");
    await type("OPENAI_API_KEY", "sk-keep-me");
    await click(buttonIn(card("openai"), "Save"));
    expect(card("openai").querySelector('[role="alert"]')?.textContent).toBe(sentence);
    expect(input("OPENAI_API_KEY").value).toBe("sk-keep-me");
    expect(host!.querySelector(".banner")).toBeNull();
    expect(button("Restart now")).toBeNull();
    expect(calls.some((c) => c[0] === "restart")).toBe(false);
  });

  it("the restart banner: Restart now in the installed app; words only under the dev server", async () => {
    const installed = fakeBridge(payload(), { saveReply: { ok: true, restart: "button" } });
    await mount(installed.bridge);
    await goTo("Accounts");
    await openCard("linear");
    await type("LINEAR_TEAM", "Eng");
    await click(buttonIn(card("linear"), "Save"));
    const banner = host!.querySelector(".banner")!;
    expect(banner.textContent).toContain("Saved. Restart to apply.");
    // One line; the button never wraps or shrinks (CSS: .banner nowrap, .nowrap no-shrink).
    expect(buttonIn(banner, "Restart now")?.classList.contains("nowrap")).toBe(true);
    await click(buttonIn(banner, "Restart now"));
    // M42 F3: the page it was on goes with it, and it says so at once.
    expect(installed.calls).toContainEqual(["restart", { page: "accounts" }]);
    expect(host!.querySelector(".banner")?.textContent).toBe("Restarting…");
    // A second press asks nothing more.
    expect(installed.calls.filter((c) => c[0] === "restart")).toHaveLength(1);
    unmount();

    const source = fakeBridge(payload({ packaged: false, canRestart: false }), { saveReply: { ok: true, restart: "manual" } });
    await mount(source.bridge);
    await goTo("Accounts");
    await openCard("linear");
    await type("LINEAR_TEAM", "Eng");
    await click(buttonIn(card("linear"), "Save"));
    expect(host!.querySelector(".banner")?.textContent).toContain("Saved. Restart the app to apply.");
    expect(button("Restart now")).toBeNull();
  });
});

// M39g. Slack's switch: one way's fields at a time; saving one way never sends the other's.
describe("Slack's Bot token / Webhook switch", () => {
  it("opens on the way in use, and switching shows the other way's fields", async () => {
    const { bridge } = fakeBridge(payload({ view: view({ SLACK_WEBHOOK_URL: { secret: true, set: true, source: "settings" } }) }));
    await mount(bridge);
    await goTo("Accounts");
    await openCard("slack");
    expect(host!.querySelector("#f-SLACK_WEBHOOK_URL")).not.toBeNull();
    expect(host!.querySelector("#f-SLACK_BOT_TOKEN")).toBeNull();
    await click(buttonIn(card("slack"), "Bot token"));
    expect(host!.querySelector("#f-SLACK_BOT_TOKEN")).not.toBeNull();
    expect(host!.querySelector("#f-SLACK_WEBHOOK_URL")).toBeNull();
  });

  it("a Remove pressed on the webhook, then a switch to the bot token and Save, does NOT clear the webhook", async () => {
    const { bridge, calls } = fakeBridge(payload({ view: view({ SLACK_WEBHOOK_URL: { secret: true, set: true, source: "settings" } }) }));
    await mount(bridge);
    await goTo("Accounts");
    await openCard("slack");
    await click(buttonIn(card("slack"), "Remove"));
    await type("SLACK_WEBHOOK_CHANNEL", "#social");
    await click(buttonIn(card("slack"), "Bot token"));
    await type("SLACK_BOT_TOKEN", "xoxb-new");
    await click(buttonIn(card("slack"), "Save"));
    expect(calls.find((c) => c[0] === "save")).toEqual(["save", { SLACK_BOT_TOKEN: "xoxb-new" }]);
  });
});

// H-B2b-1: the four model and effort dropdowns were jargon to a new user.
describe("Advanced", () => {
  const advancedKeys = ["LLM_PLANNING_MODEL", "LLM_PLANNING_REASONING_EFFORT", "LLM_TASK_MODEL", "LLM_TASK_REASONING_EFFORT"];

  it("holds the four model and effort choices, closed by default, in the OpenAI card; the API key stays outside it", async () => {
    const { bridge } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Accounts");
    await openCard("openai");
    const panels = [...host!.querySelectorAll("details.advanced")];
    expect(panels).toHaveLength(1);
    const panel = panels[0] as HTMLDetailsElement;
    expect(panel.open).toBe(false);
    expect(panel.querySelector("summary")?.textContent).toBe("Advanced");
    expect(card("openai").contains(panel)).toBe(true);
    for (const key of advancedKeys) expect(panel.querySelector(`#f-${key}`), key).not.toBeNull();
    expect(panel.querySelector("#f-OPENAI_API_KEY")).toBeNull();
    expect([...card("openai").querySelectorAll("select")].every((select) => panel.contains(select))).toBe(true);
  });

  it("a choice made inside it is saved by the card like any other", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Accounts");
    await openCard("openai");
    await click(host!.querySelector("details.advanced summary"));
    const select = host!.querySelector("#f-LLM_TASK_MODEL") as HTMLSelectElement;
    await act(async () => {
      select.value = "gpt-6.1-terra";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click(buttonIn(card("openai"), "Save"));
    expect(calls.find((c) => c[0] === "save")).toEqual(["save", { LLM_TASK_MODEL: "gpt-6.1-terra" }]);
  });
});

describe("Test and help", () => {
  it("Test sends that card's boxes and shows the sentence; help sends an id, never a URL", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Accounts");
    await openCard("openai");
    await type("OPENAI_API_KEY", "sk-try");
    await click(buttonIn(card("openai"), "Test"));
    const test = calls.find((c) => c[0] === "test");
    expect(test?.[1]).toBe("openai");
    expect((test?.[2] as Record<string, string>)["OPENAI_API_KEY"]).toBe("sk-try");
    expect(card("openai").querySelector(".test-result")?.textContent).toBe("OpenAI accepted the key.");
    await click(buttonIn(card("openai"), "Where do I get this?"));
    expect(calls).toContainEqual(["help", "openai-keys"]);
  });

  it("each card says Connected or Not set up, from main's status rows", async () => {
    const status = featureStatus({ OPENAI_API_KEY: "sk-x" }, { google: GOOGLE, connectorStubs: [] });
    const { bridge } = fakeBridge(payload({ status }));
    await mount(bridge);
    await goTo("Accounts");
    expect(card("openai").querySelector(".badge")?.textContent).toBe("Connected");
    expect(card("slack").querySelector(".badge")?.textContent).toBe("Not set up");
    expect(card("google").querySelector(".badge")?.textContent).toBe("Not set up");
  });
});

describe("the agent's Chrome", () => {
  it("Launch asks main to launch, shows its sentence, and offers Restart when Gmail is not on yet", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Accounts");
    await openCard("chrome");
    await click(buttonIn(card("chrome"), "Launch Chrome for the agent"));
    expect(calls).toContainEqual(["chromeLaunch"]);
    expect(card("chrome").querySelector(".test-result")?.textContent).toMatch(/^Connected to the agent's Chrome\./);
    await click(buttonIn(card("chrome"), "Restart now"));
    expect(calls).toContainEqual(["restart", { page: "accounts", card: "chrome" }]);
  });

  it("a failed check shows its sentence and offers no restart", async () => {
    const sentence = "The agent's Chrome isn't open. Press Launch Chrome for the agent.";
    const { bridge, calls } = fakeBridge(payload(), { chromeReply: { ok: false, sentence, restartToApply: false } });
    await mount(bridge);
    await goTo("Accounts");
    await openCard("chrome");
    await click(buttonIn(card("chrome"), "Check connection"));
    expect(calls).toContainEqual(["chromeCheck"]);
    expect(card("chrome").querySelector(".test-result")?.textContent).toBe(sentence);
    expect(buttonIn(card("chrome"), "Restart now")).toBeNull();
    expect(buttonIn(card("chrome"), "Stop")).toBeNull();
  });

  it("names the risk, and says when .env's CHROME_DEBUG_URL is used instead", async () => {
    const { bridge } = fakeBridge(payload({ chrome: { active: true, fromEnv: true, verified: false } }));
    await mount(bridge);
    await goTo("Accounts");
    await openCard("chrome");
    expect(card("chrome").textContent).toContain("any program on this PC can control it");
    expect(card("chrome").textContent).toContain("CHROME_DEBUG_URL set: that Chrome is used instead");
  });
});

// M35 (B5), M38c. The page asks; main does — the folder, the confirm windows and the masking are
// main's (tests/settingsHandlers.test.ts). M39g: the confirms are main's own window now, not a
// native box; the page still draws no dialog of its own.
describe("Your data", () => {
  it("shows where the data is, and opening it sends nothing but the request", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Your data");
    expect(card("folder").textContent).toContain("C:\\Users\\me\\AppData\\Roaming\\voice-agent");
    await click(button("Open data folder"));
    expect(calls.find((c) => c[0] === "openDataFolder")).toEqual(["openDataFolder"]);
  });

  it("Export: the content switch is OFF by default, its state is what is sent, and main's sentence is shown", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Your data");
    const box = card("export").querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(box.checked).toBe(false);
    await click(button("Export log…"));
    expect(calls.filter((c) => c[0] === "exportLog")).toEqual([["exportLog", false]]);
    expect(card("export").textContent).toContain("Saved the log as voice-agent-log-20261120-1405.txt.");
    await click(box);
    await click(button("Export log…"));
    expect(calls.filter((c) => c[0] === "exportLog").at(-1)).toEqual(["exportLog", true]);
  });

  it("Delete all is the only red card; it asks main and shows its answer; the page confirms nothing itself", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Your data");
    expect([...page().querySelectorAll(".card-danger")].map((el) => el.getAttribute("data-card"))).toEqual(["delete-all"]);
    await click(button("Delete all my data…"));
    expect(calls.filter((c) => c[0] === "deleteAll")).toEqual([["deleteAll"]]);
    expect(card("delete-all").textContent).toContain("Nothing was deleted.");
    expect(host!.querySelector("dialog, [role=dialog], [role=alertdialog]")).toBeNull();
  });

  it("Clear history asks main and shows its answer, and says what stays in the notch", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Your data");
    expect(card("clear-history").textContent).toContain("still waiting in the notch");
    await click(button("Clear history…"));
    expect(calls.filter((c) => c[0] === "clearHistory")).toEqual([["clearHistory"]]);
    expect(calls.filter((c) => c[0] === "deleteAll")).toEqual([]);
    expect(card("clear-history").textContent).toContain("History cleared.");
  });

  it("after a wipe: main's sentence at the top, kept even after a later reload clears it", async () => {
    const { bridge } = fakeBridge(payload({ firstRun: true, data: { folder: "C:\\x", wiped: "Your data was deleted." } }));
    await mount(bridge);
    expect(host!.querySelector(".wiped")?.textContent).toBe("Your data was deleted.");
    bridge.setNext(payload({ firstRun: true, data: { folder: "C:\\x", wiped: null } }));
    await type("OPENAI_API_KEY", "sk-new");
    await click(buttonIn(card("openai"), "Save"));
    expect(host!.querySelector(".wiped")?.textContent).toBe("Your data was deleted.");
  });

  it("no wipe: no sentence", async () => {
    const { bridge } = fakeBridge(payload());
    await mount(bridge);
    expect(host!.querySelector(".wiped")).toBeNull();
  });
});

describe("Voice files (optional)", () => {
  const voiceCard = (): HTMLElement => card("voice");

  it("offers the download with its size, and sends nothing but the request", async () => {
    const { bridge, calls } = fakeBridge(payload());
    await mount(bridge);
    await goTo("Voice and privacy");
    expect(voiceCard().textContent).toContain("Typing works without them.");
    bridge.voiceSteps.push({ state: "downloading", label: "the voice (ljspeech)", received: 0, total: 242_000_000 });
    await click(button("Download voice files (about 240 MB)"));
    expect(calls.filter((c) => c[0] === "voiceStart")).toEqual([["voiceStart"]]);
    expect(voiceCard().querySelector("progress")).not.toBeNull();
  });

  it("while downloading: a progress bar with x of y MB that moves as main reports, and Cancel", async () => {
    vi.useFakeTimers();
    const { bridge, calls } = fakeBridge(
      payload({
        voice: {
          state: { state: "downloading", label: "the voice (ljspeech)", received: 10_000_000, total: 242_000_000 },
          sizeLabel: "about 240 MB",
        },
      }),
    );
    bridge.voiceSteps.push({ state: "downloading", label: "the voice (ljspeech)", received: 121_000_000, total: 242_000_000 });
    await mount(bridge);
    await goTo("Voice and privacy");
    expect(voiceCard().textContent).toContain("Downloading the voice (ljspeech): 10 MB of 242 MB");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(calls.some((c) => c[0] === "voiceStatus")).toBe(true);
    expect((voiceCard().querySelector("progress") as HTMLProgressElement).value).toBe(121_000_000);
    await click(buttonIn(voiceCard(), "Cancel"));
    expect(voiceCard().textContent).toContain("Download cancelled. Nothing was installed.");
    expect(buttonIn(voiceCard(), "Retry")).not.toBeNull();
  });

  it("the VC++ runtime missing: the sentence, Microsoft's link by its fixed id, and Check again", async () => {
    const { bridge, calls } = fakeBridge(
      payload({ voice: { state: { state: "needs-vc-runtime", sentence: "…missing the Microsoft Visual C++ Redistributable (x64)…" }, sizeLabel: "about 240 MB" } }),
    );
    await mount(bridge);
    await goTo("Voice and privacy");
    await click(button("Get the Visual C++ Redistributable (Microsoft)"));
    expect(calls.find((c) => c[0] === "help")).toEqual(["help", "vc-redist"]);
    await click(button("Check again"));
    expect(voiceCard().textContent).toContain("Voice is ready. Restart to turn it on.");
  });

  it("installed: ready-to-restart with Restart, or simply on", async () => {
    const { bridge, calls } = fakeBridge(payload({ voice: { state: { state: "installed", restartToApply: true }, sizeLabel: "about 240 MB" } }));
    await mount(bridge);
    await goTo("Voice and privacy");
    await click(buttonIn(voiceCard(), "Restart now"));
    expect(calls).toContainEqual(["restart", { page: "voice-privacy", card: "voice" }]);
    expect(host!.querySelector(".banner")?.textContent).toBe("Restarting…");
    await click(buttonIn(voiceCard(), "Restart now"));
    expect(calls.filter((c) => c[0] === "restart")).toHaveLength(1);
    unmount();
    const on = fakeBridge(payload({ voice: { state: { state: "installed", restartToApply: false }, sizeLabel: "about 240 MB" } }));
    await mount(on.bridge);
    await goTo("Voice and privacy");
    expect(voiceCard().textContent).toContain("Voice is installed and on.");
    expect(buttonIn(voiceCard(), "Restart now")).toBeNull();
  });
});

// M39g. History, moved from the island (M38b's thread). Everything it sends names an entry by id.
describe("History", () => {
  const entries = (): string[] => [...page().querySelectorAll(".entry")].map((el) => el.getAttribute("data-id") ?? "");
  const entry = (id: string): HTMLElement => page().querySelector(`.entry[data-id="${id}"]`) as HTMLElement;
  const search = (): HTMLInputElement => page().querySelector('input[type="search"]') as HTMLInputElement;

  it("an empty state, and a different one for a search that finds nothing", async () => {
    vi.useFakeTimers();
    const { bridge } = fakeBridge(payload(), { history: [] });
    await mount(bridge);
    expect(page().querySelector(".empty")?.textContent).toBe("Nothing here yet. What you ask the notch appears here.");
    await setValue(search(), "zebra");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    });
    expect(page().querySelector(".empty")?.textContent).toBe("Nothing matches “zebra”.");
  });

  it("newest first, a heading per day; how it was asked, the tag, and main's follow-up mark", async () => {
    const { bridge } = fakeBridge(payload(), {
      history: [
        item("a", 5, { input: "spoken", followUp: true }),
        item("b", 30, { state: "cancelled", result: null }),
        item("c", 60 * 24 * 3, { state: "failed" }),
      ],
    });
    await mount(bridge);
    expect(entries()).toEqual(["a", "b", "c"]);
    expect(page().querySelectorAll(".day-heading")).toHaveLength(2);
    expect(entry("a").querySelector(".entry-input")?.textContent).toBe("said");
    expect(entry("a").querySelector(".followup")?.textContent).toBe("follow-ups can use this");
    expect(entry("b").querySelector(".tag")?.textContent).toBe("cancelled");
    expect(entry("b").querySelector(".entry-answer")).toBeNull();
    expect(entry("c").querySelector(".tag")?.textContent).toBe("didn't work");
    expect(entry("c").querySelector(".followup")).toBeNull();
  });

  it("an answer is clamped (three lines, fading), and a click opens and closes it", async () => {
    const { bridge } = fakeBridge(payload(), { history: [item("a", 5, { result: "line one\nline two\nline three\nline four" })] });
    await mount(bridge);
    const answer = (): Element => entry("a").querySelector(".entry-answer")!;
    expect(answer().classList.contains("clamped")).toBe(true);
    await click(answer());
    expect(answer().classList.contains("clamped")).toBe(false);
    await click(answer());
    expect(answer().classList.contains("clamped")).toBe(true);
  });

  it("the fade is drawn only when three lines cut something off: a short answer is shown plain", async () => {
    // jsdom lays nothing out, so the heights are stubbed: past 80 characters the text is taller
    // than three lines, as a real layout would make it. The look recon found every answer faded.
    const tall = (element: Element): boolean => (element.textContent ?? "").length > 80;
    const scroll = vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (this: Element) {
      return tall(this) ? 120 : 40;
    });
    const client = vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) {
      return tall(this) ? 63 : 40;
    });
    try {
      const { bridge } = fakeBridge(payload(), {
        history: [item("a", 5, { result: "Filed as https://github.com/octo/repo/issues/7" }), item("b", 6, { result: "word ".repeat(40) })],
      });
      await mount(bridge);
      const answer = (id: string): Element => entry(id).querySelector(".entry-answer")!;
      expect(answer("a").classList.contains("clamped")).toBe(true);
      expect(answer("a").classList.contains("cut")).toBe(false);
      expect(answer("b").classList.contains("cut")).toBe(true);
      await click(answer("b"));
      expect(answer("b").classList.contains("cut")).toBe(false);
      expect(answer("b").classList.contains("open")).toBe(true);
      await click(answer("b"));
      expect(answer("b").classList.contains("cut")).toBe(true);
    } finally {
      scroll.mockRestore();
      client.mockRestore();
    }
  });

  it("a link in an answer goes to main's check, and does not open the answer", async () => {
    const { bridge, calls } = fakeBridge(payload(), {
      history: [item("a", 5, { result: "Filed https://github.com/octo/repo/issues/7 for you." })],
    });
    await mount(bridge);
    await click(entry("a").querySelector("a"));
    expect(calls).toContainEqual(["openLink", "https://github.com/octo/repo/issues/7"]);
    expect(entry("a").querySelector(".entry-answer")?.classList.contains("clamped")).toBe(true);
  });

  it("the actions are icons with names: copy shows a green check for COPIED_MS; no copy without an answer", async () => {
    vi.useFakeTimers();
    const { bridge, calls } = fakeBridge(payload(), { history: [item("a", 5), item("b", 6, { result: null, state: "cancelled" })] });
    await mount(bridge);
    expect(buttonIn(entry("b"), "Copy the answer")).toBeNull();
    for (const label of ["Copy the answer", "Ask again", "Delete"]) {
      const action = buttonIn(entry("a"), label);
      expect(action, label).not.toBeNull();
      expect(action!.textContent?.trim(), label).toBe("");
    }
    await click(buttonIn(entry("a"), "Copy the answer"));
    expect(calls).toContainEqual(["historyCopy", "a"]);
    expect(buttonIn(entry("a"), "Copied")?.classList.contains("copied")).toBe(true);
    await act(async () => void vi.advanceTimersByTime(COPIED_MS));
    expect(buttonIn(entry("a"), "Copied")).toBeNull();
  });

  it("ask again sends the id; the page sends no text", async () => {
    const { bridge, calls } = fakeBridge(payload(), { history: [item("a", 5)] });
    await mount(bridge);
    await click(buttonIn(entry("a"), "Ask again"));
    expect(calls).toContainEqual(["historyAskAgain", "a"]);
  });

  it("delete: gone at once, Undo for HISTORY_UNDO_MS, and Undo reads the page again", async () => {
    vi.useFakeTimers();
    const { bridge, calls } = fakeBridge(payload(), { history: [item("a", 5), item("b", 6)] });
    await mount(bridge);
    await click(buttonIn(entry("a"), "Delete"));
    expect(calls).toContainEqual(["historyDelete", "a"]);
    expect(entries()).toEqual(["b"]);
    expect(page().querySelector(".toast")?.textContent).toContain("Deleted.");
    const reads = calls.filter((c) => c[0] === "historyPage").length;
    await click(buttonIn(page().querySelector(".toast")!, "Undo"));
    expect(calls).toContainEqual(["historyUndo", "a"]);
    expect(calls.filter((c) => c[0] === "historyPage").length).toBe(reads + 1);
    expect(entries()).toEqual(["a", "b"]);
    // And without Undo, the toast goes when the wait does.
    await click(buttonIn(entry("b"), "Delete"));
    await act(async () => void vi.advanceTimersByTime(HISTORY_UNDO_MS));
    expect(page().querySelector(".toast")).toBeNull();
  });

  it("a refused delete keeps the entry and shows main's sentence", async () => {
    const sentence = "That one is still running or still in the notch, so it can't be deleted yet.";
    const { bridge } = fakeBridge(payload(), { history: [item("a", 5)], deleteReply: { deleted: false, sentence } });
    await mount(bridge);
    await click(buttonIn(entry("a"), "Delete"));
    expect(entries()).toEqual(["a"]);
    expect(page().querySelector(".toast")?.textContent).toBe(sentence);
    expect(buttonIn(page().querySelector(".toast")!, "Undo")).toBeNull();
  });

  it("the search: what the box holds goes to main after a pause; Ctrl+F focuses it, Esc clears it", async () => {
    vi.useFakeTimers();
    const { bridge, calls } = fakeBridge(payload(), { history: [item("a", 5, { instruction: "email Sam" }), item("b", 6)] });
    await mount(bridge);
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true }));
    });
    expect(document.activeElement).toBe(search());
    await setValue(search(), "sam");
    expect(calls.filter((c) => c[0] === "historyPage").at(-1)).toEqual(["historyPage", "", undefined]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    });
    expect(calls.filter((c) => c[0] === "historyPage").at(-1)).toEqual(["historyPage", "sam", undefined]);
    expect(entries()).toEqual(["a"]);
    await act(async () => {
      search().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(search().value).toBe("");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    });
    expect(entries()).toEqual(["a", "b"]);
  });

  it("a full page offers older entries, read from before the oldest shown", async () => {
    const many = Array.from({ length: HISTORY_PAGE_SIZE + 3 }, (_, i) => item(`j${i}`, i + 1));
    const { bridge, calls } = fakeBridge(payload(), { history: many });
    await mount(bridge);
    expect(entries()).toHaveLength(HISTORY_PAGE_SIZE);
    await click(button("Show older"));
    expect(calls.filter((c) => c[0] === "historyPage").at(-1)).toEqual([
      "historyPage",
      "",
      many[HISTORY_PAGE_SIZE - 1]!.createdAt,
    ]);
    expect(entries()).toHaveLength(HISTORY_PAGE_SIZE + 3);
    expect(button("Show older")).toBeNull();
  });
});

// M47e.
describe("the Routines page", () => {
  const NEWS: RoutineItem = {
    id: "r1", what: "tell me the top AI news", schedule: "Every weekday at 9:00 AM", next: "tomorrow at 9:00 AM", asks: null, paused: false,
    last: { text: "Last run: today at 9:00 AM, done", needsYou: false }, 
    when: { repeat: "weekly", days: ["mon", "tue", "wed", "thu", "fri"], everyWeeks: 1, monthDay: null, monthWeek: null, date: null, times: ["09:00"] },
  };
  const POST: RoutineItem = {
    ...NEWS, id: "r2", what: "post good morning", next: null, asks: "Asks you before each Slack message", paused: true,
    last: { text: "Waiting for your yes in the notch", needsYou: true },
  };
  const row = (id: string): HTMLElement => host!.querySelector(`.routine[data-id="${id}"]`) as HTMLElement;
  const open = async (options: Parameters<typeof fakeBridge>[1] = { routines: [NEWS, POST] }) => {
    const world = fakeBridge(payload(), options);
    await mount(world.bridge);
    await goTo("Routines");
    await act(async () => undefined);
    return world;
  };

  it("lists each with its words, times and last run, and says which one needs her", async () => {
    await open();
    expect(pageName()).toBe("routines");
    expect(row("r1").textContent).toBe("tell me the top AI newsEvery weekday at 9:00 AM · Next: tomorrow at 9:00 AMLast run: today at 9:00 AM, done");
    expect(row("r2").textContent).toContain("Every weekday at 9:00 AM · Paused · Asks you before each Slack message");
    expect(row("r1").querySelector(".needs-you")).toBeNull();
    expect(row("r2").querySelector(".needs-you")?.textContent).toBe("Waiting for your yes in the notch");
  });

  it("with none, says so, and how to add one", async () => {
    await open({});
    expect(page().textContent).toContain("No routines yet.");
    expect(page().textContent).toContain("every weekday at 9, tell me the top AI news");
  });

  it("Start with Windows is ticked as Windows has it, and shows what Windows then has", async () => {
    const { calls } = await open();
    const box = (): HTMLInputElement => page().querySelector(".start-with-windows input") as HTMLInputElement;
    expect(page().querySelector(".start-with-windows")!.textContent).toBe(
      "Start Voice Agent with WindowsSo routines don’t miss their time. It starts quietly, with no window.",
    );
    expect(box().checked).toBe(true);
    await click(box());
    expect(box().checked).toBe(false);
    await click(box());
    expect(calls.filter(([name]) => name === "setStartWithWindows")).toEqual([["setStartWithWindows", false], ["setStartWithWindows", true]]);
    expect(box().checked).toBe(false);
    expect(page().querySelector(".env-note")?.textContent).toBe("Windows didn't save that.");
  });

  it("where it can't be changed, it is grey and says why", async () => {
    const world = fakeBridge(payload({ startWithWindows: { on: false, canChange: false, note: "Only the installed app." } }));
    await mount(world.bridge);
    await goTo("Routines");
    expect((page().querySelector(".start-with-windows input") as HTMLInputElement).disabled).toBe(true);
    expect(page().querySelector(".env-note")?.textContent).toBe("Only the installed app.");
  });

  it("Run now, Pause and Resume send the id; a refusal is shown", async () => {
    const { calls } = await open();
    await click(buttonIn(row("r1"), "Run now"));
    await click(buttonIn(row("r1"), "Pause"));
    await click(buttonIn(row("r2"), "Resume"));
    expect(calls.filter(([name]) => String(name).startsWith("routine") && name !== "routines")).toEqual([
      ["routineRun", "r1"],
      ["routinePause", "r1", true],
      ["routinePause", "r2", false],
    ]);
    unmount();
    await open({ routines: [NEWS], routineReply: { ok: false, sentence: "That routine is running now." } });
    await click(buttonIn(row("r1"), "Run now"));
    expect(host!.querySelector(".toast")?.textContent).toBe("That routine is running now.");
  });

  it("reads the list again by itself, and stops when she leaves the page", async () => {
    vi.useFakeTimers();
    const { calls } = await open();
    const reads = (): number => calls.filter(([name]) => name === "routines").length;
    const before = reads();
    await act(async () => void (await vi.advanceTimersByTimeAsync(REFRESH_MS * 2)));
    expect(reads()).toBe(before + 2);
    await goTo("Status");
    await act(async () => void (await vi.advanceTimersByTimeAsync(REFRESH_MS * 2)));
    expect(reads()).toBe(before + 2);
  });

  it("Delete takes it off the list and offers Undo, which brings it back", async () => {
    const { calls } = await open();
    await click(buttonIn(row("r1"), "Delete"));
    expect(row("r1")).toBeNull();
    await click(button("Undo"));
    expect(calls).toContainEqual(["routineUndo", "r1"]);
    expect(row("r1")).not.toBeNull();
    expect(button("Undo")).toBeNull();
  });

  it("an edit sends the words, days and time, and what is typed survives the list refreshing", async () => {
    vi.useFakeTimers();
    const { calls } = await open();
    await click(buttonIn(row("r1"), "Edit"));
    const [what, time] = [row("r1").querySelector("input[type=text]"), row("r1").querySelector("input[type=time]")] as HTMLInputElement[];
    expect([what!.value, time!.value]).toEqual(["tell me the top AI news", "09:00"]);
    await setValue(what!, "tell me the weather");
    await setValue(time!, "07:30");
    await click(buttonIn(row("r1"), "Monday"));
    await click(buttonIn(row("r1"), "Sunday"));
    await act(async () => void (await vi.advanceTimersByTimeAsync(REFRESH_MS)));
    await click(buttonIn(row("r1"), "Save"));
    expect(calls).toContainEqual(["routineEdit", "r1", { what: "tell me the weather", when: { ...NEWS.when, days: ["tue", "wed", "thu", "fri", "sun"], times: ["07:30"] } }]);
    expect(row("r1").querySelector("form")).toBeNull();
  });

  it("an edit can make it monthly, once, or several times a day; each shows only its own fields", async () => {
    const { calls } = await open();
    const pick = async (label: string, value: string): Promise<void> => {
      const field = row("r1").querySelector(`select[aria-label="${label}"]`) as HTMLSelectElement;
      await act(async () => {
        field.value = value;
        field.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };
    const shown = (): string[] => [...row("r1").querySelectorAll("select, [role=group], input")].map((field) => field.getAttribute("aria-label") ?? "What").slice(1);
    const save = async (): Promise<unknown> => {
      await click(buttonIn(row("r1"), "Save"));
      return (calls.filter(([name]) => name === "routineEdit").at(-1)![2] as { when: unknown }).when;
    };
    await click(buttonIn(row("r1"), "Edit"));
    expect(shown()).toEqual(["Repeats", "Days", "Time"]);
    await click(buttonIn(row("r1"), "Add a time"));
    await click(buttonIn(row("r1"), "Add a time"));
    await click(buttonIn(row("r1"), "Remove 10:00"));
    await pick("Repeats", "2");
    expect(await save()).toEqual({ ...NEWS.when, everyWeeks: 2, times: ["09:00", "11:00"] });

    await click(buttonIn(row("r1"), "Edit"));
    await pick("Repeats", "monthly");
    expect(shown()).toEqual(["Repeats", "Day of the month", "Time"]);
    await pick("Day of the month", "nth 1");
    expect(shown()).toEqual(["Repeats", "Day of the month", "Weekday", "Time"]);
    await pick("Weekday", "fri");
    expect(await save()).toEqual({ ...NEWS.when, repeat: "monthly", days: ["fri"], monthWeek: 1 });

    await click(buttonIn(row("r1"), "Edit"));
    await pick("Repeats", "once");
    expect(shown()).toEqual(["Repeats", "Date", "Time"]);
    // No date yet.
    expect(buttonIn(row("r1"), "Save")!.disabled).toBe(true);
    await setValue(row("r1").querySelector("input[type=date]") as HTMLInputElement, "2027-01-03");
    expect(await save()).toEqual({ ...NEWS.when, repeat: "once", date: "2027-01-03" });
  });

  it("a once-only one that has run says it is finished", async () => {
    await open({ routines: [{ ...NEWS, next: null }] });
    expect(row("r1").textContent).toContain("Every weekday at 9:00 AM · Finished");
  });

  it("a refused edit says why and keeps the fields; no days can't be saved; Cancel sends nothing", async () => {
    const { calls } = await open({ routines: [NEWS], routineReply: { ok: false, sentence: "A routine can't read your email." } });
    await click(buttonIn(row("r1"), "Edit"));
    await setValue(row("r1").querySelector("input[type=text]") as HTMLInputElement, "read my email");
    await click(buttonIn(row("r1"), "Save"));
    expect(row("r1").querySelector("[role=alert]")?.textContent).toBe("A routine can't read your email.");
    expect((row("r1").querySelector("input[type=text]") as HTMLInputElement).value).toBe("read my email");
    for (const day of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]) await click(buttonIn(row("r1"), day));
    expect(buttonIn(row("r1"), "Save")!.disabled).toBe(true);
    const sent = calls.filter(([name]) => name === "routineEdit").length;
    await click(buttonIn(row("r1"), "Cancel"));
    expect(calls.filter(([name]) => name === "routineEdit")).toHaveLength(sent);
    expect(row("r1").textContent).toContain("tell me the top AI news");
  });
});
