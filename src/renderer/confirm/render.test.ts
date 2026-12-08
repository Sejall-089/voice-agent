// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ConfirmView } from "../../core/notch/confirm.ts";
import { splitConfirmMessage } from "../../core/notch/confirm.ts";
import { bindConfirmKeys, CANCEL_LABEL, renderConfirm } from "./render.ts";

// M39e. What the confirm window's page actually DRAWS, and what its keys do (CLAUDE.md: a log
// line proves what the app decided, not what the user saw — so this inspects the DOM, clicks its
// buttons and presses its keys). Whether the window is in front is a real-window fact: the recon
// and the M39 checklist.

const VIEW: ConfirmView = {
  question: "Send to #social via your Slack webhook?",
  text: "Ship it!",
  approveLabel: "Send",
  service: "slack",
};

function draw(view: ConfirmView = VIEW) {
  const root = document.createElement("div");
  document.body.replaceChildren(root);
  const answers: boolean[] = [];
  const answer = renderConfirm(root, view, { onAnswer: (approved) => void answers.push(approved) });
  const cancel = root.querySelector<HTMLButtonElement>(".confirm-cancel");
  const approve = root.querySelector<HTMLButtonElement>(".confirm-approve");
  if (cancel === null || approve === null) throw new Error("buttons missing");
  return { root, answers, answer, cancel, approve };
}

// The keys are bound on the document, which jsdom keeps for the whole file: each page unbinds the
// previous one's first, so no test hears another's keys.
let unbind: (() => void) | null = null;
function withKeys(view: ConfirmView = VIEW) {
  unbind?.();
  const doc = document;
  (doc.activeElement as HTMLElement | null)?.blur?.();
  const root = doc.createElement("div");
  doc.body.replaceChildren(root);
  const answers: boolean[] = [];
  const answer = renderConfirm(root, view, { onAnswer: (approved) => void answers.push(approved) });
  unbind = bindConfirmKeys(doc, answer);
  const press = (key: string): KeyboardEvent => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    (doc.activeElement ?? doc.body).dispatchEvent(event);
    return event;
  };
  return {
    doc,
    root,
    answers,
    press,
    cancel: root.querySelector<HTMLButtonElement>(".confirm-cancel")!,
    approve: root.querySelector<HTMLButtonElement>(".confirm-approve")!,
    text: root.querySelector<HTMLElement>(".confirm-text"),
  };
}

describe("the confirm page — what it shows", () => {
  it("the service's icon, the question, the exact text, then Cancel and the tool's word", () => {
    const { root } = draw();
    const icon = root.querySelector(".confirm-head > .service-logo");
    expect(icon?.getAttribute("data-service")).toBe("slack");
    expect(root.querySelector(".confirm-question")?.textContent).toBe(VIEW.question);
    expect(root.querySelector(".confirm-text")?.textContent).toBe(VIEW.text);
    const buttons = [...root.querySelectorAll("button")].map((button) => button.textContent);
    expect(buttons).toEqual([CANCEL_LABEL, "Send"]);
    expect(CANCEL_LABEL).toBe("Cancel");
    // No title, no subtitle: nothing else carries words.
    expect(root.querySelectorAll("h1, h2, h3, .subtitle, .title")).toHaveLength(0);
  });

  it("the tool's own word, whatever it is", () => {
    for (const label of ["Create issue", "Send reply", "Move event", "Change it"]) {
      const { approve } = draw({ ...VIEW, approveLabel: label });
      expect(approve.textContent).toBe(label);
    }
  });

  it("is a dialog to a screen reader, named by its question and described by its text", () => {
    const { root } = draw();
    expect(root.getAttribute("role")).toBe("alertdialog");
    expect(document.getElementById(root.getAttribute("aria-labelledby") ?? "")?.textContent).toBe(VIEW.question);
    expect(document.getElementById(root.getAttribute("aria-describedby") ?? "")?.textContent).toBe(VIEW.text);
  });

  it("no text: no text pane", () => {
    const { root } = draw({ ...VIEW, text: "" });
    expect(root.querySelector(".confirm-text")).toBeNull();
    expect(root.hasAttribute("aria-describedby")).toBe(false);
  });

  it("M39g: the red approve button only when the view asks for it, and Cancel is never red", () => {
    expect(draw(VIEW).approve.classList.contains("danger")).toBe(false);
    const red = draw({ ...VIEW, approveLabel: "Delete everything", tone: "danger" });
    expect(red.approve.classList.contains("danger")).toBe(true);
    expect(red.root.querySelector(".confirm-cancel")?.classList.contains("danger")).toBe(false);
  });

  it("the app's own mark when the tool has no service", () => {
    const { root } = draw({ ...VIEW, service: "app" });
    expect(root.querySelector(".confirm-head > svg.confirm-icon-app")).not.toBeNull();
    expect(root.querySelector("img")).toBeNull();
  });

  // EVERYTHING IS TEXT, NEVER MARKUP: the question and the text can quote an email, a page or a
  // server. And EVERY CHARACTER of the message is on the page.
  it("draws hostile text as text, and every character of the message is on the page", () => {
    const message =
      'Send to #x?\nYour webhook posts to #general, not #x.\n\n<img src=x onerror="alert(1)"><b>bold</b> & "quotes"\n\n  indented\ttab — 😀\r\nCRLF';
    const { question, text } = splitConfirmMessage(message);
    const { root } = draw({ ...VIEW, question, text });
    expect(root.querySelectorAll("b")).toHaveLength(0);
    expect(root.querySelectorAll("img:not(.service-logo)")).toHaveLength(0);
    const shownQuestion = root.querySelector(".confirm-question")?.textContent ?? "";
    const shownText = root.querySelector(".confirm-text")?.textContent ?? "";
    expect(`${shownQuestion}\n\n${shownText}`).toBe(message);
  });
});

describe("the confirm page — the buttons", () => {
  it("the approve button approves, Cancel cancels", () => {
    const yes = draw();
    yes.approve.click();
    expect(yes.answers).toEqual([true]);
    const no = draw();
    no.cancel.click();
    expect(no.answers).toEqual([false]);
  });

  it("answers ONCE: both buttons are disabled after the first, and nothing more is sent", () => {
    const { answers, approve, cancel, answer } = draw();
    cancel.click();
    approve.click();
    answer(true);
    expect(answers).toEqual([false]);
    expect(approve.disabled).toBe(true);
    expect(cancel.disabled).toBe(true);
  });

  it("TAB ORDER is Cancel, then the action, and nothing else: the text pane is out of it", () => {
    const { root } = draw({ ...VIEW, text: "a long text that scrolls" });
    const focusable = [...root.querySelectorAll<HTMLElement>("button, a[href], input, textarea, select, [tabindex]")].filter(
      (node) => node.tabIndex >= 0,
    );
    expect(focusable.map((node) => node.textContent)).toEqual(["Cancel", "Send"]);
    expect(root.querySelector<HTMLElement>(".confirm-text")?.tabIndex).toBe(-1);
    // Plain buttons: never a submit that a form could fire.
    for (const button of root.querySelectorAll("button")) expect(button.type).toBe("button");
  });
});

describe("the confirm page — the keys (Cancel is the default)", () => {
  it("Esc is Cancel, wherever the keyboard is", () => {
    for (const where of ["nothing", "cancel", "approve"] as const) {
      const page = withKeys();
      if (where === "cancel") page.cancel.focus();
      if (where === "approve") page.approve.focus();
      const event = page.press("Escape");
      expect(page.answers, where).toEqual([false]);
      expect(event.defaultPrevented, where).toBe(true);
    }
  });

  it("Enter with NOTHING focused is Cancel — a stray Enter sends nothing", () => {
    const page = withKeys();
    expect(page.doc.activeElement).toBe(page.doc.body);
    page.press("Enter");
    expect(page.answers).toEqual([false]);
  });

  it("Enter in the text pane is Cancel too", () => {
    const page = withKeys();
    page.text?.focus();
    page.press("Enter");
    expect(page.answers).toEqual([false]);
  });

  it("Enter on a FOCUSED BUTTON is left to that button (its own click answers): the key handler sends nothing", () => {
    for (const which of ["cancel", "approve"] as const) {
      const page = withKeys();
      page[which].focus();
      const event = page.press("Enter");
      expect(page.answers, which).toEqual([]);
      expect(event.defaultPrevented, which).toBe(false);
    }
  });

  it("other keys do nothing", () => {
    const page = withKeys();
    for (const key of ["a", " ", "Tab", "y", "ArrowRight"]) page.press(key);
    expect(page.answers).toEqual([]);
  });
});

describe("focus style F (theme.css) — never a ring, on every window's buttons", () => {
  const theme = readFileSync("src/renderer/theme.css", "utf8");
  const rule = (selector: string): string => {
    const at = theme.indexOf(`${selector} {`);
    if (at === -1) return "";
    return theme.slice(at, theme.indexOf("}", at));
  };

  it("lifts 2px, glows in the button's own colour, lights its top, and draws no outline", () => {
    const focus = rule("button:focus-visible");
    expect(focus).toContain("outline: none");
    expect(focus).toContain("transform: translateY(-2px)");
    expect(focus).toContain("var(--btn-glow)");
    expect(focus).toContain("linear-gradient(to bottom");
    expect(rule("button:focus")).toContain("outline: none");
  });

  it("the settings window no longer rings its buttons", () => {
    const settings = readFileSync("src/renderer/settings/settings.css", "utf8");
    const ring = /([^{}]*)\{\s*(?:\/\*[^*]*\*\/\s*)?outline: 2px solid/.exec(settings)?.[1] ?? "";
    expect(ring).not.toMatch(/(^|,)\s*button:focus-visible/);
  });

  it("the confirm's two buttons each set their own glow", () => {
    const html = readFileSync("src/renderer/confirm.html", "utf8");
    expect(/\.confirm-cancel \{[^}]*--btn-glow/.test(html)).toBe(true);
    expect(/\.confirm-approve \{[^}]*--btn-glow/.test(html)).toBe(true);
  });
});
