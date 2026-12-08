import { describe, expect, it } from "vitest";
import { lookForStatus, readSettingsTarget, setupButton } from "../src/core/notch/look.ts";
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
    expect(setupButton("slack", true)).toEqual({ label: "Set up", target: { page: "accounts", card: "slack" } });
    expect(setupButton("linear", true)).toEqual({ label: "Set up", target: { page: "accounts", card: "linear" } });
    expect(setupButton("github", true)).toEqual({ label: "Set up", target: { page: "accounts", card: "github" } });
  });
  it("Gmail and Notion both open the Chrome card", () => {
    expect(setupButton("gmail", true)?.target).toEqual({ page: "accounts", card: "chrome" });
    expect(setupButton("notion", true)?.target).toEqual({ page: "accounts", card: "chrome" });
  });
  it("Pointing is turned on, on Voice and privacy", () => {
    expect(setupButton("pointing", true)).toEqual({ label: "Turn on", target: { page: "voice-privacy", card: "pointing" } });
  });
  it("Google Calendar has no button in the packaged app", () => {
    expect(setupButton("calendar", true)).toBeNull();
    expect(setupButton("calendar", false)).not.toBeNull();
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
