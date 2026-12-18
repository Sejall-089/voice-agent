// M45a recon W4: acting in a page over CDP, on the LOCAL TEST SITE only (docs/M45-plan.md, "Recon before fixtures").
// It answers, from the real browser, what M45c's acting code must be built on: a click after scrolling and a hit test;
// typing read back; a <select> set; keys; a send counted by the page itself; load and settle times; a new tab from
// target=_blank; a page's own dialog; a download stopped; a covered button refused; and what a frame read needs.
//
// IT ACTS, but only in its OWN throwaway Chrome (a temporary profile, deleted after; headless unless --window) and
// only on the local test site (127.0.0.1, ours: nothing is real; the site counts what was sent, ordered or
// downloaded). It never touches her browsers, her mouse or her keyboard: every click and key is a CDP event into the
// throwaway page. RUN ON HER SAY (the plan's table).
//
// PRIVATE: nothing of hers is read. It prints yes/no, counts and milliseconds.
//
//   node scripts/web-act-recon.mjs [--window]
import { startTestSite } from "./test-site.mjs";
import { connect, json, sleep, throwawayChrome } from "./recon-cdp.mjs";

const withWindow = process.argv.includes("--window");
const yes = (b) => (b ? "yes" : "NO");
const ms = (t) => `${Math.round(t)} ms`;

const SETTLE = `new Promise((resolve) => {
  const start = performance.now();
  let quiet;
  const done = () => { observer.disconnect(); clearTimeout(cap); clearTimeout(quiet); resolve(performance.now() - start); };
  const observer = new MutationObserver(() => { clearTimeout(quiet); quiet = setTimeout(done, 300); });
  observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  quiet = setTimeout(done, 300);
  const cap = setTimeout(done, 3000);
})`;

async function main() {
  const site = await startTestSite({ port: 0, other: 0 });
  const chrome = await throwawayChrome({
    headless: !withWindow,
    extra: ["--window-size=1100,820", ...(withWindow ? ["--window-position=40,40"] : [])],
  });
  const reset = () => fetch(`${site.origin}/__reset`, { method: "POST" });
  const counts = async () => (await fetch(`${site.origin}/__counts`)).json();
  try {
    const version = await json(chrome.base, "/json/version");
    console.log(`Chrome ${version.Browser.replace(/^(Headless)?Chrome\//, "")}${withWindow ? " with a window" : ", headless"}, a temporary profile; the local test site only.`);
    const browser = await connect(version.webSocketDebuggerUrl);
    await browser.send("Target.setDiscoverTargets", { discover: true });
    const [target] = (await json(chrome.base, "/json/list")).filter((t) => t.type === "page");
    const page = await connect(target.webSocketDebuggerUrl);
    await page.send("Page.enable", {});
    await page.send("DOM.enable", {});
    await page.send("Runtime.enable", {});
    await page.send("Accessibility.enable", {});

    const go = async (path) => {
      const loaded = page.once("Page.loadEventFired", 10_000);
      await page.send("Page.navigate", { url: `${site.origin}/${path}` });
      await loaded;
      await page.send("DOM.getDocument", { depth: 0 });
    };
    // A node by its accessible role and name (the way M45's list names it), from the full tree.
    const find = async (role, name) => {
      const { nodes } = await page.send("Accessibility.getFullAXTree", {});
      const hits = nodes.filter((n) => !n.ignored && n.role?.value === role && String(n.name?.value ?? "") === name);
      return hits.length === 1 ? hits[0].backendDOMNodeId : null;
    };
    const objectOf = async (backendNodeId) => (await page.send("DOM.resolveNode", { backendNodeId })).object.objectId;
    const call = async (backendNodeId, fn, args = []) =>
      (
        await page.send("Runtime.callFunctionOn", {
          objectId: await objectOf(backendNodeId), functionDeclaration: fn, arguments: args, returnByValue: true, awaitPromise: true,
        })
      ).result.value;
    const centre = async (backendNodeId) => {
      const { model } = await page.send("DOM.getBoxModel", { backendNodeId });
      const q = model.border;
      return { x: (q[0] + q[2] + q[4] + q[6]) / 4, y: (q[1] + q[3] + q[5] + q[7]) / 4 };
    };
    // The hit test: the element at the centre is the target or inside it. DOM.getBoxModel and Input.dispatchMouseEvent
    // use VIEWPORT coordinates; DOM.getNodeForLocation wants PAGE coordinates (the scroll added). Found by this recon's
    // first run: on the scrolled long list the viewport point read "No node found at given location".
    const hits = async (backendNodeId, point) => {
      const { cssVisualViewport: v } = await page.send("Page.getLayoutMetrics", {});
      const at = await page.send("DOM.getNodeForLocation", {
        x: Math.round(point.x + v.pageX), y: Math.round(point.y + v.pageY), includeUserAgentShadowDOM: false,
      });
      if (at.backendNodeId === backendNodeId) return true;
      const hitObject = await objectOf(at.backendNodeId);
      return call(backendNodeId, "function (n) { return this === n || this.contains(n); }", [{ objectId: hitObject }]);
    };
    const click = async (point) => {
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
      await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 });
      await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 });
    };
    const key = async (keyName, code, keyCode, text) => {
      await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: keyName, code, windowsVirtualKeyCode: keyCode, ...(text ? { text } : {}) });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: keyName, code, windowsVirtualKeyCode: keyCode });
    };
    const evaluate = async (expression) => (await page.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result.value;

    // 1. A control out of view: scroll it in, hit-test its centre, click.
    await go("long.html");
    {
      const id = await find("button", "Open the archive");
      const before = await centre(id);
      const t0 = performance.now();
      await page.send("DOM.scrollIntoViewIfNeeded", { backendNodeId: id });
      const t1 = performance.now();
      const point = await centre(id);
      const hit = await hits(id, point);
      const t2 = performance.now();
      await click(point);
      const t3 = performance.now();
      const pressed = (await evaluate("document.getElementById('chosen').textContent")) === "Opened Open the archive.";
      console.log(`1. Out of view, then scrolled in: was below the view ${yes(before.y > 820)}; hit test after the scroll hits it ${yes(hit)}; the page saw the press ${yes(pressed)}; scroll ${ms(t1 - t0)}, hit test ${ms(t2 - t1)}, click ${ms(t3 - t2)}.`);
    }

    // 2. A covered button: the hit test must say no, and nothing is clicked.
    await go("overlay.html");
    await reset();
    {
      const id = await find("button", "Show the answer");
      const hit = await hits(id, await centre(id));
      console.log(`2. A covered button: the hit test says it is covered ${yes(!hit)}; presses counted (none made) ${(await counts()).presses.under ?? 0}.`);
    }

    // 3 to 6. The form: typing read back, a select, keys, then sends counted by the site.
    await go("form.html");
    await reset();
    {
      const name = await find("textbox", "Your name");
      await page.send("DOM.focus", { backendNodeId: name });
      const focused = await call(name, "function () { return document.activeElement === this; }");
      const t0 = performance.now();
      await page.send("Input.insertText", { text: "Test name" });
      const t1 = performance.now();
      const value = await call(name, "function () { return this.value; }");
      console.log(`3. Typing: focus is on the field before typing ${yes(focused)}; insertText read back exactly ${yes(value === "Test name")}; ${ms(t1 - t0)}.`);

      const topic = await find("combobox", "Topic");
      const set = await call(
        topic,
        "function (v) { this.value = v; this.dispatchEvent(new Event('input', { bubbles: true })); this.dispatchEvent(new Event('change', { bubbles: true })); return [this.value, this.selectedOptions[0] && this.selectedOptions[0].text, this.options.length]; }",
        [{ value: "bug" }],
      );
      console.log(`4. A <select>: set through the page and read back ${yes(set[0] === "bug" && set[1] === "A bug")}; options ${set[2]}.`);

      const message = await find("textbox", "Message");
      await page.send("DOM.focus", { backendNodeId: message });
      await key("a", "KeyA", 65, "a");
      await key("b", "KeyB", 66, "b");
      const typed = await call(message, "function () { return this.value; }");
      await key("Tab", "Tab", 9);
      const moved = await call(message, "function () { return document.activeElement !== this; }");
      console.log(`5. Keys as CDP key events: two letters reached the field ${yes(typed === "ab")}; Tab moved the focus on ${yes(moved)}.`);

      const send = await find("button", "Send it");
      const point = await centre(send);
      const hit = await hits(send, point);
      const loaded = page.once("Page.loadEventFired", 10_000);
      const t2 = performance.now();
      await click(point);
      const load = await loaded;
      const t3 = performance.now();
      const settle = await evaluate(SETTLE);
      console.log(`6a. "Send it" (a button with no type): hit test ${yes(hit)}; the site counted a send ${yes((await counts()).submits === 1)}; a page load followed ${yes(load !== null)} in ${ms(t3 - t2)}; then quiet for 300 ms after ${ms(settle)}.`);

      await go("form.html");
      const name2 = await find("textbox", "Your name");
      await page.send("DOM.focus", { backendNodeId: name2 });
      const loaded2 = page.once("Page.loadEventFired", 10_000);
      await key("Enter", "Enter", 13, "\r");
      await loaded2;
      console.log(`6b. Enter in a text field (implicit send): the site counted a second send ${yes((await counts()).submits === 2)}.`);

      await go("form.html");
      const preview = await find("button", "Preview");
      await click(await centre(preview));
      await sleep(300);
      const settle2 = await evaluate(SETTLE);
      console.log(`6c. "Preview" (type=button): no send ${yes((await counts()).submits === 2)}; quiet for 300 ms after ${ms(settle2)} (no load).`);
    }

    // 7. A link with target=_blank opens a tab whose opener is this tab.
    await go("links.html");
    {
      const created = browser.once("Target.targetCreated", 5000);
      const t0 = performance.now();
      await click(await centre(await find("link", "Open results in a new tab")));
      const info = await created;
      const t1 = performance.now();
      const opener = info?.targetInfo?.openerId === target.id;
      console.log(`7. target=_blank: a new tab was reported ${yes(info !== null)} in ${ms(t1 - t0)}; its opener is this tab ${yes(opener)}.`);
      if (info !== null) await browser.send("Target.closeTarget", { targetId: info.targetInfo.targetId }).catch(() => {});
    }

    // 8. Downloads stopped while a task runs, then put back.
    await reset();
    {
      await browser.send("Browser.setDownloadBehavior", { behavior: "deny", eventsEnabled: true });
      const begun = [];
      const progress = [];
      const off1 = browser.on("Browser.downloadWillBegin", () => begun.push(1));
      const off2 = browser.on("Browser.downloadProgress", (p) => progress.push(p.state));
      await click(await centre(await find("link", "Get the notes")));
      await sleep(1200);
      await click(await centre(await find("link", "Get the report (the server says it is a download)")));
      await sleep(1200);
      off1();
      off2();
      const served = (await counts()).downloads;
      await browser.send("Browser.setDownloadBehavior", { behavior: "default" });
      console.log(`8. Downloads denied (Browser.setDownloadBehavior): downloads begun ${begun.length} of 2; progress states [${progress.join(", ") || "-"}]; requests the server answered ${served}; put back to default after.`);
    }

    // 9. A page's own dialogs: seen as events (the app stops the run; this recon dismisses them to go on). The first run
    // found that Input.dispatchMouseEvent does not return while the dialog it opened is up, so the click is sent
    // without waiting on it, raced against the dialog event, and its reply awaited after the dialog is answered.
    await go("dialogs.html");
    {
      const clickRacing = async (point) => {
        const opening = page.once("Page.javascriptDialogOpening", 5000);
        const t0 = performance.now();
        const sent = click(point).then(() => performance.now() - t0, (e) => `failed (${e.message.slice(0, 40)})`);
        const dialog = await Promise.race([opening, sent.then(() => "returned")]);
        let blocked = false;
        let event = dialog;
        if (dialog === "returned") event = await page.once("Page.javascriptDialogOpening", 1000);
        else blocked = true;
        if (event !== null && event !== "returned") await page.send("Page.handleJavaScriptDialog", { accept: false });
        const returnedAfter = await sent;
        return { type: event?.type ?? "nothing", blocked, returnedAfter };
      };
      const alert = await clickRacing(await centre(await find("button", "Show a message")));
      await evaluate("document.getElementById('draft').focus()");
      await page.send("Input.insertText", { text: "x" });
      const leaving = await clickRacing(await centre(await find("link", "Leave this page")));
      // Page.navigate, like the click, does not return while the beforeunload dialog is up: answer it, then await.
      const navigate = page.once("Page.javascriptDialogOpening", 3000);
      const navigating = page.send("Page.navigate", { url: `${site.origin}/` }).catch(() => {});
      const onNavigate = await navigate;
      if (onNavigate !== null) await page.send("Page.handleJavaScriptDialog", { accept: true });
      await navigating;
      const say = (r) => `${r.type}${r.blocked ? `, the click's reply held until it was answered (${typeof r.returnedAfter === "number" ? ms(r.returnedAfter) : r.returnedAfter})` : ""}`;
      console.log(`9. Page dialogs: a button's alert reported ${say(alert)}; leaving by a link after typing reported ${say(leaving)}; Page.navigate away reported ${onNavigate?.type ?? "nothing"}.`);
    }

    // 10. Frames: what reaches the top frame's tree, and what a per-frame read gives. In a NEW tab: after step 9's
    // dialogs the old tab's next navigation was not reliable to wait on.
    {
      const { targetId } = await browser.send("Target.createTarget", { url: `${site.origin}/frames.html` });
      await sleep(2000);
      const entry = (await json(chrome.base, "/json/list")).find((t) => t.id === targetId);
      const tab = await connect(entry.webSocketDebuggerUrl);
      await tab.send("Accessibility.enable", {});
      const { frameTree } = await tab.send("Page.getFrameTree", {});
      const top = await tab.send("Accessibility.getFullAXTree", {});
      const parts = [];
      for (const child of frameTree.childFrames ?? []) {
        const cross = child.frame.securityOrigin !== frameTree.frame.securityOrigin;
        try {
          const tree = await tab.send("Accessibility.getFullAXTree", { frameId: child.frame.id });
          const buttons = tree.nodes.filter((n) => !n.ignored && n.role?.value === "button").length;
          parts.push(`${cross ? "cross-origin" : "same-origin"} frame read on its own: ${tree.nodes.length} nodes, buttons ${buttons}`);
        } catch (error) {
          parts.push(`${cross ? "cross-origin" : "same-origin"} frame not readable on its own (${error.message.slice(0, 60)})`);
        }
      }
      const { targetInfos } = await browser.send("Target.getTargets", {});
      const iframes = targetInfos.filter((t) => t.type === "iframe").length;
      const topButtons = top.nodes.filter((n) => !n.ignored && n.role?.value === "button").length;
      console.log(`10. Frames: ${(frameTree.childFrames ?? []).length} in the page; the top frame's tree has buttons ${topButtons}; ${parts.join("; ")}; out-of-process frame targets ${iframes} (both ports are 127.0.0.1, one site, so Chrome may keep them in one process).`);
      tab.close();
      await browser.send("Target.closeTarget", { targetId }).catch(() => {});
    }

    page.close();
    browser.close();
  } finally {
    await chrome.close();
    await site.close();
  }
}

try {
  await main();
} catch (error) {
  console.error(`Stopped: ${error.message}`);
  process.exitCode = 1;
}
