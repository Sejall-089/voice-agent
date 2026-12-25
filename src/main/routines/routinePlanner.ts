import { UnavailableDocuments } from "../../core/files/UnavailableDocuments.ts";
import { InMemoryDraftStore } from "../../core/draft.ts";
import { UnavailableGmail } from "../../core/gmail/UnavailableGmail.ts";
import type { InboxSurface, JobsReader, LLMClient, Memory, Tool } from "../../core/types.ts";
import { UnavailableNotion } from "../../core/notion/UnavailableNotion.ts";
import { Planner } from "../../core/planner.ts";
import { NOT_SAVED_FOR_SCREEN, routineMenu, type RoutineMay } from "../../core/routines/menu.ts";
import { UnavailableChooser } from "../../core/screen/UnavailableChooser.ts";
import { UnavailableElements } from "../../core/screen/UnavailableElements.ts";
import { UnavailableScreen } from "../../core/screen/UnavailableScreen.ts";
import type { TaskSetup } from "../../core/task/engine.ts";
import type { TaskOff } from "../../core/task/meta.ts";
import type { JobPlannerParts } from "../jobs/JobRunner.ts";

type PlannerArgs = ConstructorParameters<typeof Planner>;

// What a routine's planner is given of the app (M47c): what its closed list needs, and nothing else. Her files and the
// agent's Chrome are not in here to be handed over, so no rule above this one has to hold for a routine to be unable to
// reach them. `screen` is handed over only for a run she pressed Start on (M47 part 2).
export interface RoutineSurfaces {
  llm: LLMClient;
  tools: readonly Tool[];
  memory: Memory;
  sender: NonNullable<PlannerArgs[5]>;
  calendar: NonNullable<PlannerArgs[9]>;
  inbox: InboxSurface;
  channelDirectory: PlannerArgs[16];
  jobs: JobsReader;
  webSearch: NonNullable<PlannerArgs[21]>;
  screen: {
    elements: NonNullable<PlannerArgs[12]>;
    // What runs a task, or why nothing does.
    tasks: TaskSetup | undefined;
    taskOff: TaskOff | undefined;
  };
}

// A check of her words, which reaches nothing (routineKeeper.ts).
export interface CheckOnly {
  as: (tool: Tool) => Tool;
  taskOff: TaskOff | undefined;
}

// The planning call and each round of a task go without a picture: what is on her screen was not part of what she saved.
const withoutPictures = ({ screenshot: _screenshot, ...rest }: TaskSetup): TaskSetup => rest;

export function buildRoutinePlanner(surfaces: RoutineSurfaces, parts: JobPlannerParts, may: RoutineMay, check?: CheckOnly): Planner {
  const screen = may.screen && check === undefined ? surfaces.screen : null;
  const menu = routineMenu(surfaces.tools, may);
  return new Planner(
    // The chat model: a run has no press, so no Realtime session.
    surfaces.llm,
    parts.shell,
    check === undefined ? menu : menu.map(check.as),
    surfaces.memory,
    parts.log,
    surfaces.sender,
    new UnavailableGmail(),
    new InMemoryDraftStore(),
    new UnavailableNotion(),
    surfaces.calendar,
    parts.speech,
    new UnavailableScreen(),
    screen?.elements ?? new UnavailableElements(),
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
    screen?.tasks === undefined ? undefined : withoutPictures(screen.tasks),
    check !== undefined ? check.taskOff : screen !== null ? screen.taskOff : { sentence: NOT_SAVED_FOR_SCREEN },
    // A run can't make a routine.
    undefined,
    surfaces.inbox,
  );
}
