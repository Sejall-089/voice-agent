// M44d. The action log, with each row's arguments as the tool says they may be kept (`Tool.loggedArgs`).
//
// ONE PLACE, NOT EACH CALL SITE. The planner writes a step's row from several places (done, declined, refused,
// failed, stopped by the job gate), and a rule repeated at each would be missed at one of them: the same reason
// the gates themselves live in `runStep` alone. Every row whose tool declares `loggedArgs` is passed through it on
// its way in, whichever path wrote it. Rows of a tool without it are written exactly as before.
//
// Why: a task's typed or set text is hers (a search, a message, a name) and goes into her app, not into the log.
// The row keeps its length (spec.md §2, "Added after v0 (M44)": the action log row keeps text arguments as a
// length only).
import type { ActionLog, ActionLogEntry, Tool } from "./types.ts";

export function withLoggedArgs(log: ActionLog, find: (name: string) => Tool | undefined): ActionLog {
  return {
    logAction(entry: ActionLogEntry): void {
      const tool = entry.tool === null ? undefined : find(entry.tool);
      if (tool?.loggedArgs === undefined || entry.arguments === null) {
        log.logAction(entry);
        return;
      }
      log.logAction({ ...entry, arguments: tool.loggedArgs(entry.arguments) });
    },
    logMiss: (instruction, stamp) => log.logMiss(instruction, stamp),
    getLast: () => log.getLast(),
    getRecent: (limit) => log.getRecent(limit),
  };
}
