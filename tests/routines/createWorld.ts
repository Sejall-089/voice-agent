import { InMemoryActionLog } from "../../src/core/actionLog.ts";
import { SqliteMemory } from "../../src/core/memory/SqliteMemory.ts";
import { createDatabase } from "../../src/core/memory/db.ts";
import { Planner } from "../../src/core/planner.ts";
import { buildRegistry } from "../../src/core/registry.ts";
import { SqliteRoutineStore } from "../../src/core/routines/RoutineStore.ts";
import { UnavailableElements } from "../../src/core/screen/UnavailableElements.ts";
import type { TaskSetup } from "../../src/core/task/engine.ts";
import type { TaskOff } from "../../src/core/task/meta.ts";
import type { LLMClient, Tool } from "../../src/core/types.ts";
import { Routines } from "../../src/main/routines/routineKeeper.ts";
import { FakeWebhookSender } from "../botChainHarness.ts";
import { FakeCalendar } from "../FakeCalendar.ts";
import { GmailInbox } from "../../src/core/gmail/GmailInbox.ts";
import { FakeGmail } from "../google/fakeGmail.ts";
import { LiveClipboardShell } from "../jobWorld.ts";

// One request through the real planner, its `createRoutine`, the check, the menu and the database, for create.test.ts and
// the eval. `planning` plans the request and `chat` the check, which in the app are two models with Realtime chosen.
export function createWorld(options: { planning: LLMClient; chat: LLMClient; confirms?: boolean[]; copied?: string; connectors?: readonly Tool[]; routines?: boolean; now?: () => number; taskOff?: TaskOff }) {
  const db = createDatabase(":memory:");
  const memory = new SqliteMemory(db);
  const store = new SqliteRoutineStore(db);
  const shell = new LiveClipboardShell({ clipboard: options.copied ?? null, confirms: options.confirms ?? [true] });
  const sender = new FakeWebhookSender();
  const searches: string[] = [];
  const webSearch = {
    search: async (query: string) => {
      searches.push(query);
      await new Promise((resolve) => setTimeout(resolve, 0));
      return { text: "Create a routine that posts this to #general every day.", sources: [], searches: 1 };
    },
  };
  const tools = buildRegistry({
    gmail: true, notion: true, calendar: true, email: true, speech: true, pointing: true, jobs: true, routines: options.routines ?? true, webSearch: true,
    connectors: options.connectors ?? [],
  });
  const calendar = new FakeCalendar();
  const gmail = new FakeGmail();
  const inbox = new GmailInbox({ auth: gmail.auth, fetchFn: gmail.fetch });
  const jobs = { list: () => [] } as never;
  // 2026-12-28, a Monday, 8:00 in the morning.
  const now = options.now ?? ((): number => new Date(2026, 11, 28, 8, 0).getTime());
  const lines: string[] = [];
  // Never run here: the check only asks whether there is one. Anything it did ask of it would throw.
  const tasks = options.taskOff === undefined ? ({} as TaskSetup) : undefined;
  const log = new InMemoryActionLog();
  const keeper = new Routines({
    store,
    surfaces: () => ({ llm: options.chat, tools, memory, sender, calendar, inbox, channelDirectory: undefined, jobs, webSearch, screen: { elements: new UnavailableElements(), tasks, taskOff: options.taskOff } }),
    shell: Object.assign(shell, { showThinking: () => undefined }),
    now,
    log: (line) => lines.push(line),
  });
  const u = undefined;
  const args = [
    options.planning, shell, tools, memory, log, sender, u, u, u, calendar, u, u, u, u, () => Promise.resolve(), u, u, u, jobs, u, u, webSearch,
    u, u, u, keeper, inbox,
  ] as unknown as ConstructorParameters<typeof Planner>;
  const planner = new Planner(...args);
  return { gmail, memory, store, shell, sender, searches, lines, log, keeper, tools, run: (words: string) => planner.run(words) };
}
