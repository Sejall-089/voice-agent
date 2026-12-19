// M44b: the engine's own show-mode check, behind the menu's. With the menu as built, an acting tool can never be
// named in "Show me" (tests/task/loop.test.ts). Here the menu is made to offer one anyway, so the check that
// stands behind it can be seen to hold: nothing acts, and the run stops.
import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/core/task/menus.ts", async (original) => {
  const real = await original<typeof import("../../src/core/task/menus.ts")>();
  return {
    ...real,
    // A broken menu: every mode is offered every registered tool.
    menuFor: (_mode: "show" | "do", registered: readonly import("../../src/core/types.ts").Tool[]) => [
      ...registered.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
      real.DONE_TOOL,
      real.CANNOT_TOOL,
    ],
  };
});

const { runTask, NOT_IN_THIS_MODE, endSentence } = await import("../../src/core/task/engine.ts");
const { OPEN_GATE } = await import("../../src/core/jobs/gate.ts");
const { TaskLock } = await import("../../src/core/task/lock.ts");
const { FakeTaskModel, FakeTaskWindow, call, fixtureWindow, taskTool } = await import("../fakes/task.ts");

describe("the engine's own show-mode check", () => {
  it("refuses an acting tool in show mode even when the menu offered it", async () => {
    const steps: string[] = [];
    const lines: string[] = [];
    const end = await runTask({
      instruction: "show me how to turn on word wrap",
      goal: "turn on word wrap",
      mode: "show",
      setup: {
        model: new FakeTaskModel([call("pressControl", { number: 12 })]),
        window: new FakeTaskWindow([fixtureWindow("notepad")]),
        tools: [taskTool("pointTo"), taskTool("pressControl")],
        facts: () => Promise.resolve({ pointing: true, english: true, browser: "none", tab: null, ownInFront: false }),
        lock: new TaskLock(),
        log: (line) => lines.push(line),
      },
      gate: OPEN_GATE,
      now: () => 0,
      runStep: async (tool) => {
        steps.push(tool.name);
        return { status: "ok", tool: tool.name, result: "Done." };
      },
    });
    expect(steps).toEqual([]);
    expect(end).toEqual({ kind: "failed", why: "mode", steps: 0 });
    expect(endSentence(end)).toBe(`${NOT_IN_THIS_MODE} Nothing was done.`);
    expect(lines.at(-1)).toContain("outcome refused (mode)");
  });
});
