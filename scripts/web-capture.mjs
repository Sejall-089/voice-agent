// M45b's fixtures: what Chrome really answers for the local test site's pages (docs/M45-plan.md, "Recon before
// fixtures"), saved to tests/fixtures/web/m45/captures. Core's page engine is tested from these, never from shapes
// written by hand.
//
// READ-ONLY, and OURS: it starts the local test site on its own two ports and a HEADLESS throwaway Chrome (a temporary
// profile, deleted after), reads each page with the calls the app makes, and stops both. Nothing of hers is read. It
// clicks and types nothing; it scrolls only its own copy of the long list.
//
//   node scripts/web-capture.mjs            capture every page, and check the facts below
//   node scripts/web-capture.mjs --check    the checks only; nothing is written
//   node scripts/web-capture.mjs --only acts    one page, so the others' node numbers stay as they are
//
// The checks it prints: that a snapshot's boxes are DEVICE pixels (found 2026-12-19: at a device scale of 1.5 none was
// equal to DOM.getBoxModel's CSS one until divided by the scale), and which form each button really belongs to (the page's own `form` property).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startTestSite } from "./test-site.mjs";
import { connect, json, sleep, throwawayChrome } from "./recon-cdp.mjs";

const OUT = fileURLToPath(new URL("../tests/fixtures/web/m45/captures/", import.meta.url));
const PAGES = [
  ["search"], ["form"], ["fields"], ["links"], ["widgets"], ["frames"], ["overlay"], ["checkout"], ["redirect"],
  ["dialogs"], ["odd"], ["more"], ["acts"], ["long"], ["long-scrolled", "long", "window.scrollTo(0, 3000)"],
].filter(([name]) => !process.argv.includes("--only") || name === process.argv[process.argv.indexOf("--only") + 1]);
const checkOnly = process.argv.includes("--check");

// The InlineTextBox nodes (one per line of text) and the AX bookkeeping the engine never reads are left out: they
// are most of a capture's size. Everything else is as Chrome sent it.
function slimAx(nodes) {
  return nodes
    .filter((n) => n.role?.value !== "InlineTextBox")
    .map(({ chromeRole, ignoredReasons, ...rest }) => ({
      ...rest,
      ...(rest.name === undefined ? {} : { name: { type: rest.name.type, value: rest.name.value } }),
    }));
}

async function capture(client, origin, page, script) {
  await client.send("Page.navigate", { url: `${origin}/${page}.html` });
  await sleep(1200);
  if (script !== undefined) {
    await client.send("Runtime.evaluate", { expression: script });
    await sleep(400);
  }
  const { frameTree } = await client.send("Page.getFrameTree", {});
  const ids = [];
  const walk = (node) => { ids.push(node.frame.id); for (const c of node.childFrames ?? []) walk(c); };
  walk(frameTree);
  const ax = {};
  for (const id of ids) ax[id] = slimAx((await client.send("Accessibility.getFullAXTree", { frameId: id })).nodes);
  const snapshot = await client.send("DOMSnapshot.captureSnapshot", { computedStyles: [] });
  const metrics = await client.send("Page.getLayoutMetrics", {});
  return { frameTree, ax, snapshot, metrics };
}

const site = await startTestSite();
const chrome = await throwawayChrome({ headless: true, extra: ["--window-size=1100,820", "--force-device-scale-factor=1.5"] });
try {
  const [target] = (await json(chrome.base, "/json/list")).filter((t) => t.type === "page");
  const client = await connect(target.webSocketDebuggerUrl);
  await client.send("Accessibility.enable", {});
  await client.send("DOM.enable", {});
  if (!checkOnly) mkdirSync(OUT, { recursive: true });
  for (const [name, page = name, script] of PAGES) {
    const got = await capture(client, site.origin, page, script);
    if (!checkOnly) writeFileSync(join(OUT, `${name}.json`), `${JSON.stringify(got)}\n`);
    // Boxes: the snapshot's against the box model's, for the first 40 nodes with a layout box in the top document.
    const doc = got.snapshot.documents[0];
    const view = got.metrics.cssVisualViewport;
    // Device pixels per CSS pixel, as core/web/page.ts measures it.
    const scale = got.metrics.visualViewport.clientWidth / view.clientWidth;
    await client.send("DOM.getDocument", { depth: 0 });
    let compared = 0;
    let css = 0;
    for (let i = 0; i < doc.layout.nodeIndex.length && compared < 40; i += 1) {
      const tag = got.snapshot.strings[doc.nodes.nodeName[doc.layout.nodeIndex[i]]];
      if (!["BUTTON", "INPUT", "A", "SELECT", "IFRAME"].includes(tag)) continue;
      const backendNodeId = doc.nodes.backendNodeId[doc.layout.nodeIndex[i]];
      const box = await client.send("DOM.getBoxModel", { backendNodeId }).catch(() => null);
      if (box === null) continue;
      compared += 1;
      const [x, y] = box.model.border;
      const b = doc.layout.bounds[i].map((value) => value / scale);
      if (Math.abs(b[0] - (x + view.pageX)) <= 1 && Math.abs(b[1] - (y + view.pageY)) <= 1) css += 1;
      else if (compared === 1) console.log(`   ${name}: snapshot ${b.map(Math.round)} box model ${Math.round(x)},${Math.round(y)} scroll ${view.pageX},${view.pageY}`);
    }
    const size = Buffer.byteLength(JSON.stringify(got));
    console.log(`${name}: ${(size / 1024).toFixed(0)} KB, frames ${Object.keys(got.ax).length}, snapshot documents ${got.snapshot.documents.length}; boxes over the scale (${scale.toFixed(2)}) equal to the box model ${css} of ${compared}`);
  }
  await client.send("Page.navigate", { url: `${site.origin}/odd.html` });
  await sleep(1000);
  const forms = await client.send("Runtime.evaluate", {
    expression: "JSON.stringify([...document.querySelectorAll('button')].map((b) => [b.textContent.slice(0, 20), b.type, b.form !== null, b.closest('form') !== null]))",
    returnByValue: true,
  });
  console.log("odd.html's buttons: [text, type, has a form, sits inside a form]");
  for (const row of JSON.parse(forms.result.value)) console.log(`   ${JSON.stringify(row)}`);
  client.close();
} finally {
  await chrome.close();
  await site.close();
}
