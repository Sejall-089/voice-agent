// M44d, "Do it": what kind of window is in front, from what Windows says about it (the host's TARGETFACTS), and
// whether a task may act in it (docs/M44-plan.md "Stays out"; spec.md §2 "Added after v0 (M44)").
//
// "Do it" acts only in an ORDINARY window. It never acts in:
//   - the app's own windows;
//   - an elevated window (its integrity level above ours: R3, an elevated Notepad read 12288 against 8192), or one
//     whose level cannot be read (fail closed: R3 found none unreadable in 22 windows, so this costs nothing seen);
//   - a terminal (Windows Terminal, cmd, PowerShell, pwsh, conhost) or the Run box;
//   - a browser (websites are M45: "Show me" only);
//   - the taskbar or the desktop;
//   - the touch keyboard and emoji panel (TextInputHost's CoreWindow): acting in it is not a task.
//
// Written from her R3 runs (2026-12-17, scripts/target-facts-recon.ps1), where every guess of this rule was right:
//   - the Run box is a `#32770` dialog of explorer.exe. EVERY explorer-owned `#32770` is refused, Run or not
//     (Explorer's other dialogs, such as replace-or-skip, are not for M44 either);
//   - Windows Terminal is `CASCADIA_HOSTING_WINDOW_CLASS`, and its hidden `PseudoConsoleWindow` belongs to the shell;
//   - Calculator's hosted window runs at 4096 (low, an app container) under a medium frame: "above ours" is the
//     test, so a LOWER level is not refused;
//   - in a dev run the app is electron.exe under the repo folder, so "own" is matched by process id first (main
//     knows its own), and by the executable as a second line.
// Pure, so every rule is tested from literal facts (tests/task/targets.test.ts).

export interface TargetFacts {
  className: string;
  // The process's name as Windows reports it, without ".exe" ("notepad", "WindowsTerminal").
  processName: string;
  // The executable's full path; empty when it could not be read.
  image: string;
  pid: number;
  // The window's process integrity level, and ours (-1 when unreadable).
  integrity: number;
  ownIntegrity: number;
}

export type TargetKind =
  | "ordinary"
  | "own"
  | "elevated"
  | "unreadable"
  | "terminal"
  | "run-box"
  | "browser"
  | "taskbar"
  | "desktop"
  | "text-input";

const TASKBAR_CLASSES = ["Shell_TrayWnd", "Shell_SecondaryTrayWnd"];
const DESKTOP_CLASSES = ["Progman", "WorkerW"];
const TERMINAL_CLASSES = ["CASCADIA_HOSTING_WINDOW_CLASS", "ConsoleWindowClass", "PseudoConsoleWindow"];
const TERMINAL_PROCESSES = ["windowsterminal", "openconsole", "conhost", "cmd", "powershell", "pwsh", "wt"];
// The browsers M43b reads pages in, and the other common ones. A browser's own window is refused by process.
const BROWSER_PROCESSES = ["chrome", "msedge", "brave", "firefox", "opera", "vivaldi"];

function exeName(image: string): string {
  const file = image.split(/[\\/]/).pop() ?? "";
  return file.toLowerCase();
}

// Is this the app itself? By process id (main passes its own), then by executable: the installed app's
// "Voice Agent.exe", or electron.exe run from a folder named voice-agent (a dev run).
function isOwn(facts: TargetFacts, ownPid: number): boolean {
  if (facts.pid === ownPid && ownPid > 0) return true;
  const exe = exeName(facts.image);
  if (exe === "voice agent.exe") return true;
  return exe === "electron.exe" && /[\\/]voice-agent[\\/]/i.test(facts.image);
}

export function classifyTarget(facts: TargetFacts, ownPid: number): TargetKind {
  const process = facts.processName.toLowerCase();
  if (TASKBAR_CLASSES.includes(facts.className)) return "taskbar";
  if (DESKTOP_CLASSES.includes(facts.className)) return "desktop";
  if (isOwn(facts, ownPid)) return "own";
  if (facts.integrity < 0 || facts.ownIntegrity < 0) return "unreadable";
  if (facts.integrity > facts.ownIntegrity) return "elevated";
  if (TERMINAL_CLASSES.includes(facts.className) || TERMINAL_PROCESSES.includes(process)) return "terminal";
  if (facts.className === "#32770" && process === "explorer") return "run-box";
  if (BROWSER_PROCESSES.includes(process)) return "browser";
  if (facts.className === "Windows.UI.Core.CoreWindow" && process === "textinputhost") return "text-input";
  return "ordinary";
}

// What she is told when a "Do it" step is refused for the window it would act in. Fixed sentences from code.
// M44 F11. Was the window in front at the hotkey the Voice Agent window? `front` is what the host read before the
// bar took the keyboard (null: not read); `voiceAgent` the Voice Agent window's handle (null or 0: not open). Only
// that window: the island or the jobs notch in front means she pressed the hotkey again from our own bar, and the
// window under it is still the one she means (M16.11).
export function startedInVoiceAgent(front: number | null, voiceAgent: number | null): boolean {
  // A real handle in front, and the same as the Voice Agent window's (so that one is real too).
  return front !== null && front !== 0 && front === voiceAgent;
}

export function notHereSentence(kind: Exclude<TargetKind, "ordinary">): string {
  switch (kind) {
    case "own":
      return "I don't act in my own windows.";
    case "elevated":
      return "That window runs as administrator, so I can't act in it.";
    case "unreadable":
      return "I couldn't tell what that window is, so I won't act in it.";
    case "terminal":
      return "I don't type or press anything in a terminal or the Run box.";
    case "run-box":
      return "I don't type or press anything in a terminal or the Run box.";
    case "browser":
      return "I can only show you the steps in a browser, not do them.";
    case "taskbar":
      return "I don't act on the taskbar or the desktop.";
    case "desktop":
      return "I don't act on the taskbar or the desktop.";
    case "text-input":
      return "I don't act in the touch keyboard or the emoji panel.";
  }
}
