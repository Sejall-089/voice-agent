// M45d: what a task opens becomes the task's (spec.md §2, "Added after v0 (M45)"): a site in a new tab (openSite), or an
// app's window (openApp). The tools say what to open; core/task/follow.ts opens it and moves the task there; the rules are
// here, where a test reaches them.
import { normalizeAppName } from "../apps.ts";
import type { NativeRect } from "../types.ts";

// A window as Windows lists it: on screen (not minimised, not hidden), with a title, and owned by no other.
export interface OpenWindow {
  handle: number;
  pid: number;
  title: string;
  // The program's full path, empty when it can't be read.
  image: string;
  rect: NativeRect;
}

// asked: the page opened a dialog of its own; switched: she is in another window, or it could not be brought to the front
// (the engine asks `focusLost` which). `refused` goes back to the model in fixed words.
export type Opened = "ok" | "asked" | "switched" | { refused: string };

// `signal`: Stop. Once pressed, no window is brought forward; the engine ends the run whatever is answered.
export interface TaskOpener {
  // In a new tab; `url` was judged by the tool.
  site(url: string, signal: AbortSignal): Promise<Opened>;
  // `launch` starts the app, and rejects with the tool's own refusal when it can't.
  app(name: string, launch: () => Promise<unknown>, signal: AbortSignal): Promise<Opened>;
}

export const NOTHING_OPENS: TaskOpener = {
  site: async () => ({ refused: NO_BROWSER }),
  app: async () => ({ refused: WINDOW_NOT_FOUND }),
};

export const NO_BROWSER = "I have no browser I can open that in.";
export const SITE_NOT_FOUND = "That site didn't open.";
export const SITE_DOWNLOADED = "That address is a download, and I don't download anything during a task.";
export const WINDOW_NOT_FOUND = "I opened it, but I couldn't find its window.";

const STORE_FRAME = "applicationframehost";
// "an" or "go" would be in half the programs there are.
const SHORTEST_PART = 4;

const squash = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

// Is this window the app she named? By its program ("notepad.exe"), or by its title for a Store app, whose program is a
// frame every Store app shares. Never by the title of anything else: a note ABOUT Spotify is not Spotify.
export function looksLike(name: string, window: OpenWindow): boolean {
  const wanted = squash(normalizeAppName(name));
  const program = squash((window.image.split(/[\\/]/).pop() ?? "").replace(/\.exe$/i, ""));
  const called = program === STORE_FRAME ? squash(window.title) : program;
  if (wanted.length === 0 || called.length === 0) return false;
  if (wanted === called) return true;
  const [short, long] = wanted.length < called.length ? [wanted, called] : [called, wanted];
  return short.length >= SHORTEST_PART && long.includes(short);
}

// Which window the launch gave, from what was on screen before it and what is now. `fresh`: it was not there before. An
// app that was already open shows no new window: then it is the one that came to the front, or the only one, AND it must
// look like the app, because she may be clicking about meanwhile.
export function launchedWindow(args: {
  name: string;
  before: ReadonlySet<number>;
  frontBefore: number;
  now: readonly OpenWindow[];
  front: number;
  own: readonly number[];
}): { window: OpenWindow; fresh: boolean } | null {
  const { name, before, frontBefore, front } = args;
  const others = args.now.filter(({ handle }) => !args.own.includes(handle));
  const only = (list: readonly OpenWindow[]): OpenWindow | undefined =>
    list.find(({ handle }) => handle === front) ?? (list.length === 1 ? list[0] : undefined);

  const fresh = others.filter(({ handle }) => !before.has(handle));
  const found = only(fresh.filter((window) => looksLike(name, window))) ?? only(fresh);
  if (found !== undefined) return { window: found, fresh: true };
  if (fresh.length > 0) return null;

  const alike = others.filter((window) => looksLike(name, window));
  const raised = alike.find(({ handle }) => handle === front && front !== frontBefore);
  const already = raised ?? only(alike);
  return already === undefined ? null : { window: already, fresh: false };
}
