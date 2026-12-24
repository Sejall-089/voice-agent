// Keys recon, the web half (docs/keys-plan.md, step 1): what the search box of a real site looks like to the app, and
// whether Ctrl+V sent into a page is taken as a paste.
//
//   node node_modules/vite-node/vite-node.mjs scripts/search-boxes-recon.ts
//
// In its OWN headless throwaway Chrome (a temporary profile, deleted after), signed in to nothing. It opens each site's
// public first page, focuses the search box and reads its markup with the app's own page script. It types nothing, presses
// nothing on a site, answers no cookie banner, and gets past no check for robots: a site that shows one is reported so.
// Paste is tried on a page of its own, which stops it before anything is read: her clipboard is not read or changed.
import { listPages, type PageTarget } from "../src/core/browser/CdpClient.ts";
import { PortTransport } from "../src/core/browser/PortTransport.ts";
import { isSearchForm, type FormShape } from "../src/core/web/facts.ts";
import { whatIsThere, type LiveReport } from "../src/core/web/pageScripts.ts";
// @ts-expect-error a plain script with no types
import { throwawayChrome } from "./recon-cdp.mjs";

const SITES = {
  YouTube: "https://www.youtube.com/", Wikipedia: "https://en.wikipedia.org/wiki/Main_Page", Amazon: "https://www.amazon.in/",
  GitHub: "https://github.com/search", Reddit: "https://www.reddit.com/", Spotify: "https://open.spotify.com/search", Google: "https://www.google.com/",
};
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// The first showing box that calls itself a search, through open shadow trees. Focused, then read from the focus.
const FOCUS_SEARCH = `(() => {
  const all = (root) => [...root.querySelectorAll('*')].flatMap((e) => e.shadowRoot ? [e, ...all(e.shadowRoot)] : [e]);
  const shows = (e) => { const r = e.getBoundingClientRect(); return r.width > 20 && r.height > 5; };
  const says = (e) => ['type', 'role', 'name', 'id', 'aria-label', 'placeholder', 'title'].map((a) => e.getAttribute(a) || '').join(' ').toLowerCase();
  const boxes = all(document).filter((e) => (e.matches('input,textarea') || e.isContentEditable) && !['hidden', 'checkbox', 'radio', 'submit', 'button'].includes(e.type) && shows(e));
  const box = boxes.find((e) => /search|(^| )q( |$)|query/.test(says(e)));
  if (!box) return 'boxes ' + boxes.length;
  box.focus();
  return 'ok';
})()`;
const FOCUSED = "(() => { let e = document.activeElement; while (e && e.shadowRoot && e.shadowRoot.activeElement) e = e.shadowRoot.activeElement; return e; })()";

const chrome = await throwawayChrome({ headless: true, extra: ["--window-size=1280,900"] });
try {
  const open = async (url: string): Promise<PortTransport> => {
    const target = (await (await fetch(`${chrome.base}/json/new?${encodeURIComponent(url)}`, { method: "PUT" })).json()) as PageTarget;
    return await PortTransport.toTab(target);
  };
  const value = async (tab: PortTransport, expression: string): Promise<unknown> =>
    ((await tab.send("Runtime.evaluate", { expression, returnByValue: true })) as { result: { value?: unknown } }).result.value;

  const form = (shape: FormShape | null): string =>
    shape === null ? "none reported" : `${shape.method || "get"}, ${shape.fields.length} fields, search form: ${isSearchForm(shape) ? "YES" : "no"}`;

  const lines = await Promise.all(
    Object.entries(SITES).map(async ([name, url]) => {
      try {
        const tab = await open(url);
        let found = "";
        for (let tries = 0; tries < 20 && found !== "ok"; tries += 1) {
          await sleep(1000);
          found = String(await value(tab, FOCUS_SEARCH));
        }
        if (found !== "ok") return `${name}: no search box found (${found}; title ${String(await value(tab, "document.title")).length} characters)`;
        const { result } = (await tab.send("Runtime.evaluate", { expression: FOCUSED })) as { result: { objectId: string } };
        const report = (
          (await tab.send("Runtime.callFunctionOn", {
            objectId: result.objectId, functionDeclaration: whatIsThere.toString(), arguments: [{ value: null }], returnByValue: true,
          })) as { result: { value: LiveReport } }
        ).result.value;
        const node = report.path[0]!;
        const holder = report.path.find(({ tag }) => tag === "FORM");
        return (
          `${name}: ${node.tag} type=${node.type || "-"} role=${node.role || "-"} name=${node.name || "-"} id=${node.id || "-"} aria="${node.ariaLabel}"` +
          `\n    form: ${form(node.form)}; inside a <form>: ${holder === undefined ? "no" : "yes"}`
        );
      } catch (error) {
        return `${name}: ${(error as Error).message}`;
      }
    }),
  );
  console.log(lines.join("\n"));

  const own = await PortTransport.toTab((await listPages(chrome.base)).find(({ url }) => url === "about:blank")!);
  await own.send("Page.bringToFront");
  await value(own, `document.body.innerHTML = '<input id=a>'; window.seen = []; document.addEventListener('paste', (e) => { e.preventDefault(); seen.push('paste'); }); document.getElementById('a').focus()`);
  const press = async (key: string, code: string, vk: number, modifiers: number, extra: object = {}): Promise<void> => {
    for (const type of ["rawKeyDown", "keyUp"]) await own.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: vk, modifiers, ...(type === "keyUp" ? {} : extra) });
  };
  await press("v", "KeyV", 86, 2);
  await sleep(200);
  console.log(`\nCtrl+V as the app sends keys today: the page ${JSON.stringify(await value(own, "seen")) === '["paste"]' ? "is told of a paste" : "is told of nothing"}`);
  await value(own, "seen = []");
  await press("v", "KeyV", 86, 2, { commands: ["paste"] });
  await sleep(200);
  console.log(`Ctrl+V with the paste command named: ${JSON.stringify(await value(own, "seen"))}`);
} finally {
  await chrome.close();
}
