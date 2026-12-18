// M44, F8 (Sejal's re-watch, 2026-12-18, box R.2): with Calculator in front, "type 12 times 7 in calculator" ran
// openApp again. The planner was never told which app is in front: on Windows the context's window title is always
// null, and the model could only guess from the screenshot (when "Let it see my screen" is on).
//
// Her call: the planner is told the NAME of the app in front, never its window title. A title can hold a file's
// name, an email's subject or a web page's; a program's own product name does not.
//
// The name comes from what the program says about itself (its file description, as Explorer shows it), REPORTED by
// the host (`FRONTAPP`, src/main/uia/WindowsElements.ts) and judged here. Measured 2026-12-18 on this PC: Notepad
// "Notepad" (the Store build "Notepad.exe"), Calculator "Calculator", Settings "Settings", File Explorer "Windows
// Explorer", Chrome "Google Chrome", Edge "Microsoft Edge", Brave "Brave Browser". A Store app's frame belongs to
// "Application Frame Host"; the app itself is the process of the window inside the frame, which the host reports
// as `hosted`.
//
// Any program can write anything in its description, so the name is held to a short, plain shape, and anything
// else is sent as nothing at all: the prompt then says no more than it did before F8.

// What the host reports about one process.
export interface ProcessLabel {
  // The process's name, without ".exe" ("ApplicationFrameHost", "notepad").
  process: string;
  // FileVersionInfo.FileDescription and .ProductName; empty when the file could not be read.
  description: string;
  product: string;
}

export interface FrontAppFacts {
  own: ProcessLabel;
  // The process of the window inside a Store app's frame, or null when there is none.
  hosted: ProcessLabel | null;
}

const FRAME_HOST = "applicationframehost";

// M44 F13. The app itself, told by name when the Voice Agent window was the one in front at the hotkey: the
// snapshot skips our own windows (M16.11), so the host would otherwise name the app behind it (her R.7: "I can't
// directly toggle dark mode in Claude"). Fixed words, read through the same rules as any other app.
export const VOICE_AGENT_FACTS: FrontAppFacts = {
  own: { process: "voice-agent", description: "Voice Agent", product: "Voice Agent" },
  hosted: null,
};
export const FRONT_APP_MAX = 40;
// Letters and digits of any script, spaces, and . & + ' ( ) - only.
const PLAIN = /^[\p{L}\p{N} .&+'()-]+$/u;

function nameOf(label: ProcessLabel): string | null {
  const raw = label.description.trim().length > 0 ? label.description : label.product;
  const name = raw.replace(/\s+/g, " ").trim().replace(/\.exe$/i, "").trim();
  if (name.length === 0 || name.length > FRONT_APP_MAX || !PLAIN.test(name)) return null;
  if (name.toLowerCase() === "application frame host") return null;
  return name;
}

// The app's name as the planner is told it, or null to tell it nothing.
export function frontAppName(facts: FrontAppFacts | null): string | null {
  if (facts === null) return null;
  if (facts.own.process.toLowerCase() === FRAME_HOST) return facts.hosted === null ? null : nameOf(facts.hosted);
  return nameOf(facts.own);
}
