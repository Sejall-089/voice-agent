import { contextBridge, ipcRenderer } from "electron";
import type { IpcRendererEvent } from "electron";
import type { ConfirmRequestMessage } from "../main/confirm/ConfirmWindow.ts";

// M39e. The confirm window's bridge: the smallest of the app's four. One channel in (the
// question), two out (drawn, and the answer). main accepts each only from this window and only
// with the nonce it sent (ConfirmWindow), so nothing else can answer the question, and this page
// cannot answer any other.
const confirmDialog = {
  // main → page: the question to draw, once.
  onRequest(callback: (request: ConfirmRequestMessage) => void): () => void {
    const listener = (_e: IpcRendererEvent, request: ConfirmRequestMessage): void => callback(request);
    ipcRenderer.on("confirm:request", listener);
    return () => ipcRenderer.removeListener("confirm:request", listener);
  },
  // page → main: drawn, and this tall. main sizes, places and shows the window.
  ready(nonce: string, height: number): void {
    ipcRenderer.send("confirm:ready", nonce, height);
  },
  // page → main: the button pressed (true only for the approve button).
  answer(nonce: string, approved: boolean): void {
    ipcRenderer.send("confirm:answer", nonce, approved);
  },
};

export type ConfirmDialogApi = typeof confirmDialog;

contextBridge.exposeInMainWorld("confirmDialog", confirmDialog);
