import { describe, expect, it } from "vitest";
import { canDieOnConnect, chooseNode } from "./nodeChoice.mts";

// scripts/vitest.mjs runs the tests on a Node that does not die when it opens a connection. The
// versions are literals, from reading deps/uv/src/win/tcp.c in each Node release.

describe("canDieOnConnect", () => {
  it.each(["22.22.0", "22.23.0", "24.0.0", "24.15.0", "v24.15.0", "25.0.0", "25.9.0", "26.0.0"])("Windows, Node %s: yes", (version) => {
    expect(canDieOnConnect("win32", version)).toBe(true);
  });

  it.each(["24.16.0", "24.17.0", "24.23.0", "26.1.0", "27.0.0"])("Windows, Node %s: no", (version) => {
    expect(canDieOnConnect("win32", version)).toBe(false);
  });

  it("other systems: never (the fault is in libuv's Windows code)", () => {
    expect(canDieOnConnect("linux", "24.15.0")).toBe(false);
    expect(canDieOnConnect("darwin", "24.15.0")).toBe(false);
  });
});

describe("chooseNode", () => {
  it("a good Node runs the tests itself and says nothing, Electron or not", () => {
    expect(chooseNode("win32", "24.16.0", "24.23.0")).toEqual({ run: "this-node" });
    expect(chooseNode("win32", "24.16.0", null)).toEqual({ run: "this-node" });
  });

  it("an affected Node hands over to Electron's, and says so", () => {
    const choice = chooseNode("win32", "24.15.0", "24.23.0");
    expect(choice.run).toBe("electron");
    expect("note" in choice && choice.note).toMatch(/24\.15\.0.*24\.23\.0/);
  });

  it.each([null, "24.15.0"])("no good Node to hand over to (Electron's: %s): runs, with a warning that tests may go missing", (electronNode) => {
    const choice = chooseNode("win32", "24.15.0", electronNode);
    expect(choice.run).toBe("this-node");
    expect("note" in choice && choice.note).toMatch(/^WARNING: .*Worker exited unexpectedly/);
  });
});
