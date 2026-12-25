import { describe, expect, it } from "vitest";
import { buttonFor, CHOOSE_FILE, fileChoiceOf, lookForStatus, readSettingsTarget, resultHoldMs, setupButton, splitSent, type ResultLook } from "../src/core/notch/look.ts";
import type { ActionStatus } from "../src/core/types.ts";

// M39b. The colour rule, decided from the status the app logged (core/notch/look.ts).

describe("lookForStatus: red broke, grey can't do, else the answer", () => {
  const cases: [ActionStatus, string][] = [
    ["ok", "answer"],
    ["answered", "answer"],
    ["error", "error"],
    ["refused", "cantDo"],
    ["no_tool", "cantDo"],
    ["cancelled", "cantDo"],
    ["expired", "cantDo"],
  ];
  for (const [status, kind] of cases) {
    it(`${status} -> ${kind}`, () => {
      expect(lookForStatus(status).kind).toBe(kind);
    });
  }
});

describe("setupButton", () => {
  it("Slack, Linear and GitHub open their own Accounts card", () => {
    expect(setupButton("slack")).toEqual({ label: "Set up", target: { page: "accounts", card: "slack" } });
    expect(setupButton("linear")).toEqual({ label: "Set up", target: { page: "accounts", card: "linear" } });
    expect(setupButton("github")).toEqual({ label: "Set up", target: { page: "accounts", card: "github" } });
  });
  it("Gmail and Notion both open the Chrome card", () => {
    expect(setupButton("gmail").target).toEqual({ page: "accounts", card: "chrome" });
    expect(setupButton("notion").target).toEqual({ page: "accounts", card: "chrome" });
  });
  it("Pointing is turned on, on Voice and privacy", () => {
    expect(setupButton("pointing")).toEqual({ label: "Turn on", target: { page: "voice-privacy", card: "pointing" } });
  });
  it("Google Calendar opens the Google card", () => {
    expect(setupButton("email")).toEqual({ label: "Set up", target: { page: "accounts", card: "google" } });
    expect(setupButton("calendar")).toEqual({ label: "Set up", target: { page: "accounts", card: "google" } });
  });
});

describe("readSettingsTarget: only targets the app makes", () => {
  it("accepts a known page and card", () => {
    expect(readSettingsTarget({ page: "accounts", card: "slack" })).toEqual({ page: "accounts", card: "slack" });
    expect(readSettingsTarget({ page: "voice-privacy", card: "pointing" })).toEqual({ page: "voice-privacy", card: "pointing" });
  });
  it("refuses anything else", () => {
    for (const bad of [null, "accounts", { page: "accounts" }, { page: "elsewhere", card: "slack" }, { page: "accounts", card: "../x" }, { page: "accounts", card: 5 }]) {
      expect(readSettingsTarget(bad)).toBeNull();
    }
  });
});

// M39i pass 2 (P2). A send's result split where its tool put the break: the outcome, then the
// text that was sent. The tool declares the shape (resultShape: "sent"); this only finds the break.
describe("splitSent: the outcome, then the exact text sent", () => {
  it("splits at the first blank line", () => {
    expect(splitSent("Sent to #social.\n\nShip it on Friday.")).toEqual({ outcome: "Sent to #social.", sent: "Ship it on Friday." });
  });
  it("keeps the webhook's note (one line break) with the outcome", () => {
    const note = "(You asked for #help. A webhook posts to its own channel and ignores this.)";
    expect(splitSent(`Sent to #social via your Slack webhook.\n${note}\n\nhello`)).toEqual({
      outcome: `Sent to #social via your Slack webhook.\n${note}`,
      sent: "hello",
    });
  });
  it("keeps the sent text's own blank lines and lists, unchanged", () => {
    const body = "Standup:\n\n- shipped the notch\n- fixed the roll\n\nThanks";
    expect(splitSent(`Sent.\n\n${body}`)?.sent).toBe(body);
  });
  it("accepts Windows line breaks and a blank line with spaces in it", () => {
    expect(splitSent("Sent.\r\n  \r\nhello")).toEqual({ outcome: "Sent.", sent: "hello" });
  });
  it("is null when nothing follows the outcome, or there is no outcome", () => {
    expect(splitSent("Sent to #social.")).toBeNull();
    expect(splitSent("Sent to #social.\n\n   ")).toBeNull();
    expect(splitSent("\n\nhello")).toBeNull();
  });
});

// M42 live finding F1: the update offer closed after the usual 12 s, before its button was pressed.
describe("resultHoldMs: a minute for the update offer, 12 s for the rest", () => {
  it("holds the update offer for 60 s", () => {
    expect(resultHoldMs({ kind: "update" })).toBe(60_000);
  });
  it("keeps 12 s for every other look, and for none", () => {
    const looks: ResultLook[] = [{ kind: "answer" }, { kind: "error" }, { kind: "cantDo" }, { kind: "overLimit" }, { kind: "firstRun" }, { kind: "notSetUp", features: [] }];
    for (const look of looks) {
      expect(resultHoldMs(look)).toBe(12_000);
    }
    expect(resultHoldMs(undefined)).toBe(12_000);
  });
});

// M43c part 2. readFile's no-file reply, and the words main keeps for its button.
describe("the chooseFile look", () => {
  const OFFER: ResultLook = { kind: "chooseFile", words: "what's in this file?" };

  it("holds 30 s, long enough to reach the button", () => {
    expect(resultHoldMs(OFFER)).toBe(30_000);
  });

  it("only that look offers a file choice, and it offers the words it carries", () => {
    expect(fileChoiceOf(OFFER)).toBe("what's in this file?");
    for (const look of [undefined, { kind: "answer" }, { kind: "cantDo" }, { kind: "error" }, { kind: "update" }] as const) {
      expect(fileChoiceOf(look)).toBeNull();
    }
  });

  it("gets no Settings button: the page draws its own, labelled by the app", () => {
    expect(buttonFor(OFFER)).toBeNull();
    expect(CHOOSE_FILE).toBe("Choose a file…");
  });
});
