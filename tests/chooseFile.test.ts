import { describe, expect, it } from "vitest";
import { onChooseFile } from "../src/main/chooseFile.ts";

// M43c part 2. "Choose a file…" (src/main/chooseFile.ts). The dialog is faked asynchronously, as the real one is
// (Electron's dialog.showOpenDialog resolves when the person picks or cancels).

const WORDS = "what's in this file?";
const PATH = "C:\\Users\\sejal\\SECRET-FOLDER\\Budget notes.pdf";

function world(opts: { offer?: string | null; picked?: string | null | Error } = {}) {
  const lines: string[] = [];
  const runs: [string, string][] = [];
  let picks = 0;
  let offer = opts.offer === undefined ? WORDS : opts.offer;
  const shell = {
    takeFileChoice: () => {
      const words = offer;
      offer = null;
      return words;
    },
  };
  const pick = async (): Promise<string | null> => {
    picks += 1;
    await new Promise((resolve) => setTimeout(resolve, 10));
    const picked = opts.picked === undefined ? PATH : opts.picked;
    if (picked instanceof Error) throw picked;
    return picked;
  };
  const press = (fromBar = true) =>
    onChooseFile({ fromBar, shell, pick, run: (words, path) => void runs.push([words, path]), log: (line) => void lines.push(line) });
  return { lines, runs, press, picks: () => picks };
}

describe("onChooseFile", () => {
  it("the press opens the dialog and the file picked runs as a job for the words that offered it", async () => {
    const w = world();
    await w.press();
    expect(w.picks()).toBe(1);
    expect(w.runs).toEqual([[WORDS, PATH]]);
    expect(w.lines).toEqual(["[main] choose file: the dialog opened", "[main] choose file: a file was chosen"]);
  });

  it("never opens the dialog for a press from anything but the bar", async () => {
    const w = world();
    await w.press(false);
    expect(w.picks()).toBe(0);
    expect(w.runs).toEqual([]);
    expect(w.lines).toEqual([]);
  });

  it("never opens the dialog with no offer on screen (a stale or forged press)", async () => {
    const w = world({ offer: null });
    await w.press();
    expect(w.picks()).toBe(0);
    expect(w.runs).toEqual([]);
    expect(w.lines).toEqual(["[main] choose file ignored: no offer on screen"]);
  });

  it("a second press of the same offer opens nothing more", async () => {
    const w = world();
    await Promise.all([w.press(), w.press()]);
    expect(w.picks()).toBe(1);
    expect(w.runs.length).toBe(1);
  });

  it("a cancel runs nothing and says so in the log", async () => {
    const w = world({ picked: null });
    await w.press();
    expect(w.runs).toEqual([]);
    expect(w.lines).toEqual(["[main] choose file: the dialog opened", "[main] choose file: cancelled"]);
  });

  it("a dialog that fails runs nothing, and the log has no error text", async () => {
    const w = world({ picked: new Error(`could not open ${PATH}`) });
    await w.press();
    expect(w.runs).toEqual([]);
    expect(w.lines.at(-1)).toBe("[main] choose file: the dialog failed");
  });

  it("the log never names the file or its folder", async () => {
    const w = world();
    await w.press();
    expect(w.lines.join("\n")).not.toMatch(/SECRET|Budget|sejal/);
  });
});
