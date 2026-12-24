import { describe, expect, it } from "vitest";
import {
  CANCELLED_BY_YOU,
  CANCELLED_NOTHING_CREATED,
  CANCELLED_NOTHING_SAVED,
  CANCELLED_NOTHING_SENT,
  cancelledWording,
} from "../src/core/jobs/messages.ts";

// M39d: what a job cancelled at the gate says. "Nothing was sent" only where it is true — a LONE
// send stopped before its handler — chosen from the tool's own fixed label, never by a model.

describe("cancelledWording", () => {
  it("a lone send or create says nothing went out; anything else keeps the general wording", () => {
    const lone = (confirmLabel: string | undefined, confirmGated = true): string =>
      cancelledWording({ chained: false, confirmLabel, confirmGated });
    expect(lone("Send")).toBe(CANCELLED_NOTHING_SENT);
    expect(lone("Send reply")).toBe(CANCELLED_NOTHING_SENT);
    expect(lone("Create issue")).toBe(CANCELLED_NOTHING_CREATED);
    expect(lone("Create event")).toBe(CANCELLED_NOTHING_CREATED);
    expect(lone("Save routine")).toBe(CANCELLED_NOTHING_SAVED);
    expect(lone("Move event")).toBe(CANCELLED_BY_YOU);
    expect(lone("Change it")).toBe(CANCELLED_BY_YOU);
    // No label on a gated tool: the dialog's button would have said "Send", so it is a send.
    expect(lone(undefined, true)).toBe(CANCELLED_NOTHING_SENT);
    // No label and no confirm (stopped before the tier was known): nothing says it was a send.
    expect(lone(undefined, false)).toBe(CANCELLED_BY_YOU);
    // A word that only starts like one is not one.
    expect(lone("Sender check")).toBe(CANCELLED_BY_YOU);
    expect(lone("Creatething")).toBe(CANCELLED_BY_YOU);
  });

  it("A CHAIN KEEPS THE GENERAL WORDING, whatever the tool: its earlier steps may have done things", () => {
    for (const confirmLabel of ["Send", "Send reply", "Create issue", undefined]) {
      expect(cancelledWording({ chained: true, confirmLabel, confirmGated: true }), String(confirmLabel)).toBe(CANCELLED_BY_YOU);
    }
  });
});
