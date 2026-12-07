// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { CommandBar, flattenNewlines } from "./CommandBar.tsx";

// The bar's text box, in a real DOM (jsdom): a textarea that WRAPS, and every flow that reads
// or writes it — an instruction capture, a question's answer, the resets.
//
// It replaced a single-line <input> after a live run in which a long instruction scrolled
// sideways out of view and the user could not read back what had been run.
//
// WHAT THIS CANNOT SHOW: that the text actually wraps, or how tall the box gets. jsdom does no
// layout (every scrollHeight is 0). That is scripts/bar-wrap-recon.cjs, against a real window.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A stand-in for the preload bridge: every `on…` hands back an unsubscribe and remembers its
// callback so a test can fire it as main would; every outgoing call is recorded.
function fakeApi() {
  const sent: string[] = [];
  // M38b: the thread's reads, kept apart from `sent` (the bar reads once as it mounts).
  const historyReads: (number | undefined)[] = [];
  const handlers = new Map<string, (...args: never[]) => void>();
  const on =
    (name: string) =>
    (callback: (...args: never[]) => void): (() => void) => {
      handlers.set(name, callback);
      return () => handlers.delete(name);
    };
  const api = {
    onShow: on("show"),
    onEcho: on("echo"),
    onStatus: on("status"),
    onReset: on("reset"),
    onAsk: on("ask"),
    onFocusInput: on("focus"),
    onVoiceStart: on("voiceStart"),
    onVoiceStop: on("voiceStop"),
    onVoiceCancel: on("voiceCancel"),
    onVoiceState: on("voiceState"),
    onThinking: on("thinking"),
    onCaption: on("caption"),
    onSpeak: on("speak"),
    onStopSpeaking: on("stopSpeaking"),
    onChime: on("chime"),
    onChimeStop: on("chimeStop"),
    submit: (text: string) => void sent.push(`submit:${JSON.stringify(text)}`),
    close: () => void sent.push("close"),
    openSettings: () => void sent.push("openSettings"),
    reportHeight: (height: number) => void sent.push(`height:${height}`),
    // Never answers: these tests count reads; what the thread draws is HistoryThread.test.tsx's.
    historyPage: (before?: number) => (historyReads.push(before), new Promise<never>(() => undefined)),
    notifyTyping: () => void sent.push("typing"),
    openResultLink: () => undefined,
    voiceStarted: () => undefined,
    sendAudio: () => undefined,
    speechEnded: () => undefined,
  };
  const fire = (name: string, ...args: unknown[]): void => {
    const handler = handlers.get(name) as ((...a: unknown[]) => void) | undefined;
    if (handler === undefined) throw new Error(`nothing is listening for ${name}`);
    act(() => handler(...args));
  };
  return { api, sent, fire, historyReads };
}

let host: HTMLDivElement;
let root: Root;
let bridge: ReturnType<typeof fakeApi>;

beforeEach(() => {
  bridge = fakeApi();
  (window as unknown as { api: unknown }).api = bridge.api;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(<CommandBar />));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const box = (): HTMLTextAreaElement => {
  const element = host.querySelector(".command-input");
  if (!(element instanceof HTMLTextAreaElement)) throw new Error("the bar's box is not a textarea");
  return element;
};

// Put text in the box the way the browser does for typing or a paste: set the DOM value, then
// an `input` event. React's controlled value is only updated by the component's own onChange.
function enter(text: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  act(() => {
    setter?.call(box(), text);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function press(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  act(() => {
    box().dispatchEvent(event);
  });
  return event;
}

describe("the bar's text box", () => {
  it("is a TEXTAREA, one row to start with — not a single-line input", () => {
    expect(host.querySelector("input")).toBeNull();
    expect(box().tagName).toBe("TEXTAREA");
    expect(box().rows).toBe(1);
    // The class the stylesheet and the ask-recon scripts find it by is unchanged.
    expect(box().classList.contains("command-input")).toBe(true);
  });

  it("holds a long instruction whole", () => {
    const long = "create an issue on github for body format and send these notes to fun channel";
    enter(long);
    expect(box().value).toBe(long);
  });

  it("ENTER submits what is in the box, trimmed, and types no newline", () => {
    enter("  summarize this  ");
    const event = press("Enter");
    expect(bridge.sent).toContain('submit:"summarize this"');
    expect(event.defaultPrevented).toBe(true);
    expect(box().value).not.toContain("\n");
  });

  it("SHIFT+ENTER does nothing: no submit, and no newline", () => {
    enter("summarize this");
    const event = press("Enter", { shiftKey: true });
    expect(bridge.sent.filter((entry) => entry.startsWith("submit"))).toEqual([]);
    expect(event.defaultPrevented).toBe(true);
    expect(box().value).toBe("summarize this");
  });

  it("Enter on an empty box submits nothing (there is nothing to run, and nothing is being dictated)", () => {
    press("Enter");
    expect(bridge.sent).toEqual([]);
  });

  it("a PASTED NEWLINE is flattened to a space, so what is submitted is one line", () => {
    enter("file this bug\nand tell the team\r\n\r\nplease");
    expect(box().value).toBe("file this bug and tell the team please");
    press("Enter");
    expect(bridge.sent).toContain('submit:"file this bug and tell the team please"');
  });

  it("flattenNewlines: every kind of line break, runs of them, and the spaces around them", () => {
    expect(flattenNewlines("a\nb")).toBe("a b");
    expect(flattenNewlines("a\r\nb")).toBe("a b");
    expect(flattenNewlines("a \n\n\n b")).toBe("a b");
    expect(flattenNewlines("no breaks here")).toBe("no breaks here");
    expect(flattenNewlines("a\nb")).not.toMatch(/[\r\n]/);
  });

  it("typing tells main once, on the first character, not on every key", () => {
    enter("s");
    enter("su");
    enter("sum");
    expect(bridge.sent.filter((entry) => entry === "typing")).toEqual(["typing"]);
  });

  it("Escape still closes", () => {
    press("Escape");
    expect(bridge.sent).toEqual(["close"]);
  });
});

describe("the flows that read and write the box still work", () => {
  it("INSTRUCTION CAPTURE: opening the bar clears the box and what is typed next is what is submitted", () => {
    enter("something left over");
    bridge.fire("show");
    expect(box().value).toBe("");
    enter("open my dashboard");
    press("Enter");
    expect(bridge.sent.filter((entry) => entry.startsWith("submit"))).toEqual(['submit:"open my dashboard"']);
  });

  // M34 (E2). M33's rows 672 and 674 logged "remember the team is social" for what Sejal says she
  // typed with a "#". The box is not where it goes missing: typed one key at a time, as a keyboard
  // delivers it, with the microphone idle and with it recording (the bar opens listening), the
  // "#" is in the box and in what is submitted.
  it.each(["idle", "recording"])(
    "INSTRUCTION CAPTURE keeps a '#': 'remember the team is #social', typed key by key (microphone %s)",
    (voice) => {
      bridge.fire("show");
      if (voice === "recording") bridge.fire("voiceState", "recording");
      const typed = "remember the team is #social";
      for (let end = 1; end <= typed.length; end += 1) enter(typed.slice(0, end));
      expect(box().value).toBe(typed);
      press("Enter");
      expect(bridge.sent.filter((entry) => entry.startsWith("submit"))).toEqual([`submit:${JSON.stringify(typed)}`]);
    },
  );

  it("QUESTION REPLY: the question appears, the box starts empty, and Enter sends the ANSWER", () => {
    enter("a half-typed instruction");
    bridge.fire("ask", "Which channel is the bugs channel?");
    expect(host.querySelector(".command-question")?.textContent).toBe("Which channel is the bugs channel?");
    // A half-typed instruction must not become the answer.
    expect(box().value).toBe("");
    expect(box().placeholder).toContain("type your answer");

    const before = bridge.sent.length;
    enter("#bugs");
    press("Enter");
    // Only the answer went out. Answering a question is not "I started typing instead of
    // speaking", so no typing signal accompanies it.
    expect(bridge.sent.slice(before)).toEqual(['submit:"#bugs"']);
  });

  it("QUESTION REPLY: an EMPTY answer is still an answer, and is sent", () => {
    bridge.fire("ask", "Anything to add?");
    press("Enter");
    expect(bridge.sent).toEqual(['submit:""']);
  });

  it("QUESTION REPLY: Shift+Enter does not answer", () => {
    bridge.fire("ask", "Which channel?");
    enter("#bugs");
    press("Enter", { shiftKey: true });
    expect(bridge.sent.filter((entry) => entry.startsWith("submit"))).toEqual([]);
  });

  it("when the question is taken down the box is emptied, so a sent answer is not the next instruction", () => {
    bridge.fire("ask", "Which channel?");
    enter("#bugs");
    bridge.fire("ask", null);
    expect(host.querySelector(".command-question")).toBeNull();
    expect(box().value).toBe("");
    expect(box().placeholder).toContain("ask me anything");
  });

  it("RESET (the bar was hidden) clears the box", () => {
    enter("never mind");
    bridge.fire("reset");
    expect(box().value).toBe("");
  });

  it("DICTATION: with the microphone live, Enter on an EMPTY box submits (it means 'stop talking, run it')", () => {
    bridge.fire("voiceState", "recording");
    press("Enter");
    expect(bridge.sent).toEqual(['submit:""']);
  });

  it("DICTATION DISPLAY: what was heard is shown in its own line, in full, and the box stays empty", () => {
    const heard = "create an issue on github for body format and send these notes to fun channel";
    bridge.fire("voiceState", "idle", heard);
    expect(host.querySelector(".voice-heard")?.textContent).toBe(`heard: “${heard}”`);
    expect(box().value).toBe("");
  });

  it("FOCUS after a background job's dialog: the box takes focus, the text is unchanged, the caret is at the END and nothing is selected", async () => {
    enter("remind me to call");
    // Where the caret might have been left: mid-text, or with a selection.
    act(() => box().setSelectionRange(3, 9));
    act(() => box().blur());
    expect(document.activeElement).not.toBe(box());

    bridge.fire("focus");
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    });

    expect(document.activeElement).toBe(box());
    expect(box().value).toBe("remind me to call");
    expect([box().selectionStart, box().selectionEnd]).toEqual([17, 17]);
    // And the next keystroke lands after the text rather than replacing anything.
    enter(`${box().value} mum`);
    expect(box().value).toBe("remind me to call mum");
  });

  it("FOCUS: the focus request from main does not clear a half-typed answer", () => {
    bridge.fire("ask", "Which channel?");
    enter("#bu");
    bridge.fire("focus");
    expect(box().value).toBe("#bu");
  });

  it("STATUS: a null takes the line down, and leaves the typed text alone", () => {
    enter("hello to all channels");
    bridge.fire("status", "There's a confirmation waiting — answer it on screen.");
    expect(host.querySelector(".command-status")?.textContent).toBe("There's a confirmation waiting — answer it on screen.");
    bridge.fire("status", null);
    expect(host.querySelector(".command-status")).toBeNull();
    expect(box().value).toBe("hello to all channels");
  });

  it("the refusal's second paragraph is drawn in the result area as its own line of text", () => {
    const refusal = "I tried to decide more than one thing in a single step.\n\nWhat I heard: “do two things”";
    bridge.fire("echo", refusal);
    expect(host.querySelector(".command-echo")?.textContent).toContain("What I heard: “do two things”");
  });
});

// M35. The gear opens Settings — one message, carrying nothing — and leaves the box alone.
// (M36 fix: a capture under way is ended in main, src/main/settingsGear.ts, not here. This test
// types first, which already stops a capture, so it says nothing about a listening bar.)
describe("the settings gear", () => {
  it("asks main to open Settings and does nothing else", () => {
    enter("half-typed");
    const gear = host.querySelector(".settings-gear");
    expect(gear?.getAttribute("aria-label")).toBe("Settings");
    act(() => (gear as HTMLButtonElement).click());
    expect(bridge.sent).toEqual(["typing", "openSettings"]);
    expect(box().value).toBe("half-typed");
  });
});

// B7b. The keys moved out of the placeholder (where they wrapped onto a second line) into a hint
// line under the box. It must say the right keys for what the box is for, and get out of the way
// of anything the bar has to show below the box.
describe("the key hint (B7b)", () => {
  const hint = (): string | null => host.querySelector(".bar-hint")?.textContent ?? null;

  it("says how to run and cancel when the bar opens empty", () => {
    expect(hint()).toBe("enter to run · esc to cancel");
  });

  it("says how to ANSWER while a question is up", () => {
    bridge.fire("ask", "Which channel?");
    expect(hint()).toBe("enter to answer · esc to cancel");
  });

  it.each([
    ["listening", () => bridge.fire("voiceState", "recording")],
    ["thinking", () => bridge.fire("thinking", true)],
    ["a narration", () => bridge.fire("status", "Opening the reply box…")],
    ["a result", () => bridge.fire("echo", "Sent.")],
  ])("is gone while the bar shows %s", (_label, show) => {
    act(() => show());
    expect(hint()).toBeNull();
  });
});

describe("the caption (M37b)", () => {
  const caption = (): string | null => host.querySelector(".command-caption")?.textContent ?? null;

  it("shows the sentence being spoken, follows it, and goes when the voice stops", () => {
    bridge.fire("echo", "The capital of France is Paris. It sits on the Seine.");
    expect(caption()).toBeNull();

    bridge.fire("caption", "The capital of France is Paris.");
    expect(caption()).toBe("The capital of France is Paris.");
    bridge.fire("caption", "It sits on the Seine.");
    expect(caption()).toBe("It sits on the Seine.");

    bridge.fire("caption", null);
    expect(caption()).toBeNull();
    // The result stays: the caption is extra, never a replacement.
    expect(host.querySelector(".command-echo")?.textContent).toContain("Paris");
  });

  // Sejal's live H1 (2026-12-06): a one-sentence answer was shown twice while it was spoken.
  it("is not drawn when it is the whole result again (a one-sentence answer)", () => {
    bridge.fire("echo", "The capital of Maharashtra is Mumbai.");
    bridge.fire("caption", "The capital of Maharashtra is Mumbai.");

    expect(caption()).toBeNull();
    // Precondition: the result itself is there, once.
    expect(host.querySelector(".command-echo")?.textContent).toBe("The capital of Maharashtra is Mumbai.");
  });

  it("the same, when the result's spacing differs from the sentence spoken", () => {
    bridge.fire("echo", "The capital of India\nis New Delhi. ");
    bridge.fire("caption", "The capital of India is New Delhi.");
    expect(caption()).toBeNull();
  });

  it("is still drawn when the result says more than the sentence (a longer answer)", () => {
    bridge.fire("echo", "The capital of India is New Delhi. It is the seat of the government.");
    bridge.fire("caption", "The capital of India is New Delhi.");
    expect(caption()).toBe("The capital of India is New Delhi.");
  });

  it("is cleared when the bar opens again or is reset, even if the stop never arrived", () => {
    bridge.fire("caption", "Still talking.");
    bridge.fire("show");
    expect(caption()).toBeNull();

    bridge.fire("caption", "Still talking.");
    bridge.fire("reset");
    expect(caption()).toBeNull();
  });
});

describe("the history thread (M38b)", () => {
  it("is read when the bar opens", () => {
    const before = bridge.historyReads.length;
    bridge.fire("show");
    expect(bridge.historyReads.length).toBe(before + 1);
    expect(bridge.historyReads.at(-1)).toBeUndefined();
  });

  it("a NEW typed instruction takes the last answer off the result line and reads the thread again", () => {
    bridge.fire("echo", "The capital of France is Paris.");
    const before = bridge.historyReads.length;
    enter("and Spain?");
    press("Enter");
    expect(bridge.sent).toContain('submit:"and Spain?"');
    expect(host.querySelector(".command-echo")).toBeNull();
    expect(bridge.historyReads.length).toBe(before + 1);
  });

  it("a question's ANSWER does neither: it belongs to the turn still running", () => {
    bridge.fire("echo", "Drafted.");
    bridge.fire("ask", "Which channel?");
    const before = bridge.historyReads.length;
    enter("bugs");
    press("Enter");
    expect(bridge.sent).toContain('submit:"bugs"');
    expect(bridge.historyReads.length).toBe(before);
  });

  it("a spoken instruction starting reads it again too", () => {
    const before = bridge.historyReads.length;
    bridge.fire("voiceStart");
    expect(bridge.historyReads.length).toBe(before + 1);
  });
});

// M38 F3 (live box 3.4). The island takes the next typed instruction, so the one just answered
// should not have to be deleted by hand: when its answer arrives it is selected, and the next
// keystroke replaces it. Never when the box changed after Enter: that text is the user's next line.
describe("the next instruction in the open island (M38 F3)", () => {
  // Sejal, 2026-12-07: the first version SELECTED the answered line, and the blue selection "doesn't
  // look good". Now it is drawn grey with nothing selected, and the first key that types replaces
  // it. jsdom runs no key's default action, so what is pinned here is the decision: the class, that
  // nothing is selected while it waits, and that a typing key selects it all at that keystroke (so
  // the browser's own default replaces it). scripts/history-recon.cjs presses a real key in the
  // real page and reads the box back.
  const selected = (): string => box().value.slice(box().selectionStart, box().selectionEnd);
  const grey = (): boolean => box().classList.contains("answered");
  function answeredLine(): void {
    enter("what time is it?");
    press("Enter");
    act(() => box().setSelectionRange(box().value.length, box().value.length));
    bridge.fire("echo", "It's 2:51 PM.");
  }

  it("when the answer arrives, the instruction it answers turns grey, and NOTHING is selected", () => {
    enter("what time is it?");
    press("Enter");
    expect(grey()).toBe(false);
    act(() => box().setSelectionRange(box().value.length, box().value.length));
    bridge.fire("echo", "It's 2:51 PM.");
    expect(grey()).toBe(true);
    expect(selected()).toBe("");
    expect(box().value).toBe("what time is it?");
  });

  it.each([
    ["a letter", "w", {}],
    ["Backspace", "Backspace", {}],
    ["Delete", "Delete", {}],
    ["a paste", "v", { ctrlKey: true }],
  ])("%s selects it all at that keystroke (the key's default replaces it), and it is no longer grey", (_name, key, init) => {
    answeredLine();
    press(key, init);
    expect(selected()).toBe("what time is it?");
    expect(grey()).toBe(false);
  });

  it.each([
    ["an arrow key", "ArrowLeft", {}],
    ["Home", "Home", {}],
    ["Ctrl+A", "a", { ctrlKey: true }],
  ])("%s means editing it: nothing is selected for replacing, and it turns ordinary text", (_name, key, init) => {
    answeredLine();
    press(key, init);
    expect(selected()).toBe("");
    expect(grey()).toBe(false);
    expect(box().value).toBe("what time is it?");
  });

  it("a modifier pressed alone (Shift) changes nothing: still grey, still waiting", () => {
    answeredLine();
    press("Shift", { shiftKey: true });
    expect(grey()).toBe(true);
    expect(selected()).toBe("");
  });

  it("a click into the box means editing it: it turns ordinary text and is kept", () => {
    answeredLine();
    act(() => {
      box().dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(grey()).toBe(false);
    expect(box().value).toBe("what time is it?");
  });

  it("NOT when the box was changed after Enter: what was typed meanwhile is left alone, not grey", () => {
    enter("what time is it?");
    press("Enter");
    enter("what time is it? and the d");
    bridge.fire("echo", "It's 2:51 PM.");
    expect(grey()).toBe(false);
    press("x");
    expect(selected()).toBe("");
  });

  it("only the FIRST answer marks it: once edited, a later echo of the same run leaves it alone", () => {
    enter("summarize this");
    press("Enter");
    bridge.fire("echo", "Step 1 done.");
    press("ArrowLeft");
    bridge.fire("echo", "Step 2 done.");
    expect(grey()).toBe(false);
  });

  // No test for a spoken instruction or a question's answer: in both the box is empty when the
  // answer arrives, so "nothing marked" holds whatever the rule is (the select-version's two such
  // tests passed the unconditional-select mutation, and were removed).

  it("the bar opening again forgets it, and a question clears it", () => {
    answeredLine();
    bridge.fire("show");
    expect(grey()).toBe(false);
    enter("what time is it?");
    bridge.fire("echo", "It's 2:51 PM.");
    expect(grey()).toBe(false);
    answeredLine();
    bridge.fire("ask", "Which channel?");
    expect(grey()).toBe(false);
  });

  it("the second instruction is sent, and the first answer leaves the result line", () => {
    enter("what time is it?");
    press("Enter");
    bridge.fire("echo", "It's 2:51 PM.");
    enter("what's the date?");
    press("Enter");
    expect(bridge.sent.filter((line) => line.startsWith("submit:"))).toEqual([
      'submit:"what time is it?"',
      'submit:"what\'s the date?"',
    ]);
    expect(host.querySelector(".command-echo")).toBeNull();
  });
});
