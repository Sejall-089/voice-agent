import { afterEach, describe, expect, it, vi } from "vitest";
import { SqliteJobStore } from "../src/core/jobs/JobStore.ts";
import { createDatabase } from "../src/core/memory/db.ts";
import type { Screenshot } from "../src/core/screen/screenshot.ts";
import { jobWorld, settle } from "./jobWorld.ts";

// M36. The screenshot goes to the model and NOWHERE ELSE: not the job store (which survives a
// restart), not the action log (fed back to the model as earlier turns), not the console (which
// B5's file log keeps). Through the real JobRunner, Planner and SQLite job store, with the
// console captured.

const PIXELS = "SCREEN-PIXELS-SENTINEL-c29tZSBwaXhlbHM";
const SHOT: Screenshot = { mime: "image/jpeg", base64: PIXELS, width: 1280, height: 720 };

afterEach(() => {
  vi.restoreAllMocks();
});

function captureConsole(): string[] {
  const lines: string[] = [];
  for (const method of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      lines.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    });
  }
  return lines;
}

describe("the screenshot reaches the model and nothing else", () => {
  it("answered from the screen: the model saw it; the job store, action log and console did not", async () => {
    const db = createDatabase(":memory:");
    const w = jobWorld({
      script: { "what's this error?": { kind: "none", text: "It says the file is read-only." } },
      tools: [],
      store: new SqliteJobStore(db),
      withScreen: true,
      shell: { screenshot: SHOT },
    });
    const lines = captureConsole();

    w.shell.beginScreenCapture();
    await w.run("what's this error?", "spoken");
    await settle();

    // It did reach the model — so the checks below are not passing because nothing was captured.
    expect(w.llm.contexts[0]?.screen).toEqual(SHOT);
    expect(w.shell.results.at(-1)).toBe("It says the file is read-only.");

    const jobRows = db.prepare("SELECT * FROM jobs").all();
    expect(jobRows.length).toBeGreaterThan(0);
    expect(JSON.stringify(jobRows)).not.toContain(PIXELS);
    expect(JSON.stringify(w.log.entries)).not.toContain(PIXELS);
    expect(lines.join("\n")).not.toContain(PIXELS);
    // The console says how big it was, and nothing more.
    // A real (if tiny) picture is never reported as "0 KB".
    expect(lines.some((line) => line.includes("screen: 1 KB; app: none]"))).toBe(true);
  });

  it("with the setting off, nothing is captured and the model is sent no screen", async () => {
    const w = jobWorld({
      script: { "what's this error?": { kind: "none", text: "I can't see your screen." } },
      tools: [],
      withScreen: true,
      shell: { screenshot: SHOT, seeScreen: () => false },
    });
    const lines = captureConsole();

    w.shell.beginScreenCapture();
    await w.run("what's this error?", "spoken");
    await settle();

    expect(w.shell.screenCaptures).toBe(0);
    expect(w.llm.contexts[0]).toBeDefined();
    expect("screen" in w.llm.contexts[0]!).toBe(false);
    // M36 fix (H5): the model is told the setting is off, and the console says "off", not "none".
    expect(w.llm.contexts[0]!.screenOff).toBe(true);
    expect(lines.some((line) => line.includes("screen: off; app: none]"))).toBe(true);
    expect(lines.some((line) => line.includes("screen: none; app: none]"))).toBe(false);
  });

  // M36 fix (H5c): a question about the screen, the setting off: the clipboard is withheld and the
  // console says so; an explicit "rewrite this" in the same state still sends it.
  it("with the setting off, a screen question's console line says the clipboard was withheld", async () => {
    const w = jobWorld({
      script: {
        "what's on my screen": { kind: "none", text: "I can't see your screen." },
        "rewrite this more formally": { kind: "none", text: "Done." },
      },
      tools: [],
      withScreen: true,
      shell: { clipboard: "copied text", seeScreen: () => false },
    });
    const lines = captureConsole();

    await w.run("what's on my screen", "spoken");
    await settle();
    await w.run("rewrite this more formally", "spoken");
    await settle();

    expect(w.llm.contexts[0]?.selectedText).toBeNull();
    expect(lines.some((line) => line.includes("clipboard: withheld (screen question, screen off)"))).toBe(true);
    expect(w.llm.contexts[1]?.selectedText).toBe("copied text");
    expect(lines.some((line) => line.includes("clipboard: 11 chars"))).toBe(true);
  });

  it("with the setting on but no picture taken: 'none', and the model is not told it is off", async () => {
    const w = jobWorld({
      script: { "what's this error?": { kind: "none", text: "It says access is denied." } },
      tools: [],
      withScreen: true,
      shell: { seeScreen: () => true },
    });
    const lines = captureConsole();

    // No hotkey press, so nothing was started: a missing picture, not a setting.
    await w.run("what's this error?", "spoken");
    await settle();

    expect("screenOff" in w.llm.contexts[0]!).toBe(false);
    expect(lines.some((line) => line.includes("screen: none; app: none]"))).toBe(true);
  });
});
