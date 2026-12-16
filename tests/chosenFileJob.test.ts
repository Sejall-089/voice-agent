import { describe, expect, it } from "vitest";
import { InMemoryActionLog } from "../src/core/actionLog.ts";
import { JobManager } from "../src/core/jobs/JobManager.ts";
import { InMemoryJobStore } from "../src/core/jobs/JobStore.ts";
import { NoopMemoryResolver } from "../src/core/memory/NoopMemoryResolver.ts";
import { captureContext, Planner } from "../src/core/planner.ts";
import { buildRegistry } from "../src/core/registry.ts";
import { InMemorySpeechStore } from "../src/core/speechStore.ts";
import type { DocumentReader } from "../src/core/types.ts";
import { createJobRunner } from "../src/main/jobs/JobRunner.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import { FakeElements } from "./FakeElements.ts";
import { FakeLLM } from "./FakeLLM.ts";
import { settle } from "./jobWorld.ts";

// M43c part 2. A file picked in the open-file dialog runs as an ordinary job: the real job runner and planner on
// MockShell, with the chosen path reaching readFile through `chosenFile` and nowhere else.

const PATH = "C:\\Users\\sejal\\SECRET-FOLDER\\Quarterly report.pdf";

function world() {
  const shell = new MockShell({ context: { selectedText: null, activeApp: null, activeWindowTitle: null } });
  const log = new InMemoryActionLog();
  const manager = new JobManager({ store: new InMemoryJobStore() });
  const llm = new FakeLLM({ kind: "none", text: "" }, "Revenue grew 12 percent.");
  const elements = new FakeElements({ trees: [], selection: { kind: "none", why: "nothing" } });
  const reads: string[] = [];
  const documents: DocumentReader = {
    read: async (path) => {
      reads.push(path);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { kind: "text", format: "pdf", text: "Revenue grew 12 percent.", truncated: false };
    },
  };
  const run = createJobRunner({
    manager,
    shell,
    log,
    speech: new InMemorySpeechStore(),
    capture: () => captureContext(shell, { hasOpenEmail: () => Promise.resolve(false) }),
    buildPlanner: (parts) =>
      new Planner(
        llm, parts.shell, buildRegistry({ gmail: false, pointing: true }), new NoopMemoryResolver(), parts.log,
        undefined, undefined, undefined, undefined, undefined, parts.speech, undefined, elements,
        undefined, () => Promise.resolve(), parts.chain, undefined, parts.gate, manager, undefined, parts.clipboard,
        undefined, documents,
      ),
  });
  return { shell, log, manager, llm, elements, reads, run };
}

describe("a chosen file runs as a job", () => {
  it("readFile reads the picked path for the words that offered the button; nothing is planned", async () => {
    const w = world();
    await w.run("what's in this file?", undefined, undefined, null, { chosenFile: PATH });
    await settle(20);
    expect(w.reads).toEqual([PATH]);
    expect(w.elements.fileAtReads).toEqual([PATH]);
    expect(w.elements.selectionReads).toBe(0);
    expect(w.llm.chooseCalls).toBe(0);
    expect(w.shell.results.at(-1)).toBe("Revenue grew 12 percent.");
    expect(w.log.entries.map((entry) => [entry.instruction, entry.tool, entry.status])).toEqual([["what's in this file?", "readFile", "ok"]]);
  });

  it("without a chosen file, the same words are planned as ever", async () => {
    const w = world();
    await w.run("what's in this file?");
    await settle(20);
    expect(w.llm.chooseCalls).toBeGreaterThan(0);
    expect(w.elements.fileAtReads).toEqual([]);
  });
});
