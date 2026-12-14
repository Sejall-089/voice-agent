import { contextBridge, ipcRenderer } from "electron";
import type { IpcRendererEvent } from "electron";
import type { PillView } from "../core/jobs/pillView.ts";

// The jobs notch's bridge (M23's status pill). Its own preload, not the command bar's: the pill has no
// business with the microphone, the speaker or the instruction input, and a window that is on
// screen while other things happen should be holding as little as possible.
//
// One channel in, six out. Every outgoing message is a REQUEST that main checks again
// (PillController): the page is handed strings and booleans and cannot approve, send or run
// anything by sending one.
const pill = {
  // main → pill: draw this.
  onView(callback: (view: PillView) => void): () => void {
    const listener = (_e: IpcRendererEvent, view: PillView): void => callback(view);
    ipcRenderer.on("pill:view", listener);
    return () => ipcRenderer.removeListener("pill:view", listener);
  },
  // pill → main: a row's button. "review" asks main to OPEN the confirm dialog; nothing here
  // can answer it.
  action(id: string, action: string): void {
    ipcRenderer.send("pill:action", id, action);
  },
  // pill → main: "Clear all", at the top-left of the open list (M27's "Dismiss all"). No arguments: main decides which
  // rows it covers from what it is showing, so nothing the page sends can widen it.
  dismissAll(): void {
    ipcRenderer.send("pill:dismiss-all");
  },
  // pill → main: open or close the list (a click; hover opens it too, M39d).
  expand(expanded: boolean): void {
    ipcRenderer.send("pill:expand", expanded);
  },
  // pill → main: the pointer entered or left this window. The window cannot take focus, so
  // this is what an open list uses in place of a blur to know it has been left.
  hover(inside: boolean): void {
    ipcRenderer.send("pill:hover", inside);
  },
  // pill → main: how tall the open list's content is, so the window can be sized to it.
  contentHeight(height: number): void {
    ipcRenderer.send("pill:height", height);
  },
  // pill → main: mute or unmute the needs-you chime.
  mute(muted: boolean): void {
    ipcRenderer.send("pill:mute", muted);
  },
};

export type PillApi = typeof pill;

contextBridge.exposeInMainWorld("pill", pill);

// M42b. "Are you there?" (src/main/recovery/PageGuard.ts). Answered here, not by the page: it is the
// page's own thread either way, so a page stuck in a loop can't answer.
ipcRenderer.on("page:ping", (_event, number: number) => ipcRenderer.send("page:pong", number));
