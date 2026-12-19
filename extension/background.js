// @ts-check
// M45e: connects the Voice Agent extension to the Voice Agent app on this PC, and to nothing else. What it can do once
// connected is all in agent.js.
//
// The browser starts the app's small bridge program, which waits for the app. While it is connected this script stays
// loaded. When it ends (the app was removed, or is being updated) it is asked for again in two seconds, then every minute.
import { createAgent, PROTOCOL } from "./agent.js";

/** @type {any} */
const chrome = /** @type {any} */ (globalThis).chrome;
const HOST = "io.github.voiceagent.browser";
const AGAIN = "connect-again";

/** @type {any} */
let port = null;
// The quick second try was made, and the bridge has said nothing since.
let tried = false;
const post = (/** @type {object} */ message) => {
  try {
    port?.postMessage(message);
  } catch {
    // It ended just now: onDisconnect says so.
  }
};
const agent = createAgent(chrome, post);

function connect() {
  if (port !== null) return;
  port = chrome.runtime.connectNative(HOST);
  port.onMessage.addListener((/** @type {any} */ message) => {
    if (message.app !== undefined) tried = false;
    if (message.app === "here") post({ event: "hello", protocol: PROTOCOL, version: chrome.runtime.getManifest().version });
    else if (message.app === "gone") void agent.letGo();
    else void agent.handle(message);
  });
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    port = null;
    void agent.letGo();
    chrome.alarms.create(AGAIN, { delayInMinutes: 1 });
    if (!tried) setTimeout(connect, 2000);
    tried = true;
  });
}

chrome.alarms.onAlarm.addListener(connect);
chrome.runtime.onStartup.addListener(connect);
chrome.runtime.onInstalled.addListener(connect);
connect();
