// Pictures of the local test site's pages, for the web task eval (tests/eval/webTask.eval.test.ts): its browser cases
// go to the planner with a screenshot, as the app sends one with "Let it see my screen" on. Taken in a throwaway
// headless Chrome on 127.0.0.1, so nothing of anyone's is in them. The page only, with no browser frame: the app's
// picture is the whole screen, so this is close, not the same.
//
//   npx vite-node scripts/test-site-shots.ts      (ELECTRON_RUN_AS_NODE cleared)
//
// Writes tests/eval/fixtures/site-<page>.jpg.
import { writeFileSync } from "node:fs";
import { listPages } from "../src/core/browser/CdpClient.ts";
import { PortTransport } from "../src/core/browser/PortTransport.ts";
// @ts-expect-error a plain .mjs helper with no types
import { startTestSite } from "./test-site.mjs";
// @ts-expect-error a plain .mjs helper with no types
import { throwawayChrome } from "./recon-cdp.mjs";

const PAGES = ["search", "form", "checkout", "widgets", "redirect"] as const;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const site = await startTestSite({ port: 0, other: 0 });
const chrome = await throwawayChrome({ headless: true, extra: ["--window-size=1280,672"] });
try {
  const tab = await PortTransport.toTab((await listPages(chrome.base))[0]!);
  await tab.send("Page.enable");
  for (const page of PAGES) {
    const loaded = new Promise<void>((resolve) => {
      const off = tab.on("Page.loadEventFired", () => {
        off();
        resolve();
      });
    });
    await tab.send("Page.navigate", { url: `${site.origin}/${page}.html` });
    await loaded;
    await sleep(300);
    const shot = (await tab.send("Page.captureScreenshot", { format: "jpeg", quality: 70 })) as { data: string };
    const file = new URL(`../tests/eval/fixtures/site-${page}.jpg`, import.meta.url);
    writeFileSync(file, Buffer.from(shot.data, "base64"));
    console.log(`site-${page}.jpg: ${Math.round((shot.data.length * 3) / 4 / 1024)} KB`);
  }
  tab.close();
} finally {
  await chrome.close();
  await site.close();
}
