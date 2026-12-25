import { describe, expect, it } from "vitest";
import { createDatabase } from "../../src/core/memory/db.ts";
import { SqliteRoutineStore } from "../../src/core/routines/RoutineStore.ts";
import { weekly } from "../../src/core/routines/schedule.ts";
import type { Routine } from "../../src/core/routines/RoutineStore.ts";

// What is kept about her routines (M47b), on the real SQLite.

const NEWS: Routine = {
  id: "r1", what: "tell me the top AI news, briefly", schedule: weekly([1, 5, 0], 540),
  sends: ["sendMessage", "linear__create_issue"], needsYou: true, paused: false, activeFrom: "2026-12-28 08:00",
};
const open = () => {
  const db = createDatabase(":memory:");
  return { db, store: new SqliteRoutineStore(db) };
};
const SLOT = "2026-12-28 09:00";

describe("a routine", () => {
  it("comes back exactly as it was saved, with no sends too", () => {
    const { store } = open();
    store.add(NEWS, 1);
    store.add({ ...NEWS, id: "r2", sends: [], needsYou: false, paused: true }, 2);
    expect(store.list()).toEqual([NEWS, { ...NEWS, id: "r2", sends: [], needsYou: false, paused: true }]);
    expect(store.get("r1")).toEqual(NEWS);
    expect(store.get("nobody")).toBeNull();
  });
  it("one saved before part 2 is read as it was, and stays so until it is edited", () => {
    const { db, store } = open();
    db.exec(`INSERT INTO routines (id, what, days, time, sends, paused, active_from, created_at) VALUES ('old', 'the news', '1,5,0', 540, '', 0, '2026-12-28 08:00', 1)`);
    expect(store.get("old")).toMatchObject({ schedule: { rule: { kind: "week", days: [1, 5, 0], every: 1, from: "" }, times: [540] }, needsYou: false });
  });
  // An older version of the app reads `days` alone: it must find no day to run one on, rather than the wrong ones.
  it("a new or edited one leaves the old columns empty", () => {
    const { db, store } = open();
    const twice = { rule: { kind: "month", day: 1 }, times: [540, 1080] } as const;
    store.add({ ...NEWS, schedule: twice }, 1);
    const columns = () => db.prepare("SELECT days, time FROM routines").all();
    expect(columns()).toEqual([{ days: "", time: 0 }]);
    db.exec("UPDATE routines SET days = '1', time = 540, schedule = NULL");
    store.edit("r1", { ...NEWS, schedule: twice });
    expect(columns()).toEqual([{ days: "", time: 0 }]);
    expect(store.get("r1")!.schedule).toEqual(twice);
  });
  it("is edited, paused and resumed, each from the moment given", () => {
    const { store } = open();
    store.add(NEWS, 1);
    store.edit("r1", { what: "the weather", schedule: weekly([2], 60), sends: [], needsYou: false, activeFrom: "2026-12-28 10:00" });
    expect(store.get("r1")).toEqual({ ...NEWS, what: "the weather", schedule: weekly([2], 60), sends: [], needsYou: false, activeFrom: "2026-12-28 10:00" });
    store.setPaused("r1", true, "2026-12-28 11:00");
    expect(store.get("r1")).toMatchObject({ paused: true, activeFrom: "2026-12-28 11:00" });
    expect(store.edit("nobody", { what: "x", schedule: weekly([1], 1), sends: [], needsYou: false, activeFrom: "" })).toBe(false);
  });
  it("is deleted with its runs, and nobody else's", () => {
    const { db, store } = open();
    store.add(NEWS, 1);
    store.add({ ...NEWS, id: "r2" }, 2);
    store.claim("r1", SLOT, "running", 5);
    store.claim("r2", SLOT, "running", 5);
    expect(store.remove("r1")).toBe(true);
    expect(store.list().map((routine) => routine.id)).toEqual(["r2"]);
    expect(db.prepare("SELECT routine_id FROM routine_runs").all()).toEqual([{ routine_id: "r2" }]);
  });
});

describe("never twice", () => {
  it("a slot is claimed once, whatever became of it", () => {
    const { store } = open();
    const first = store.claim("r1", SLOT, "running", 5);
    expect(first).not.toBeNull();
    expect(store.claim("r1", SLOT, "running", 6)).toBeNull();
    store.settle(first!, "failed");
    expect(store.claim("r1", SLOT, "running", 7)).toBeNull();
    // Another routine's same time, and the same routine's next day, are their own.
    expect(store.claim("r2", SLOT, "running", 7)).not.toBeNull();
    expect(store.claim("r1", "2026-12-29 09:00", "running", 8)).not.toBeNull();
    expect([store.hasRun("r1", SLOT), store.hasRun("r1", "2026-12-30 09:00")]).toEqual([true, false]);
  });
  it("what was going when the app stopped is interrupted, and still claimed", () => {
    const { store } = open();
    store.claim("r1", "2026-12-25 09:00", "missed", 1);
    store.claim("r1", SLOT, "running", 5);
    expect(store.interruptRunning()).toBe(1);
    expect(store.lastRun("r1")).toMatchObject({ slot: SLOT, outcome: "interrupted" });
    expect(store.claim("r1", SLOT, "running", 6)).toBeNull();
  });
  it("a run ends once: a late word about one already replaced changes nothing", () => {
    const { store } = open();
    const run = store.claim("r1", SLOT, "running", 5)!;
    store.settle(run, "replaced");
    store.settle(run, "expired");
    expect(store.lastRun("r1")?.outcome).toBe("replaced");
    expect(store.lastRun("r2")).toBeNull();
  });
});
