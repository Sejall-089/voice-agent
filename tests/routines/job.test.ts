import { describe, expect, it } from "vitest";
import { JobManager } from "../../src/core/jobs/JobManager.ts";
import type { JobChange } from "../../src/core/jobs/JobManager.ts";
import { SqliteJobStore } from "../../src/core/jobs/JobStore.ts";
import { EXPIRED, EXPIRY_MS, REPLACED_BY_NEXT_RUN } from "../../src/core/jobs/messages.ts";
import { createDatabase } from "../../src/core/memory/db.ts";

// A routine's run as a job (M47b): it starts behind her, waits a day, and gives way to its next run.

const HOUR = 60 * 60 * 1000;
function world() {
  const clock = { now: 1_000_000 };
  const db = createDatabase(":memory:");
  let seq = 0;
  const manager = new JobManager({ store: new SqliteJobStore(db), now: () => clock.now, newId: () => `j${(seq += 1)}` });
  const changes: JobChange[] = [];
  manager.onChange((change) => changes.push(change));
  return { clock, db, manager, changes };
}
const run = (manager: JobManager, routineId = "r1", note: string | null = null): string =>
  manager.submitRoutine("tell me the news", { routineId, note });

describe("a routine's run starts behind her", () => {
  it("in the background, leaving the job she is in front of where it is", () => {
    const { manager, changes } = world();
    const hers = manager.submit("summarize this");
    const id = run(manager, "r1", "Late: this was for 9:00 AM.");
    expect(manager.get(id)).toMatchObject({ attached: false, background: true, state: "running", routineId: "r1", note: "Late: this was for 9:00 AM." });
    expect(manager.isAttached(hers)).toBe(true);
    expect(changes.some((change) => change.type === "detached")).toBe(false);
    expect(manager.views().map((job) => job.id)).toEqual([id]);
  });
  it("with nobody at the bar too: it never takes it", () => {
    const { manager } = world();
    run(manager);
    expect(manager.hasAttached()).toBe(false);
  });
  it("a job she asks for is still attached, and belongs to no routine", () => {
    const { manager } = world();
    expect(manager.get(manager.submit("hi"))).toMatchObject({ attached: true, background: false, routineId: null, note: null });
  });
  it("its routine is written down with it", () => {
    const { db, manager } = world();
    run(manager);
    manager.submit("hi");
    expect(db.prepare("SELECT id, routine_id FROM jobs ORDER BY id").all()).toEqual([{ id: "j1", routine_id: "r1" }, { id: "j2", routine_id: null }]);
  });
});

describe("how long a run waits for her yes", () => {
  it("a day, where a job of hers still waits half an hour; each says how long", async () => {
    const { clock, manager } = world();
    const routine = run(manager);
    const hers = manager.submit("send it");
    manager.detachAttached("hotkey");
    const answers = [routine, hers].map((id) => manager.gateFor(id).beforeConfirm());

    clock.now += EXPIRY_MS;
    expect(manager.expireDue()).toBe(1);
    expect([manager.get(hers)?.state, manager.get(routine)?.state]).toEqual(["expired", "needs-you"]);
    expect(manager.gateFor(hers).expiredText?.()).toBe(EXPIRED);

    clock.now = 1_000_000 + 24 * HOUR - 1;
    expect(manager.expireDue()).toBe(0);
    clock.now += 1;
    // At the click as on the timer.
    expect(manager.resume(routine)).toBe("expired");
    expect(manager.gateFor(routine).expiredText?.()).toBe("That waited 24 hours for you and nobody answered, so it expired. It was not run.");
    expect((await Promise.all(answers)).map((entry) => entry.answer)).toEqual(["expired", "expired"]);
  });
  it("the half-hour sentence is what it always was", () => {
    expect(EXPIRED).toBe("That waited 30 minutes for you and nobody answered, so it expired. It was not run.");
  });
});

describe("waiting for her Start", () => {
  it("is there, behind her, saying what it waits for", () => {
    const { manager } = world();
    const id = run(manager);
    void manager.waitForStart(id);
    expect(manager.get(id)).toMatchObject({ state: "needs-you", waitingFor: "start", attached: false });
  });
  it("one already cancelled doesn't wait", async () => {
    const { manager } = world();
    const id = run(manager);
    manager.cancel(id);
    expect(await manager.waitForStart(id)).toBe("cancelled");
  });
});

describe("its next run replaces one still waiting", () => {
  it("drops it, says so, and takes it out of the notch", async () => {
    const { manager } = world();
    const old = run(manager);
    const answer = manager.gateFor(old).beforeConfirm();
    expect(manager.replaceWaiting("r1")).toBe(true);
    expect((await answer).answer).toBe("expired");
    expect(manager.gateFor(old).expiredText?.()).toBe(REPLACED_BY_NEXT_RUN);
    expect(manager.get(old)).toMatchObject({ state: "expired", acknowledged: true });
    expect(manager.views()).toEqual([]);
    expect(manager.resume(old)).toBe("not-waiting");
  });
  it("leaves another routine's, one still working, and a job of hers alone", () => {
    const { manager } = world();
    const other = run(manager, "r2");
    void manager.gateFor(other).beforeConfirm();
    const working = run(manager, "r1");
    const hers = manager.submit("send it");
    manager.detachAttached("hotkey");
    void manager.gateFor(hers).beforeConfirm();
    expect(manager.replaceWaiting("r1")).toBe(false);
    expect([other, working, hers].map((id) => manager.get(id)?.state)).toEqual(["needs-you", "running", "needs-you"]);
  });
});
