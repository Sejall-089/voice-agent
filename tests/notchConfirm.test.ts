import { describe, expect, it } from "vitest";
import {
  CONFIRM_MAX_FRACTION,
  CONFIRM_MIN_HEIGHT,
  CONFIRM_WIDTH,
  confirmBounds,
  confirmView,
  splitConfirmMessage,
  WAITING_FOR_OK,
  workingLine,
} from "../src/core/notch/confirm.ts";

// M39e. What the confirm window shows and where (core/notch/confirm.ts). Literal messages, in the
// shapes the planner's confirmSummary really builds (M21: the act settled before the dialog).

describe("splitConfirmMessage — question above the first blank line, the exact text below it", () => {
  it.each([
    // [message, question, text]
    ["Send to #social?\n\nShip it!", "Send to #social?", "Ship it!"],
    // The webhook note is on the question's second line (one break): it stays with the question.
    [
      "Send to #social via your Slack webhook?\nYour webhook posts to #general, not #social.\n\nShip it!",
      "Send to #social via your Slack webhook?\nYour webhook posts to #general, not #social.",
      "Ship it!",
    ],
    // A blank line INSIDE the text: only the first one splits.
    ["Send this reply to alex@example.com?\n\nHi Alex,\n\nThanks!\n\nSejal", "Send this reply to alex@example.com?", "Hi Alex,\n\nThanks!\n\nSejal"],
    // A chain's step label is part of the question.
    ["Step 2 of 3: Create this Linear issue in Engineering?\n\nLogin broken", "Step 2 of 3: Create this Linear issue in Engineering?", "Login broken"],
    // No blank line: all question.
    ["Change what I remember about #bugs?", "Change what I remember about #bugs?", ""],
    // Text that is itself empty after the blank line.
    ["Send?\n\n", "Send?", ""],
  ])("%j", (message, question, text) => {
    expect(splitConfirmMessage(message)).toEqual({ question, text });
  });

  // NOTHING IS DROPPED. Every message with a blank line is its two halves joined by one, character
  // for character; one without is all question.
  it.each([
    "Send to #social?\n\nShip it!",
    "Q?\n\n\n\nfour breaks, then text\n\n",
    "Q?\n\n  leading spaces kept\ttabs too\r\nand CRLF",
    "Send?\n\n<b>not markup</b> & \"quotes\" — and 😀",
    "no blank line\nat all",
  ])("keeps every character of %j", (message) => {
    const { question, text } = splitConfirmMessage(message);
    expect(message.includes("\n\n") ? `${question}\n\n${text}` : question).toBe(message);
  });
});

describe("confirmView", () => {
  it("carries the label as given and picks the service from the tool's registered name", () => {
    expect(confirmView("Send?\n\nHi", "Send reply", "sendReply")).toEqual({
      question: "Send?",
      text: "Hi",
      approveLabel: "Send reply",
      service: "gmail",
    });
    expect(confirmView("Q?", "Send", "sendMessage").service).toBe("slack");
    expect(confirmView("Q?", "Create issue", "linear__save_issue").service).toBe("linear");
    expect(confirmView("Q?", "Create issue", "github__create_issue").service).toBe("github");
    expect(confirmView("Q?", "Create event", "createEvent").service).toBe("calendar");
    expect(confirmView("Q?", "Change it", "remember").service).toBe("app");
    expect(confirmView("Q?", "Send", null).service).toBe("app");
  });
});

describe("workingLine — between the yes and the result", () => {
  it.each([
    ["Send", "Sending…"],
    ["Send reply", "Sending…"],
    ["Create issue", "Creating…"],
    ["Create event", "Creating…"],
    ["Move event", "Moving…"],
    ["Change it", "Changing…"],
    ["Save routine", "Saving…"],
    ["  Send  ", "Sending…"],
    ["Launch rocket", "Working on it…"],
    ["", "Working on it…"],
  ])("%j says %j", (label, line) => {
    expect(workingLine(label)).toBe(line);
  });

  it("the waiting line is fixed words", () => {
    expect(WAITING_FOR_OK).toBe("Waiting for your OK");
  });
});

describe("confirmBounds — centred in the work area, as tall as its page, within limits", () => {
  const AREA = { x: 0, y: 0, width: 1536, height: 816 };

  it("is CONFIRM_WIDTH wide and the page's height, centred", () => {
    expect(confirmBounds(AREA, 240)).toEqual({ x: (1536 - CONFIRM_WIDTH) / 2, y: (816 - 240) / 2, width: CONFIRM_WIDTH, height: 240 });
  });

  it("never shorter than the minimum, never taller than the fraction of the work area", () => {
    expect(confirmBounds(AREA, 20).height).toBe(CONFIRM_MIN_HEIGHT);
    expect(confirmBounds(AREA, 5000).height).toBe(Math.floor(816 * CONFIRM_MAX_FRACTION));
    expect(confirmBounds(AREA, Number.NaN).height).toBe(CONFIRM_MIN_HEIGHT);
    expect(confirmBounds(AREA, 240.2).height).toBe(241); // rounded up, so nothing is cut
  });

  it("uses the work area of the display it is given, offset and taskbar included", () => {
    // A second display to the left, with the taskbar at its top.
    const second = { x: -1920, y: 48, width: 1920, height: 1032 };
    const box = confirmBounds(second, 300);
    expect(box).toEqual({ x: -1920 + (1920 - CONFIRM_WIDTH) / 2, y: 48 + (1032 - 300) / 2, width: CONFIRM_WIDTH, height: 300 });
  });

  it("a work area narrower than the window: the window fits it", () => {
    expect(confirmBounds({ x: 0, y: 0, width: 400, height: 600 }, 200)).toMatchObject({ x: 0, width: 400 });
  });
});
