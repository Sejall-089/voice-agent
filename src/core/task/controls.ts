// The numbered controls of one round (M44b), built by code from what the host read. The same filtering and order
// as pointing's candidates (core/screen/elements.ts `keptElements`), so a task and a lone pointAt see one list.
import { candidateOf, keptElements } from "../screen/elements.ts";
import { CONTROL_ACTIONS, type ControlAction, type TaskControl, type TaskWindow, type TaskWindowRead } from "./types.ts";

export function taskWindow(read: TaskWindowRead): TaskWindow {
  const controls = keptElements(read).map((element, index): TaskControl => {
    const states = element.states;
    const toggle = states["toggle"];
    const expand = states["expand"];
    const selected = states["selected"];
    const readOnly = states["readOnly"];
    return {
      ...candidateOf(element, index + 1, read.windowRect),
      automationId: element.automationId,
      actions: CONTROL_ACTIONS.filter((action: ControlAction) => element.actions.includes(action)),
      ...(toggle === "On" ? { toggled: "on" as const } : toggle === "Off" ? { toggled: "off" as const } : toggle === "Indeterminate" ? { toggled: "mixed" as const } : {}),
      // Expanded and PartiallyExpanded both count as open; LeafNode has nothing to open.
      ...(expand === "Collapsed" ? { expanded: false } : expand === "Expanded" || expand === "PartiallyExpanded" ? { expanded: true } : {}),
      ...(selected === "True" ? { selected: true } : selected === "False" ? { selected: false } : {}),
      ...(readOnly === "True" ? { readOnly: true } : readOnly === "False" ? { readOnly: false } : {}),
      password: element.password,
    };
  });
  return { app: read.app, title: read.title, controls };
}
