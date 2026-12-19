// M45c: waiting for a page to settle after an act, so the next round reads what the act did (docs/M45-plan.md, "How it
// fits M44's loop"): until a load that began is over, and then until nothing in the page has changed for 300 ms.
//
// Measured on the local test site (W4, and the probe of 2026-12-19): a send's page load is announced 13 to 20 ms after
// the click, sometimes after the click's own reply. 300 ms of quiet covers that gap, and a load that begins during it
// takes the quiet's answer away with the old document, which is why a failed wait is simply tried again.
import { quiet } from "./pageScripts.ts";
import { record } from "./snapshot.ts";
import { CdpError, type CdpTransport } from "./types.ts";
import { PageAsked, type PageWatch } from "./watch.ts";

export const QUIET_MS = 300;
// A page that never stops changing (a clock, an advert) is read as it is after this long.
export const QUIET_LIMIT_MS = 3000;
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
    if (watch.loading) {
      await time.sleep(POLL_MS);
      continue;
    }
    const before = watch.navigations;
    try {
      await send("Runtime.callFunctionOn", {
        functionDeclaration: quiet.toString(),
        executionContextId: await worldOf(send, watch.frame),
        arguments: [{ value: QUIET_MS }, { value: QUIET_LIMIT_MS }],
        awaitPromise: true,
      });
      if (!watch.loading && watch.navigations === before) return "settled";
    } catch (error) {
      if (error instanceof PageAsked) return "asked";
      // M45d. The tab itself is gone (a pop-up that closed): there is nothing left to wait for.
      if (error instanceof CdpError && error.kind === "closed") return "settled";
      await time.sleep(POLL_MS);
    }
  }
  return watch.asked ? "asked" : "settled";
}
