// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { CommandBar, flattenNewlines } from "./CommandBar.tsx";
import type { NotchEcho, ResultLook } from "../core/notch/look.ts";
import type { StepsView } from "../core/notch/steps.ts";
import { QUEUE_WAIT_MS } from "./notch/useLitWords.ts";
import { MORPH_MS } from "./notch/Notch.tsx";

// The bar's text box, in a real DOM (jsdom): a textarea that WRAPS, and every flow that reads
// or writes it — an instruction capture, a question's answer, the resets.
//
// It replaced a single-line <input> after a live run in which a long instruction scrolled
// sideways out of view and the user could not read back what had been run.
//
// WHAT THIS CANNOT SHOW: that the text actually wraps, or how tall the box gets. jsdom does no
// layout (every scrollHeight is 0). That is scripts/bar-wrap-recon.cjs, against a real window.
//
// M39b: the bar is drawn as the notch. What is pinned here is which state is drawn for what main
// sent (data-kind, the classes, the words), what is reported to main (sizes, the setup button),
// and the lit words' timing. What the notch LOOKS like on screen (the shape, the morph, the sweep)
// no DOM without layout can say: that is the recons (scripts/notch-recon.cjs and the M39b re-runs)
// and a person's eyes.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A stand-in for the preload bridge: every `on…` hands back an unsubscribe and remembers its
// callback so a test can fire it as main would; every outgoing call is recorded.
function fakeApi() {
  const sent: string[] = [];
  // M39b: every size the page reported, kept apart from `sent`.
  const sizes: { width: number; height: number; folded?: boolean }[] = [];
  const handlers = new Map<string, (...args: never[]) => void>();
  // M39c: what main answers to "Copy what you said" (whether it held any text).
  const copyReply = { ok: true };
  const on =
    (name: string) =>
    (callback: (...args: never[]) => void): (() => void) => {
      handlers.set(name, callback);
      return () => handlers.delete(name);
    };
  const api = {
    onShow: on("show"),
    onOpened: on("opened"),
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
    onSteps: on("steps"),
    onDictation: on("dictation"),
    onConfirmWaiting: on("confirmWaiting"),
    onPointing: on("pointing"),
    onMarker: on("marker"),
    onSpeechQueued: on("speechQueued"),
    onSpeak: on("speak"),
    onStopSpeaking: on("stopSpeaking"),
    onChime: on("chime"),
    onChimeStop: on("chimeStop"),
    submit: (text: string) => void sent.push(`submit:${JSON.stringify(text)}`),
    close: () => void sent.push("close"),
    openSettings: () => void sent.push("openSettings"),
    restartToUpdate: () => void sent.push("restartToUpdate"),
    chooseFile: () => void sent.push("chooseFile"),
    openSetup: (target: unknown) => void sent.push(`openSetup:${JSON.stringify(target)}`),
    copyDictation: (...args: unknown[]) => (sent.push(`copyDictation:${JSON.stringify(args)}`), Promise.resolve(copyReply.ok)),
    reportSize: (size: { width: number; height: number; folded?: boolean }) => (sizes.push(size), Promise.resolve()),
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
  return { api, sent, fire, sizes, copyReply };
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
  // M41 F1: on screen, as every test here means it. The tests about rest begin with a reset.
  bridge.fire("opened");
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

// An echo as main sends it (M39b): the text, its look, whether the voice will read it, a button.
function echo(text: string, look: ResultLook = { kind: "answer" }, extra: Partial<NotchEcho> = {}): NotchEcho {
  return { text, look, willSpeak: false, button: null, ...extra };
}

const kind = (): string | null => host.querySelector(".notch-content")?.getAttribute("data-kind") ?? null;

// One animation frame, and anything it started.
async function nextFrame(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  });
}

async function wait(ms: number): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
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

  // M39g, "Ask again". The earlier instruction is IN the box and nothing is submitted until Enter;
  // it is a typed bar (no listening look), and typing into it does not report "I started typing"
  // to a microphone that was never opened.
  it("ASK AGAIN: the box opens holding the instruction, nothing runs until Enter, and it is the typing look", () => {
    enter("something left over");
    bridge.fire("show", "summarize my inbox");
    expect(box().value).toBe("summarize my inbox");
    expect(kind()).toBe("typing");
    expect(bridge.sent.filter((entry) => entry.startsWith("submit"))).toEqual([]);
    const before = bridge.sent.length;
    enter("summarize my inbox again");
    expect(bridge.sent.slice(before)).not.toContain("typing");
    press("Enter");
    expect(bridge.sent.filter((entry) => entry.startsWith("submit"))).toEqual(['submit:"summarize my inbox again"']);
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
    expect(box().placeholder).toBe("Type your answer");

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
    expect(box().placeholder).toBe("Ask me anything, or just talk");
  });

  // M39e. The island's own job waits at the confirm window: one amber line, with the question line
  // still above it, and nothing here that could answer it.
  it("WAITING FOR YOUR OK: drawn while main says so, under the question line, and gone after", () => {
    bridge.fire("voiceState", "idle", "send the notes to #fun");
    bridge.fire("thinking", true);
    bridge.fire("confirmWaiting", true);
    expect(kind()).toBe("waiting");
    const row = host.querySelector(".waiting-row");
    expect(row?.textContent).toBe("Waiting for your OK");
    expect(row?.querySelector("button")).toBeNull();
    expect(host.querySelector(".input-row")?.classList.contains("as-line")).toBe(true);
    expect(box().value).toBe("send the notes to #fun");

    bridge.fire("status", "Sending…");
    bridge.fire("confirmWaiting", false);
    expect(kind()).toBe("status");
    expect(host.querySelector(".waiting-row")).toBeNull();
    expect(host.querySelector(".command-status")?.textContent).toBe("Sending…");
  });

  it("WAITING FOR YOUR OK is forgotten when the bar is shown again or reset", () => {
    bridge.fire("confirmWaiting", true);
    expect(kind()).toBe("waiting");
    bridge.fire("show");
    expect(kind()).not.toBe("waiting");
    bridge.fire("confirmWaiting", true);
    bridge.fire("reset");
    expect(kind()).not.toBe("waiting");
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

  // M39b: what was heard is the question line, like a typed instruction (it used to be a line of
  // its own, "heard: “…”", under an empty box).
  it("SPOKEN: what was heard goes in the box, in full, as the question line", () => {
    const heard = "create an issue on github for body format and send these notes to fun channel";
    bridge.fire("voiceState", "idle", heard);
    bridge.fire("thinking", true);
    expect(box().value).toBe(heard);
    expect(kind()).toBe("thinking");
    expect(host.querySelector(".input-row")?.classList.contains("as-line")).toBe(true);
    expect(host.querySelector(".voice-heard")).toBeNull();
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
    press("Enter");
    bridge.fire("status", "There's a confirmation waiting — answer it on screen.");
    expect(host.querySelector(".command-status")?.textContent).toBe("There's a confirmation waiting — answer it on screen.");
    bridge.fire("status", null);
    expect(host.querySelector(".command-status")).toBeNull();
    expect(box().value).toBe("hello to all channels");
  });

  it("the refusal's second paragraph is drawn in the result area as its own line of text", () => {
    const refusal = "I tried to decide more than one thing in a single step.\n\nWhat I heard: “do two things”";
    bridge.fire("echo", echo(refusal, { kind: "cantDo" }));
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

// M39b. One state at a time (core/notch/view.ts notchKind; its order is tested there). These pin
// that the page draws the state main's messages put it in, with the right words and parts.
describe("the notch's states (M39b)", () => {
  it("TYPING when it opens: the box, a mic and the gear; no hint line under it", () => {
    expect(kind()).toBe("typing");
    expect(host.querySelector(".typing-dot")).not.toBeNull();
    expect(host.querySelector(".settings-gear")).not.toBeNull();
    expect(host.querySelector(".notch-bars")).toBeNull();
    expect(host.querySelector(".bar-hint")).toBeNull();
  });

  it("LISTENING: the teal mic and the bars; typing is still how to cancel", () => {
    bridge.fire("voiceState", "recording");
    expect(kind()).toBe("listening");
    expect(box().placeholder).toBe("Listening…");
    expect(host.querySelector(".lead .teal")).not.toBeNull();
    expect(host.querySelector(".notch-bars")?.classList.contains("bars-listening")).toBe(true);
    // M39i (F11): the gear shares the bars' slot, shown over them only while the pointer is on the
    // notch (styles.css, :hover; a person's eyes).
    expect(host.querySelector(".trail.slot .slot-bars .notch-bars")).not.toBeNull();
    expect(host.querySelector(".trail.slot .settings-gear")).not.toBeNull();
  });

  it("STOPPED at the 90 s cap: one amber line with its keys, and Enter still runs it", () => {
    bridge.fire("voiceState", "stopped");
    expect(kind()).toBe("stopped");
    expect(box().placeholder).toBe("Stopped at 90 seconds");
    expect(host.querySelector(".notch-hint-inline")?.textContent).toBe("enter to run · esc to discard");
    press("Enter");
    expect(bridge.sent).toEqual(['submit:""']);
  });

  it("THINKING: the question line with the violet sweep over it, and the bars ripple; no spinner, no word", () => {
    enter("where do I change the font?");
    press("Enter");
    bridge.fire("thinking", true);
    expect(kind()).toBe("thinking");
    expect(host.querySelector(".line-sweep")?.textContent).toBe("where do I change the font?");
    expect(box().classList.contains("under-sweep")).toBe(true);
    expect(host.querySelector(".notch-bars")?.classList.contains("bars-thinking")).toBe(true);
    expect(host.textContent).not.toMatch(/thinking/i);
    expect(host.querySelector(".spin")).toBeNull();
  });

  // M39i (F3): the line that said so is gone; the violet bars are all it shows.
  it("THINKING while writing down what was said: the bars, and no words", () => {
    bridge.fire("voiceState", "transcribing");
    expect(kind()).toBe("thinking");
    expect(box().placeholder).toBe("");
    expect(host.querySelector(".input-sizer")?.textContent).toBe(" ");
    expect(host.textContent).not.toMatch(/writing/i);
    expect(host.querySelector(".notch-bars")?.classList.contains("bars-thinking")).toBe(true);
  });

  it("typing during THINKING takes the sweep off: the new text is ordinary text", () => {
    enter("summarize this");
    press("Enter");
    bridge.fire("thinking", true);
    enter("summarize this and");
    expect(host.querySelector(".line-sweep")).toBeNull();
    expect(host.querySelector(".input-row")?.classList.contains("as-line")).toBe(false);
  });

  it("a SHORT ANSWER sits in the notch under the question line", () => {
    enter("how long is the review?");
    press("Enter");
    bridge.fire("echo", echo("It runs for 45 minutes."));
    expect(kind()).toBe("answer");
    expect(host.querySelector(".command-echo.look-answer")?.textContent).toBe("It runs for 45 minutes.");
    expect(host.querySelector(".rolling")).toBeNull();
  });

  // M39f. While the pointer is drawn on screen, the answer it belongs to leads with its blue dot;
  // when it goes, or the island is reset for the next instruction, the dot goes.
  it("the answer gets the pointer's blue dot while the pointer is drawn, and loses it after", () => {
    enter("where is the font setting?");
    press("Enter");
    bridge.fire("echo", echo('Pointing at "View" — top left of Notepad.'));
    expect(host.querySelector(".pointing-dot")).toBeNull();
    bridge.fire("pointing", true);
    expect(host.querySelector(".command-echo.look-answer.pointing .pointing-dot")).not.toBeNull();
    // The text is unchanged: the dot is beside it, never in it.
    expect(host.querySelector(".command-echo.look-answer")?.textContent).toBe('Pointing at "View" — top left of Notepad.');
    bridge.fire("pointing", false);
    expect(host.querySelector(".pointing-dot")).toBeNull();
    bridge.fire("pointing", true);
    bridge.fire("reset");
    bridge.fire("echo", echo("It runs for 45 minutes."));
    expect(host.querySelector(".pointing-dot")).toBeNull();
  });

  // M39i pass 2 (P2, Sejal's call): a send's result was "Sent to #social." and the summary, drawn
  // alike, and read as one muddle. Now the outcome is a status line with a check, and the text sent
  // is quoted under it. Only an echo with the sent look is drawn so; the same text as a plain
  // answer is not (the look comes from the tool's declaration, never the text).
  it("a SENT result: the outcome with a check, then the sent text quoted under it", () => {
    bridge.fire("echo", echo("Sent to #social.\n\nShip the notch on Friday.\n- roll fixed", { kind: "answer", sent: true }));
    expect(kind()).toBe("answer");
    expect(host.querySelector(".sent-outcome")?.textContent).toBe("Sent to #social.");
    expect(host.querySelector(".sent-outcome .sent-check svg")).not.toBeNull();
    const quote = host.querySelector(".sent-quote");
    expect(quote?.textContent).toContain("Ship the notch on Friday.");
    expect(quote?.textContent).toContain("roll fixed");
    expect(quote?.textContent).not.toContain("Sent to #social.");
  });

  it("the same text as a plain answer is drawn as one answer, with no quote", () => {
    bridge.fire("echo", echo("Sent to #social.\n\nShip the notch on Friday."));
    expect(host.querySelector(".sent-outcome")).toBeNull();
    expect(host.querySelector(".sent-quote")).toBeNull();
    expect(host.querySelector(".command-echo.look-answer")?.textContent).toContain("Sent to #social.");
  });

  it("a sent look with nothing after the outcome is a plain answer", () => {
    bridge.fire("echo", echo("Sent to #social.", { kind: "answer", sent: true }));
    expect(host.querySelector(".sent-quote")).toBeNull();
    expect(host.querySelector(".command-echo.look-answer")?.textContent).toBe("Sent to #social.");
  });

  it("only the outcome's words light as the voice reads it; the quote is drawn as it is", () => {
    bridge.fire("echo", echo("Sent to #social.\n\nShip it.", { kind: "answer", sent: true }, { willSpeak: true }));
    expect(host.querySelectorAll(".sent-outcome .w").length).toBe(3);
    expect(host.querySelectorAll(".sent-quote .w").length).toBe(0);
  });

  // M39i (F7): no light sheet. A long answer stays in the notch, three lines at a time; while more
  // is below, the last line fades (styles.css .rolling.more) and a click opens it in place.
  it("a LONG ANSWER rolls in the notch, links and all; a click opens it, once", () => {
    const long = [
      "Priya wants to move Friday's design review, and needs an answer by tomorrow.",
      "The new time is Monday at 10, same room, for 45 minutes.",
      "She asks for the revised mockups by Sunday evening, so the team can read them first.",
      "Two people can't make Monday and will send notes instead.",
      "https://linear.app/team/issue/ENG-12",
    ].join("\n");
    bridge.fire("echo", echo(long));
    expect(kind()).toBe("answer");
    const rolling = host.querySelector(".command-echo.look-answer .rolling");
    expect(rolling?.textContent).toContain("Two people can't make Monday");
    expect(rolling?.querySelector(".result-link")?.getAttribute("href")).toBe("https://linear.app/team/issue/ENG-12");
    expect(rolling?.classList.contains("more")).toBe(true);
    expect(rolling?.classList.contains("opener")).toBe(true);
    expect(rolling?.classList.contains("open")).toBe(false);
    expect((rolling as HTMLElement).style.maxHeight).toBe("66px");
    act(() => (rolling as HTMLElement).click());
    const opened = host.querySelector(".rolling");
    expect(opened?.classList.contains("open")).toBe(true);
    expect(opened?.classList.contains("more")).toBe(false);
    expect(opened?.classList.contains("opener")).toBe(false);
    // Nothing is sent to main: it opens in place, never in History.
    expect(bridge.sent).toEqual([]);
    expect(host.querySelector(".notch-sheet")).toBeNull();
  });

  it("ASKS BACK: the question in amber's place above the box, and the keys under it", () => {
    bridge.fire("ask", "Which channel should I send it to?");
    expect(kind()).toBe("ask");
    expect(host.querySelector(".ask-head .amber")).not.toBeNull();
    expect(host.querySelector(".ask-head .command-question")?.textContent).toBe("Which channel should I send it to?");
    expect(host.querySelector(".notch-hint")?.textContent).toBe("enter to answer · esc to cancel, nothing is sent");
  });

  it("a QUESTION outranks everything else on screen: a result, steps, the microphone", () => {
    bridge.fire("echo", echo("Drafted."));
    bridge.fire("steps", { labels: ["Read", "Send"], asksOk: [false, true], running: 1, done: 1 } satisfies StepsView);
    bridge.fire("ask", "Which channel?");
    expect(kind()).toBe("ask");
  });

  it("STEPS: ticked as each finishes, the running one spins, and a hand marks the one that asks", () => {
    enter("summarize my latest email and send it to standup");
    press("Enter");
    bridge.fire("thinking", true);
    bridge.fire("steps", {
      labels: ["Read your latest email", "Summarise it", "Send the summary to #standup"],
      asksOk: [false, false, true],
      running: 1,
      done: 1,
    } satisfies StepsView);
    expect(kind()).toBe("steps");
    expect(host.querySelector(".steps-head")?.textContent).toBe("Working through 3 steps2 of 3");
    const rows = [...host.querySelectorAll(".step")];
    expect(rows.map((row) => row.className)).toEqual(["step step-done", "step step-running", "step step-pending"]);
    expect(rows.map((row) => row.querySelector(".step-asks") !== null)).toEqual([false, false, true]);
    // A narration while the chain runs shows under the list.
    bridge.fire("status", "Opening the reply box…");
    expect(host.querySelector(".command-status")?.textContent).toBe("Opening the reply box…");
    // When the chain ends its steps go, and the result shows.
    bridge.fire("echo", echo("Sent to #standup."));
    bridge.fire("steps", null);
    expect(kind()).toBe("answer");
  });

  it("an ERROR is red, with what broke and whether anything was sent", () => {
    bridge.fire("echo", echo("Couldn't finish: the connection dropped. Nothing was sent.", { kind: "error" }));
    expect(kind()).toBe("error");
    expect(host.querySelector(".command-echo.look-error .lead svg")).not.toBeNull();
    expect(host.querySelector(".look-error .echo-text")?.textContent).toBe("Couldn't finish: the connection dropped. Nothing was sent.");
  });

  it("CAN'T DO is grey, not red: nothing broke", () => {
    bridge.fire("echo", echo("I can't do that yet.", { kind: "cantDo" }));
    expect(kind()).toBe("cantDo");
    expect(host.querySelector(".look-error")).toBeNull();
    expect(host.querySelector(".look-cantDo .echo-text")?.textContent).toBe("I can't do that yet.");
  });

  it("NOT SET UP: the sentence and a white button that asks main to open that card, nothing else", () => {
    bridge.fire(
      "echo",
      echo("Slack isn't set up yet. Add a Slack bot token or a webhook.", { kind: "notSetUp", features: ["slack"] }, {
        button: { label: "Set up", target: { page: "accounts", card: "slack" } },
      }),
    );
    expect(kind()).toBe("notSetUp");
    const button = host.querySelector(".setup-button") as HTMLButtonElement;
    expect(button.textContent).toBe("Set up");
    act(() => button.click());
    expect(bridge.sent).toEqual(['openSetup:{"page":"accounts","card":"slack"}']);
  });

  it("NOT SET UP with no button: the sentence alone", () => {
    bridge.fire("echo", echo("Google Calendar isn't set up yet. Sign in with Google.", { kind: "notSetUp", features: ["calendar"] }));
    expect(kind()).toBe("notSetUp");
    expect(host.querySelector(".setup-button")).toBeNull();
  });

  it.each(["gmail", "calendar", "slack", "notion", "linear", "github"] as const)(
    "NOT SET UP for %s shows that service's own logo file, and only it",
    (feature) => {
      bridge.fire("echo", echo("It isn't set up yet.", { kind: "notSetUp", features: [feature] }));
      const logos = [...host.querySelectorAll(".look-notSetUp img.service-logo")] as HTMLImageElement[];
      expect(logos.map((img) => img.dataset.feature)).toEqual([feature]);
      expect(logos[0]!.getAttribute("src")).toMatch(new RegExp(`/assets/logos/${feature}\\.svg$`));
    },
  );

  it("NOT SET UP for two services shows the first one's logo (the button is for the first too)", () => {
    bridge.fire("echo", echo("Slack and Linear aren't set up yet.", { kind: "notSetUp", features: ["linear", "slack"] }));
    const logos = [...host.querySelectorAll(".look-notSetUp img.service-logo")] as HTMLImageElement[];
    expect(logos.map((img) => img.dataset.feature)).toEqual(["linear"]);
  });

  it("POINTING OFF shows the pointer's mark, not a service logo", () => {
    bridge.fire("echo", echo("Pointing is off. Turn it on, then restart the app.", { kind: "notSetUp", features: ["pointing"] }));
    expect(host.querySelector(".look-notSetUp img.service-logo")).toBeNull();
    expect(host.querySelector(".look-notSetUp .pointer-icon")).not.toBeNull();
  });

  it("FIRST RUN: no OpenAI key, and the button opens Settings at that card", () => {
    bridge.fire(
      "echo",
      echo("Add your OpenAI key to start", { kind: "firstRun" }, {
        button: { label: "Open settings", target: { page: "accounts", card: "openai" } },
      }),
    );
    expect(kind()).toBe("firstRun");
    act(() => (host.querySelector(".setup-button") as HTMLButtonElement).click());
    expect(bridge.sent).toEqual(['openSetup:{"page":"accounts","card":"openai"}']);
  });

  it("AT THE MONTHLY LIMIT: the sentence, and a button to the spending card", () => {
    bridge.fire(
      "echo",
      echo("You've reached your $5.00 limit for this month.", { kind: "overLimit" }, {
        button: { label: "Change limit", target: { page: "status", card: "spending" } },
      }),
    );
    expect(host.querySelector(".command-echo .lead svg")).not.toBeNull();
    expect(host.querySelector(".command-echo .echo-text")?.textContent).toBe("You've reached your $5.00 limit for this month.");
    act(() => (host.querySelector(".setup-button") as HTMLButtonElement).click());
    expect(bridge.sent).toEqual(['openSetup:{"page":"status","card":"spending"}']);
  });

  it("AN UPDATE IS READY (M42f): the sentence, and a button that restarts and opens no page", () => {
    bridge.fire("echo", echo("Version 1.0.0-beta.2 is ready.", { kind: "update" }, { button: null }));
    expect(host.querySelector(".command-echo .lead svg")).not.toBeNull();
    expect(host.querySelector(".command-echo .echo-text")?.textContent).toBe("Version 1.0.0-beta.2 is ready.");
    const button = host.querySelector(".setup-button") as HTMLButtonElement;
    expect(button.textContent).toBe("Restart to update");
    act(() => button.click());
    expect(bridge.sent).toEqual(["restartToUpdate"]);
  });

  it("NO FILE SELECTED (M43c part 2): the sentence, and \"Choose a file…\", whose press carries nothing", () => {
    bridge.fire(
      "echo",
      echo("Nothing is selected. Select a file, then ask me again.", { kind: "chooseFile", words: "what's in this file?" }, { button: null }),
    );
    expect(host.querySelector(".command-echo .lead svg")).not.toBeNull();
    expect(host.querySelector(".command-echo .echo-text")?.textContent).toBe("Nothing is selected. Select a file, then ask me again.");
    const buttons = host.querySelectorAll(".setup-button");
    expect(buttons.length).toBe(1);
    expect(buttons[0]!.textContent).toBe("Choose a file…");
    act(() => (buttons[0] as HTMLButtonElement).click());
    expect(bridge.sent).toEqual(["chooseFile"]);
  });

  it("a plain refusal draws no \"Choose a file…\"", () => {
    bridge.fire("echo", echo("Select just one file, then ask me again.", { kind: "cantDo" }, { button: null }));
    expect(host.querySelector(".setup-button")).toBeNull();
  });

  it("the NARRATION line shows while it works, and a result takes it down", () => {
    enter("reply to this email");
    press("Enter");
    bridge.fire("thinking", true);
    bridge.fire("status", "Reading the open email and drafting a reply…");
    expect(kind()).toBe("status");
    expect(host.querySelector(".command-status")?.textContent).toBe("Reading the open email and drafting a reply…");
    bridge.fire("echo", echo("Drafted."));
    expect(host.querySelector(".command-status")).toBeNull();
  });

  it("a new instruction takes the last answer away, and its own line becomes the question line", () => {
    bridge.fire("echo", echo("The capital of France is Paris."));
    enter("and Spain?");
    press("Enter");
    expect(bridge.sent).toContain('submit:"and Spain?"');
    expect(host.querySelector(".command-echo")).toBeNull();
    expect(kind()).toBe("typing");
  });

  it("the old caption line and the history thread are gone from the island", () => {
    bridge.fire("echo", echo("The capital of France is Paris. It sits on the Seine.", { kind: "answer" }, { willSpeak: true }));
    bridge.fire("caption", { text: "The capital of France is Paris.", clipMs: 1500 });
    expect(host.querySelector(".command-caption")).toBeNull();
    expect(host.querySelector(".history-thread")).toBeNull();
  });
});

// M39b. Words light as the voice says them (renderer/notch/useLitWords.ts, core/notch/wordTiming.ts).
describe("words lit as they are spoken (M39b)", () => {
  const unlit = (): string[] => [...host.querySelectorAll(".command-echo .w:not(.lit)")].map((w) => w.textContent ?? "");
  const litWords = (): string[] => [...host.querySelectorAll(".command-echo .w.lit")].map((w) => w.textContent ?? "");
  const allLit = (): boolean => host.querySelector(".command-echo .w") === null;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "clearTimeout", "clearInterval", "Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const advance = (ms: number): void => act(() => void vi.advanceTimersByTime(ms));

  it("an answer the voice will read starts grey, and lights word by word through its sentence's clip", () => {
    bridge.fire("echo", echo("It runs for 45 minutes. It starts Monday.", { kind: "answer" }, { willSpeak: true }));
    expect(litWords()).toEqual([]);
    expect(unlit()).toHaveLength(8);
    bridge.fire("speechQueued");
    // The words of "It runs for 45 minutes." by their share of 19 characters (2+4+3+2+8): "It" at
    // 0 ms, "runs" at 200, "for" at 600, "45" at 900, "minutes." at 1100. Halfway in (950 ms), four
    // have started.
    bridge.fire("caption", { text: "It runs for 45 minutes.", clipMs: 1900 });
    expect(litWords()).toEqual(["It"]);
    advance(950);
    expect(litWords()).toEqual(["It", "runs", "for", "45"]);
    advance(950);
    expect(litWords()).toEqual(["It", "runs", "for", "45", "minutes."]);
    // The second sentence's words stay grey until it is said.
    expect(unlit()).toEqual(["It", "starts", "Monday."]);
    bridge.fire("caption", { text: "It starts Monday.", clipMs: 900 });
    advance(900);
    expect(unlit()).toEqual([]);
  });

  // Speech part D: the answer is drawn while its second sentence is being heard.
  it("an answer already being spoken when it is drawn lights up to where the voice is", () => {
    bridge.fire("caption", { text: "It runs for 45 minutes.", clipMs: 1900 });
    advance(1900);
    bridge.fire("caption", { text: "It starts Monday.", clipMs: 1500 });
    advance(750);
    bridge.fire("echo", echo("It runs for 45 minutes. It starts Monday. Bring slides.", { kind: "answer" }, { willSpeak: true }));
    expect(litWords()).toEqual(["It", "runs", "for", "45", "minutes.", "It", "starts"]);
    expect(unlit()).toEqual(["Monday.", "Bring", "slides."]);
    advance(QUEUE_WAIT_MS * 2);
    expect(unlit()).toEqual(["Bring", "slides."]);
    bridge.fire("caption", null);
    expect(allLit()).toBe(true);
  });

  it("lit words stay lit, and everything lights when the voice stops", () => {
    bridge.fire("echo", echo("One. Two. Three.", { kind: "answer" }, { willSpeak: true }));
    bridge.fire("caption", { text: "One.", clipMs: 300 });
    advance(300);
    expect(litWords()).toEqual(["One."]);
    bridge.fire("caption", null);
    expect(allLit()).toBe(true);
    expect(host.querySelector(".command-echo")?.textContent).toBe("One. Two. Three.");
  });

  it("nothing queued to be said soon after the answer: everything lights, it is not left grey", () => {
    bridge.fire("echo", echo("Sent to #standup.", { kind: "answer" }, { willSpeak: true }));
    expect(allLit()).toBe(false);
    advance(QUEUE_WAIT_MS - 1);
    expect(allLit()).toBe(false);
    advance(1);
    expect(allLit()).toBe(true);
  });

  it("speech queued keeps it grey past that wait, for the voice to light", () => {
    bridge.fire("echo", echo("Sent to #standup.", { kind: "answer" }, { willSpeak: true }));
    bridge.fire("speechQueued");
    advance(QUEUE_WAIT_MS * 3);
    expect(allLit()).toBe(false);
  });

  it("an answer the voice will not read is drawn lit from the start", () => {
    bridge.fire("echo", echo("It's 2:51 PM."));
    expect(allLit()).toBe(true);
  });

  it("a sentence the answer does not contain lights nothing, and the next one still finds its place", () => {
    bridge.fire("echo", echo("Paris is the capital.", { kind: "answer" }, { willSpeak: true }));
    bridge.fire("caption", { text: "Reading the open email.", clipMs: 500 });
    advance(500);
    expect(litWords()).toEqual([]);
    bridge.fire("caption", { text: "Paris is the capital.", clipMs: 400 });
    advance(400);
    expect(unlit()).toEqual([]);
  });
});

describe("words lit in a long answer (M39i)", () => {
  it("the words in the rolling answer light too", async () => {
    const long = ["First line of a long answer that goes on.", "Second.", "Third.", "Fourth.", "Fifth."].join("\n");
    bridge.fire("echo", echo(long, { kind: "answer" }, { willSpeak: true }));
    bridge.fire("speechQueued");
    expect(kind()).toBe("answer");
    expect(host.querySelectorAll(".rolling .w")).toHaveLength(13);
    expect(host.querySelectorAll(".rolling .w.lit")).toHaveLength(0);
    bridge.fire("caption", { text: "First line of a long answer that goes on.", clipMs: 20 });
    await wait(60);
    expect(host.querySelectorAll(".rolling .w.lit")).toHaveLength(9);
  });
});

// M39b. The window follows the shape (core/notch/shape.ts, Notch.tsx): reported to main, grown to
// the union before a shape grows, shrunk to the new shape after it settles. M39i (F1): the width
// follows the content between each state's floor and ceiling. jsdom lays nothing out (every
// content box is 0 by 0), so every notch here is its state's FLOOR, one row (44) tall: the floors
// are what change. That the width follows real text is the recon's and a person's eyes.
describe("the size the notch reports (M39b, M39i)", () => {
  it("reports the typing notch's size when it first draws: its floor (360) plus the shoulders, one row", async () => {
    await nextFrame();
    expect(bridge.sizes.at(-1)).toEqual({ width: 388, height: 44, folded: false });
  });

  it("a NARROWER state: the shape shrinks first, and only then the window", async () => {
    await nextFrame();
    const before = bridge.sizes.length;
    bridge.fire("echo", echo("Couldn't finish.", { kind: "error" }));
    await nextFrame();
    // Nothing yet: the window already holds the bigger old shape while the new one animates.
    expect(bridge.sizes.slice(before)).toEqual([]);
    await wait(MORPH_MS + 60);
    expect(bridge.sizes.slice(before)).toEqual([{ width: 268, height: 44, folded: false }]);
  });

  it("a BIGGER state: the window grows to hold both first, before the shape moves", async () => {
    await nextFrame();
    bridge.fire("echo", echo("Couldn't finish.", { kind: "error" }));
    await wait(MORPH_MS + 60);
    const before = bridge.sizes.length;
    bridge.fire("ask", "Which channel should I send it to?");
    await nextFrame();
    const grown = bridge.sizes.slice(before);
    expect(grown[0]).toEqual({ width: 388, height: 44, folded: false });
    // The shape has not moved yet: the window grew first.
    expect(Number(host.querySelector(".notch-shape")?.getAttribute("width"))).toBeLessThan(388);
    await wait(MORPH_MS + 60);
    expect(Number(host.querySelector(".notch-shape")?.getAttribute("width"))).toBe(388);
  });

  it("a SHOW takes the typing shape at once, with no morph from the last answer", async () => {
    await nextFrame();
    bridge.fire("echo", echo("Couldn't finish.", { kind: "error" }));
    await wait(MORPH_MS + 60);
    expect(Number(host.querySelector(".notch-shape")?.getAttribute("width"))).toBe(268);
    bridge.fire("show");
    expect(Number(host.querySelector(".notch-shape")?.getAttribute("width"))).toBe(388);
  });
});

// M41 F1 (Sejal's video). A hidden window keeps its last picture and shows it for a frame when it is
// shown again, so from a reset until main says the bar is on screen the notch draws nothing. And it
// opens at the size of what it shows: no typing notch first, no shrink. The order the messages come
// in is main's: what is shown, then "opened" (WindowsShell showWindow).
describe("opening from hidden (M41 F1)", () => {
  const stage = (): HTMLElement => {
    const element = host.querySelector(".notch-stage");
    if (!(element instanceof HTMLElement)) throw new Error("no notch");
    return element;
  };
  const width = (): number => Number(host.querySelector(".notch-shape")?.getAttribute("width"));

  it("draws nothing from a reset until it is told it is on screen", () => {
    expect(stage().style.opacity).toBe("");
    bridge.fire("reset");
    expect(stage().style.opacity).toBe("0");
    bridge.fire("show", undefined, true);
    expect(stage().style.opacity).toBe("0");
    bridge.fire("opened");
    expect(stage().style.opacity).toBe("");
  });

  it("draws nothing when the page first loads: the window has not been shown yet", () => {
    const fresh = document.createElement("div");
    const other = createRoot(fresh);
    act(() => other.render(<CommandBar />));
    expect((fresh.querySelector(".notch-stage") as HTMLElement).style.opacity).toBe("0");
    act(() => other.unmount());
  });

  it("a SPOKEN press is the listening notch from the first render, at its own width, with no shrink", async () => {
    bridge.fire("reset");
    await nextFrame();
    const before = bridge.sizes.length;
    bridge.fire("show", undefined, true);
    expect(kind()).toBe("listening");
    expect(width()).toBe(188);
    bridge.fire("voiceState", "recording");
    bridge.fire("opened");
    await wait(MORPH_MS + 60);
    // One size, the final one: never the typing notch's 388.
    expect(bridge.sizes.slice(before).map((size) => size.width)).toEqual([188]);
  });

  it("a typed opening (no voice, or Ask again) is still the typing notch", () => {
    bridge.fire("reset");
    bridge.fire("show");
    expect(kind()).toBe("typing");
    bridge.fire("reset");
    bridge.fire("show", "summarize my inbox", false);
    expect(kind()).toBe("typing");
    expect(box().value).toBe("summarize my inbox");
  });

  it("whatever else opens it (dictation, a background job's result) takes its size at once", async () => {
    bridge.fire("reset");
    await nextFrame();
    bridge.fire("dictation", { kind: "dictating", app: "Notepad" });
    expect(width()).toBe(268);
    bridge.fire("opened");
    expect(width()).toBe(268);
    // On screen again, a change animates as before: it has not moved yet.
    bridge.fire("dictation", null);
    expect(width()).toBe(268);
  });
});

// M39i (F5): the island is always a notch at the top. While a pointing marker is up and the answer
// would cover it, it folds to one row showing the line being spoken, and says so in its report.
describe("the island and the pointing marker (M39i)", () => {
  const answer = (): void => {
    enter("where do I change the font?");
    press("Enter");
    bridge.fire("echo", echo('Open "View", then Zoom.'));
  };

  it("is always a notch at the top: there is no other edge", () => {
    const d = host.querySelector(".notch-shape path")?.getAttribute("d") ?? "";
    expect(d.startsWith("M0 0 A14 14")).toBe(true);
    expect(host.querySelector(".notch-bottom")).toBeNull();
  });

  it("a marker under the answer folds it to one row, which says it folded; the marker going unfolds it", async () => {
    answer();
    await wait(MORPH_MS + 60);
    expect(host.querySelector(".notch-stage")?.classList.contains("folded")).toBe(false);
    // Just under the top edge, inside the 44-tall notch, centred.
    bridge.fire("marker", { x: -40, y: 10, width: 80, height: 20 });
    expect(host.querySelector(".notch-stage")?.classList.contains("folded")).toBe(true);
    expect(host.querySelector(".notch-fold .fold-row .pointing-dot")).not.toBeNull();
    expect(host.querySelector(".notch-fold .rolling")?.textContent).toBe('Open "View", then Zoom.');
    expect(host.querySelector(".notch-content")?.getAttribute("aria-hidden")).toBe("true");
    await wait(MORPH_MS + 60);
    expect(bridge.sizes.at(-1)?.folded).toBe(true);
    bridge.fire("marker", null);
    expect(host.querySelector(".notch-stage")?.classList.contains("folded")).toBe(false);
    expect(host.querySelector(".notch-fold")).toBeNull();
    await wait(MORPH_MS + 60);
    expect(bridge.sizes.at(-1)?.folded).toBe(false);
  });

  it("a marker the answer does not reach leaves it whole", () => {
    answer();
    bridge.fire("marker", { x: -40, y: 300, width: 80, height: 20 });
    expect(host.querySelector(".notch-stage")?.classList.contains("folded")).toBe(false);
  });

  it("only a result folds: typing over the marker's place does not", () => {
    bridge.fire("marker", { x: -40, y: 10, width: 80, height: 20 });
    expect(kind()).toBe("typing");
    expect(host.querySelector(".notch-stage")?.classList.contains("folded")).toBe(false);
  });

  it("what main sends is read, never trusted: a malformed marker is no marker", () => {
    answer();
    bridge.fire("marker", { x: "0", y: 10, width: 80, height: 20 });
    expect(host.querySelector(".notch-stage")?.classList.contains("folded")).toBe(false);
  });
});

// M39i (F4): pointAt announces itself as the pointer icon in the ear's place, with no words.
describe("reading the window for pointing (M39i)", () => {
  it("the pointer icon replaces the ear, no status line is drawn, and the answer takes it down", () => {
    enter("where do I change the font?");
    press("Enter");
    bridge.fire("thinking", true);
    expect(host.querySelector(".pointer-lead")).toBeNull();
    bridge.fire("status", "Checking the controls on screen…", "pointing");
    expect(kind()).toBe("thinking");
    expect(host.querySelector(".input-row .lead .pointer-lead")).not.toBeNull();
    expect(host.querySelector(".command-status")).toBeNull();
    expect(host.textContent).not.toContain("Checking the controls");
    bridge.fire("echo", echo('Open "View".'));
    expect(host.querySelector(".pointer-lead")).toBeNull();
  });

  // notch-page-recon (M39i) drew the two together: an earlier line of words stayed under the icon.
  it("an earlier line of words goes when the pointer icon comes", () => {
    bridge.fire("status", "Reading the open email…");
    expect(host.querySelector(".command-status")).not.toBeNull();
    bridge.fire("status", "Checking the controls on screen…", "pointing");
    expect(host.querySelector(".command-status")).toBeNull();
    expect(kind()).toBe("thinking");
    expect(host.querySelector(".pointer-lead")).not.toBeNull();
  });

  it("a status with no icon is still a line of words, as before", () => {
    bridge.fire("status", "Opening the reply box in Gmail…");
    expect(host.querySelector(".command-status")?.textContent).toBe("Opening the reply box in Gmail…");
    expect(host.querySelector(".pointer-lead")).toBeNull();
  });
});

// M39i (F2, F11): no caret while listening, thinking or answering; the gear in every state but
// dictation (nothing there is to be clicked) and an ask (its keys are the way out).
describe("the caret and the gear (M39i)", () => {
  it("the caret shows while typing or answering a question, and nowhere else", () => {
    expect(box().classList.contains("no-caret")).toBe(false);
    bridge.fire("voiceState", "recording");
    expect(box().classList.contains("no-caret")).toBe(true);
    bridge.fire("voiceState", "idle");
    enter("summarize this");
    press("Enter");
    bridge.fire("thinking", true);
    expect(box().classList.contains("no-caret")).toBe(true);
    bridge.fire("thinking", false);
    bridge.fire("echo", echo("Done."));
    expect(box().classList.contains("no-caret")).toBe(true);
    bridge.fire("ask", "Which channel?");
    expect(box().classList.contains("no-caret")).toBe(false);
  });

  it("a click in the answered line gives the caret back: that is editing", () => {
    enter("summarize this");
    press("Enter");
    bridge.fire("echo", echo("Done."));
    expect(box().classList.contains("no-caret")).toBe(true);
    act(() => void box().dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(box().classList.contains("no-caret")).toBe(false);
  });

  it("the gear is there in an answer and while thinking, and not while asking", () => {
    enter("summarize this");
    press("Enter");
    bridge.fire("thinking", true);
    expect(host.querySelector(".trail.slot .settings-gear")).not.toBeNull();
    bridge.fire("thinking", false);
    bridge.fire("echo", echo("Done."));
    expect(host.querySelector(".trail.slot .settings-gear")).not.toBeNull();
    bridge.fire("ask", "Which channel?");
    expect(host.querySelector(".settings-gear")).toBeNull();
  });

  // Dictation's bar is only its indicator: nothing on it is to be clicked, and it must not take
  // focus from the app being typed into (mutation pass, M39i: this survived without the case).
  it("no gear while dictating", () => {
    bridge.fire("voiceState", "recording");
    bridge.fire("dictation", { kind: "dictating", app: "Notepad" });
    expect(kind()).toBe("dictation");
    expect(host.querySelector(".settings-gear")).toBeNull();
  });

  it("pressing the gear does not take focus from the box", () => {
    bridge.fire("voiceState", "recording");
    const gear = host.querySelector(".settings-gear") as HTMLButtonElement;
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    gear.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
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
    bridge.fire("echo", echo("It's 2:51 PM."));
  }

  it("when the answer arrives, the instruction it answers turns grey, and NOTHING is selected", () => {
    enter("what time is it?");
    press("Enter");
    expect(grey()).toBe(false);
    act(() => box().setSelectionRange(box().value.length, box().value.length));
    bridge.fire("echo", echo("It's 2:51 PM."));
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
    bridge.fire("echo", echo("It's 2:51 PM."));
    expect(grey()).toBe(false);
    press("x");
    expect(selected()).toBe("");
  });

  it("only the FIRST answer marks it: once edited, a later echo of the same run leaves it alone", () => {
    enter("summarize this");
    press("Enter");
    bridge.fire("echo", echo("Step 1 done."));
    press("ArrowLeft");
    bridge.fire("echo", echo("Step 2 done."));
    expect(grey()).toBe(false);
  });

  // M39b: a SPOKEN instruction is now in the box too (what was heard), and is marked like a typed
  // one. A question's answer still is not: the box is empty when its turn's answer arrives.
  it("a spoken instruction's answer marks what was heard, and typing replaces it", () => {
    bridge.fire("voiceState", "idle", "what time is it");
    bridge.fire("echo", echo("It's 2:51 PM."));
    expect(grey()).toBe(true);
    press("w");
    expect(selected()).toBe("what time is it");
  });

  it("the bar opening again forgets it, and a question clears it", () => {
    answeredLine();
    bridge.fire("show");
    expect(grey()).toBe(false);
    enter("what time is it?");
    bridge.fire("echo", echo("It's 2:51 PM."));
    expect(grey()).toBe(false);
    answeredLine();
    bridge.fire("ask", "Which channel?");
    expect(grey()).toBe(false);
  });

  it("the second instruction is sent, and the first answer leaves the result line", () => {
    enter("what time is it?");
    press("Enter");
    bridge.fire("echo", echo("It's 2:51 PM."));
    enter("what's the date?");
    press("Enter");
    expect(bridge.sent.filter((line) => line.startsWith("submit:"))).toEqual([
      'submit:"what time is it?"',
      'submit:"what\'s the date?"',
    ]);
    expect(host.querySelector(".command-echo")).toBeNull();
  });
});

describe("dictation in the notch (M39c)", () => {
  const row = (): Element | null => host.querySelector(".dictation");
  const line = (): string => host.querySelector(".dictation-text")?.textContent ?? "";

  it("DICTATING: the dictation state, not listening, though the microphone is open; the box is hidden", () => {
    bridge.fire("voiceState", "recording");
    bridge.fire("dictation", { kind: "dictating", app: "Notepad" });
    expect(kind()).toBe("dictation");
    expect(row()?.getAttribute("data-dictation")).toBe("dictating");
    expect(line()).toBe("Dictating into Notepad");
    expect(host.querySelector(".dictation .notch-hint-inline")?.textContent).toBe("enter");
    expect(host.querySelectorAll(".dictation .notch-bars.bars-listening > i")).toHaveLength(5);
    // The box is still in the page (the same element, never remounted), inside the row the
    // stylesheet hides for this kind.
    expect(box().closest(".notch-content")?.getAttribute("data-kind")).toBe("dictation");
    expect(host.querySelector(".input-row .notch-bars")).toBeNull();
  });

  it("each state draws its own line, in its own tone", () => {
    const cases: [unknown, string, string][] = [
      [{ kind: "warning", app: "Notepad" }, "10 seconds left", "amber"],
      [{ kind: "paused", seconds: 90 }, "Stopped at 90 seconds", "amber"],
      [{ kind: "transcribing" }, "Writing down what you said…", "green"],
      [{ kind: "inserting", app: "Notepad" }, "Typing into Notepad…", "green"],
      [{ kind: "typed", words: 12, app: "Notepad" }, "Typed 12 words into Notepad", "green"],
      [{ kind: "nothing" }, "Didn't catch that. Nothing was typed.", "grey"],
      [{ kind: "refused", reason: "focusMoved", detail: null }, "Focus moved to another window, so nothing was typed.", "red"],
      [{ kind: "failed", sentence: "Couldn't start recording: microphone access was denied" }, "Couldn't start recording: microphone access was denied", "red"],
    ];
    for (const [view, text, tone] of cases) {
      bridge.fire("dictation", view);
      expect(line()).toBe(text);
      expect(row()?.classList.contains(`tone-${tone}`)).toBe(true);
    }
  });

  it("writing down and typing ripple the bars; a finished dictation has none", () => {
    bridge.fire("dictation", { kind: "transcribing" });
    expect(host.querySelectorAll(".dictation .notch-bars.bars-thinking > i")).toHaveLength(5);
    bridge.fire("dictation", { kind: "typed", words: 1, app: null });
    expect(host.querySelector(".dictation .notch-bars")).toBeNull();
    expect(line()).toBe("Typed 1 word into the focused window");
  });

  it("a refusal from typing shows the input host's own sentence, and nothing added to it", () => {
    const detail = "Typing was blocked partway through (4/38 keystrokes delivered, Win32 error 5).";
    bridge.fire("dictation", { kind: "refused", reason: "typingFailed", detail });
    expect(line()).toBe("Couldn't type into that window.");
    expect(host.querySelector(".dictation-detail")?.textContent).toBe(detail);
    expect(row()?.textContent).not.toMatch(/nothing was typed/i);
  });

  it("COPY WHAT YOU SAID asks main and sends no text; it says Copied once main has copied", async () => {
    bridge.fire("dictation", { kind: "refused", reason: "focusMoved", detail: null });
    const chip = host.querySelector(".dictation .chip-button") as HTMLButtonElement;
    expect(chip.textContent).toBe("Copy what you said");
    await act(async () => {
      chip.click();
      await Promise.resolve();
    });
    expect(bridge.sent).toEqual(["copyDictation:[]"]);
    expect((host.querySelector(".dictation .chip-button") as HTMLButtonElement).textContent).toBe("Copied");
    expect((host.querySelector(".dictation .chip-button") as HTMLButtonElement).disabled).toBe(true);
  });

  it("the chip goes when main had nothing to copy (a new dictation started since)", async () => {
    bridge.copyReply.ok = false;
    bridge.fire("dictation", { kind: "refused", reason: "focusMoved", detail: null });
    await act(async () => {
      (host.querySelector(".dictation .chip-button") as HTMLButtonElement).click();
      await Promise.resolve();
    });
    expect(host.querySelector(".dictation .chip-button")).toBeNull();
  });

  it("only a refusal offers the chip", () => {
    for (const view of [{ kind: "typed", words: 2, app: null }, { kind: "nothing" }, { kind: "failed", sentence: "x" }]) {
      bridge.fire("dictation", view);
      expect(host.querySelector(".dictation .chip-button")).toBeNull();
    }
  });

  it("the instruction hotkey's show, or a reset, ends the dictation look: back to typing", () => {
    bridge.fire("dictation", { kind: "typed", words: 4, app: "Notepad" });
    bridge.fire("show");
    expect(kind()).toBe("typing");
    expect(row()).toBeNull();
    bridge.fire("dictation", { kind: "nothing" });
    bridge.fire("reset");
    expect(kind()).toBe("typing");
  });

  it("a dictation that ends idle puts nothing in the box (dictated words are not an instruction)", () => {
    bridge.fire("voiceState", "recording");
    bridge.fire("dictation", { kind: "dictating", app: null });
    bridge.fire("voiceState", "idle");
    bridge.fire("dictation", { kind: "typed", words: 3, app: null });
    expect(box().value).toBe("");
  });
});
