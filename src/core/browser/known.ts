// M45e: the browsers the Voice Agent extension can be added to, by their program's file name. Chromium's all: Firefox has
// no debugger for extensions. Measured: Chrome's, Brave's and Edge's ways of finding the bridge program (X1); the others
// are said by their makers to read Chrome's.
import { win32 } from "node:path";

export interface KnownBrowser {
  id: string;
  name: string;
  // Where its extensions are managed. A page can't link there, so it is copied and pasted.
  extensions: string;
  // Under these folders of a PC, where it installs itself.
  program: string;
}

export const KNOWN_BROWSERS: readonly KnownBrowser[] = [
  { id: "chrome", name: "Chrome", extensions: "chrome://extensions", program: "Google\\Chrome\\Application\\chrome.exe" },
  { id: "brave", name: "Brave", extensions: "brave://extensions", program: "BraveSoftware\\Brave-Browser\\Application\\brave.exe" },
  { id: "msedge", name: "Edge", extensions: "edge://extensions", program: "Microsoft\\Edge\\Application\\msedge.exe" },
  { id: "vivaldi", name: "Vivaldi", extensions: "vivaldi://extensions", program: "Vivaldi\\Application\\vivaldi.exe" },
  { id: "opera", name: "Opera", extensions: "opera://extensions", program: "Programs\\Opera\\opera.exe" },
];

export function browserOf(program: string): KnownBrowser | null {
  const file = win32.basename(program).toLowerCase();
  return KNOWN_BROWSERS.find(({ id }) => file === `${id}.exe`) ?? null;
}

// The ones on this PC.
export function installedBrowsers(folders: readonly (string | undefined)[], exists: (path: string) => boolean): KnownBrowser[] {
  const there = folders.filter((folder) => folder !== undefined && folder !== "");
  return KNOWN_BROWSERS.filter(({ program }) => there.some((folder) => exists(win32.join(folder!, program))));
}
