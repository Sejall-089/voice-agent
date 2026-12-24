// M45c: waiting for a page to settle after an act, so the next round reads what the act did (docs/M45-plan.md, "How it
// fits M44's loop"): until a load that began is over, and then until nothing in the page has changed for 300 ms.
//
// Measured on the local test site (W4, and the probe of 2026-12-19): a send's page load is announced 13 to 20 ms after
// the click, sometimes after the click's own reply. 300 ms of quiet covers that gap, and a load that begins during it
// takes the quiet's answer away with the old document, which is why a failed wait is simply tried again.
//
// Keys K6: some pages never finish loading. Google's results were in after 1 s and said they were still loading for 9.3 more,
// so a task sat out its 10 s and ended when she looked elsewhere. So a page still loading is read once its NEW document is
// there, all of that document's own content is in, and nothing in it has changed for a whole second. Until the new document is
// there it is the old page, which is never settled on.
import { contentIn, quiet } from "./pageScripts.ts";
import { record } from "./snapshot.ts";
import { CdpError, type CdpTransport } from "./types.ts";
import { PageAsked, type PageWatch } from "./watch.ts";

export const QUIET_MS = 300;
// A page that never stops changing (a clock, an advert) is read as it is after this long.
export const QUIET_LIMIT_MS = 3000;
// The quiet asked of a page that is still loading.
export const LOADING_QUIET_MS = 1000;
// A page that is still loading after this long is read as it is.
export const LOAD_LIMIT_MS = 10_000;
const POLL_MS = 50;

export const WORLD_NAME = "voice-agent";

type Send = (method: string, params: Readonly<Record<string, unknown>>) => Promise<unknown>;

// The app's own world in a frame: the page's scripts cannot reach it. The same one each time until the document goes.
export async function worldOf(send: Send, frameId: string): Promise<number> {
  const id = record(await send("Page.createIsolatedWorld", { frameId, worldName: WORLD_NAME }))["executionContextId"];
  if (typeof id !== "number") throw new Error("the page gave no world to run in");
  return id;
}

// Never fails: a page that cannot be waited for is read as it is. `asked`: the page opened a dialog meanwhile.
export async function settlePage(
  cdp: CdpTransport,
  watch: PageWatch,
  time: { sleep(ms: number): Promise<void>; now(): number },
): Promise<"settled" | "asked"> {
  const send: Send = (method, params) => watch.race(cdp.send(method, params));
  const until = time.now() + LOAD_LIMIT_MS;
  while (!watch.asked && time.now() < until) {
    const loading = watch.loading;
    if (loading && !watch.newDocument) {
      await time.sleep(POLL_MS);
      continue;
    }
    const before = watch.navigations;
    try {
      const world = await worldOf(send, watch.frame);
      if (loading) {
        const answer = await send("Runtime.callFunctionOn", { functionDeclaration: contentIn.toString(), executionContextId: world, returnByValue: true });
        if (record(record(answer)["result"])["value"] !== true) {
          await time.sleep(POLL_MS);
          continue;
        }
      }
      await send("Runtime.callFunctionOn", {
        functionDeclaration: quiet.toString(),
        executionContextId: world,
        arguments: [{ value: loading ? LOADING_QUIET_MS : QUIET_MS }, { value: QUIET_LIMIT_MS }],
        awaitPromise: true,
      });
      // A load that began during the quiet is waited for, unless its document is the one that was quiet.
      if (watch.navigations === before && (!watch.loading || (loading && watch.newDocument))) return "settled";
    } catch (error) {
      if (error instanceof PageAsked) return "asked";
      // M45d. The tab itself is gone (a pop-up that closed): there is nothing left to wait for.
      if (error instanceof CdpError && error.kind === "closed") return "settled";
      await time.sleep(POLL_MS);
    }
  }
  return watch.asked ? "asked" : "settled";
}
