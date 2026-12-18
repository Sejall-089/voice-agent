// M45a recon X1's prototype extension (docs/M45-plan.md, "The extension"). Not the real extension: a probe of what
// one can do. It talks ONLY to the recon on this PC, through native messaging (the host com.voiceagent.x1). No page
// can message it (no externally_connectable), it has no content scripts and fetches nothing.
//
// It does only what the recon asks: list the focused window's tabs, attach the debugger to a tab, send it CDP
// commands, detach, and cancel downloads while asked to. It forwards the debugger's detach reason (the bar's Cancel)
// and counts page dialogs.
const HOST = "com.voiceagent.x1";
// One extra host per browser's registry key, each registered under that key only: which of them this browser can
// start says which key it reads.
const PROBES = ["chrome", "brave", "edge", "chromium", "vivaldi"];

let port = null;
let guardDownloads = false;
const downloads = { created: 0, cancelled: 0 };
let dialogs = 0;

function reply(id, body) {
  if (port !== null) port.postMessage({ id, ...body });
}

function start() {
  if (port !== null) return;
  port = chrome.runtime.connectNative(HOST);
  port.onMessage.addListener(onCommand);
  port.onDisconnect.addListener(() => {
    port = null;
  });
  port.postMessage({
    event: "hello",
    id: chrome.runtime.id,
    ua: navigator.userAgent,
    brave: typeof navigator.brave !== "undefined",
    at: Date.now(),
  });
}

function probe(name) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const p = chrome.runtime.connectNative(`com.voiceagent.x1_${name}`);
    p.onMessage.addListener(() => {
      finish("started");
      p.disconnect();
    });
    p.onDisconnect.addListener(() => {
      const message = chrome.runtime.lastError?.message ?? "";
      finish(/not found/i.test(message) ? "not registered here" : `ended: ${message.slice(0, 60)}`);
    });
    setTimeout(() => finish("no answer"), 4000);
  });
}

async function onCommand(message) {
  const { id, op } = message;
  try {
    if (op === "probe") {
      const results = {};
      for (const name of PROBES) results[name] = await probe(name);
      reply(id, { ok: true, results });
    } else if (op === "window") {
      const win = await chrome.windows.getLastFocused({ populate: true });
      reply(id, {
        ok: true,
        window: {
          id: win.id, focused: win.focused, state: win.state, incognito: win.incognito,
          bounds: [win.left, win.top, win.width, win.height],
          tabs: win.tabs.map((t) => ({ id: t.id, active: t.active, url: t.url ?? "" })),
        },
      });
    } else if (op === "attach") {
      await chrome.debugger.attach({ tabId: message.tabId }, "1.3");
      reply(id, { ok: true });
    } else if (op === "cdp") {
      const result = await chrome.debugger.sendCommand({ tabId: message.tabId }, message.method, message.params ?? {});
      reply(id, { ok: true, result });
    } else if (op === "detach") {
      await chrome.debugger.detach({ tabId: message.tabId });
      reply(id, { ok: true });
    } else if (op === "guardDownloads") {
      guardDownloads = Boolean(message.on);
      reply(id, { ok: true });
    } else if (op === "counts") {
      reply(id, { ok: true, downloads, dialogs });
    } else {
      reply(id, { ok: false, error: "unknown op" });
    }
  } catch (error) {
    reply(id, { ok: false, error: String(error?.message ?? error).slice(0, 120) });
  }
}

chrome.debugger.onDetach.addListener((source, reason) => {
  if (port !== null) port.postMessage({ event: "detach", tabId: source.tabId, reason });
});

chrome.debugger.onEvent.addListener((source, method) => {
  if (method === "Page.javascriptDialogOpening") dialogs += 1;
});

chrome.downloads.onCreated.addListener((item) => {
  downloads.created += 1;
  if (!guardDownloads) return;
  chrome.downloads.cancel(item.id).then(
    () => {
      downloads.cancelled += 1;
      chrome.downloads.erase({ id: item.id });
    },
    () => {},
  );
});

chrome.runtime.onStartup.addListener(start);
chrome.runtime.onInstalled.addListener(start);
chrome.action.onClicked.addListener(start);
start();
