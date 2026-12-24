import { UnavailableDocuments } from "../../core/files/UnavailableDocuments.ts";
import { InMemoryDraftStore } from "../../core/draft.ts";
import { UnavailableGmail } from "../../core/gmail/UnavailableGmail.ts";
import type { JobsReader, LLMClient, Memory, Tool } from "../../core/types.ts";
import { UnavailableNotion } from "../../core/notion/UnavailableNotion.ts";
import { Planner } from "../../core/planner.ts";
import { routineMenu, TASK_NOT_IN_A_ROUTINE } from "../../core/routines/menu.ts";
import { UnavailableChooser } from "../../core/screen/UnavailableChooser.ts";
import { UnavailableElements } from "../../core/screen/UnavailableElements.ts";
import { UnavailableScreen } from "../../core/screen/UnavailableScreen.ts";
import type { JobPlannerParts } from "../jobs/JobRunner.ts";

type PlannerArgs = ConstructorParameters<typeof Planner>;

// What a routine's planner is given of the app (M47c): what its closed list needs, and nothing else. Her screen, the
// window in front, her files, the agent's Chrome and the task loop are not in here to be handed over, so no rule above
// this one has to hold for a routine to be unable to reach them.
export interface RoutineSurfaces {
  llm: LLMClient;
  tools: readonly Tool[];
  memory: Memory;
  sender: NonNullable<PlannerArgs[5]>;
  calendar: NonNullable<PlannerArgs[9]>;
  channelDirectory: PlannerArgs[16];
  jobs: JobsReader;
  webSearch: NonNullable<PlannerArgs[21]>;
}

export function buildRoutinePlanner(surfaces: RoutineSurfaces, parts: JobPlannerParts, sends: "any" | readonly string[], as: (tool: Tool) => Tool = (tool) => tool): Planner {
  return new Planner(
    // The chat model: a run has no press, so no Realtime session.
    surfaces.llm,
    parts.shell,
    routineMenu(surfaces.tools, sends).map(as),
    surfaces.memory,
    parts.log,
    surfaces.sender,
    new UnavailableGmail(),
    new InMemoryDraftStore(),
    new UnavailableNotion(),
    surfaces.calendar,
    parts.speech,
    new UnavailableScreen(),
    new UnavailableElements(),
    new UnavailableChooser(),
    // No settle delay and no preview hold: nobody is reading along.
    () => Promise.resolve(),
    parts.chain,
    surfaces.channelDirectory,
    parts.gate,
    surfaces.jobs,
    undefined,
    parts.clipboard,
    surfaces.webSearch,
    new UnavailableDocuments(),
    undefined,
    TASK_NOT_IN_A_ROUTINE,
  );
}
