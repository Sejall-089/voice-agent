// M45b: reading the page a CDP connection is on. READ-ONLY: it asks for the accessibility trees, the DOM snapshot and
// the view's size, and nothing else. It clicks, types, scrolls and runs nothing in the page.
//
// IN THIS ORDER:
//   1. the address is judged (pages.ts). A refused page ends here: none of its content has been asked for;
//   2. the trees of this page's own frames, and of no other site's;
//   3. the snapshot and the view;
//   4. the address again. Another document since step 1 means the parts may not belong together, so it is all read once
//      more, and then given up on. A control's facts must come from the same document as its name.
//
// Chrome builds a page's accessibility tree only after `Accessibility.enable`, and builds it late: W1 read YouTube as
// 2 nodes beside a big page. So a tree that is tiny beside its snapshot is asked for again, for up to 3 seconds.
import { buildWebPage, readableFrames, type RawPage } from "./page.ts";
import { judgePage, PageRefused } from "./pages.ts";
import { list, record } from "./snapshot.ts";
import { CdpError, WebReadFailed, type CdpTransport, type WebPage } from "./types.ts";

export const TREE_WAIT_MS = 3000;
export const TREE_POLL_MS = 250;
const FEW_AX_NODES = 20;
const MANY_DOM_NODES = 300;

function domNodes(snapshot: unknown): number {
  return list(record(snapshot)["documents"]).reduce<number>(
    (sum, doc) => sum + list(record(record(doc)["nodes"])["nodeName"]).length,
    0,
  );
}

async function frameTreeOf(cdp: CdpTransport): Promise<unknown> {
  return record(await cdp.send("Page.getFrameTree"))["frameTree"];
}

// Null when the browser no longer knows one of the frames: the page changed since its frames were listed.
async function treesOf(
  cdp: CdpTransport,
  frames: readonly { id: string }[],
): Promise<Record<string, readonly unknown[]> | null> {
  const trees: Record<string, readonly unknown[]> = {};
  for (const { id } of frames) {
    try {
      trees[id] = list(record(await cdp.send("Accessibility.getFullAXTree", { frameId: id }))["nodes"]);
    } catch (error) {
      if (error instanceof CdpError && error.kind === "rejected") return null;
      throw error;
    }
  }
  return trees;
}

function refuseOr(url: string, privateWindow: boolean): string {
  const judged = judgePage({ url, privateWindow });
  if ("refused" in judged) throw new PageRefused(judged.refused);
  return judged.host;
}

// `privateWindow`: true also when the caller cannot tell. Throws PageRefused, WebReadFailed or CdpError.
export async function readWebPage(
  cdp: CdpTransport,
  { privateWindow, sleep }: { privateWindow: boolean; sleep: (ms: number) => Promise<void> },
): Promise<WebPage> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const frameTree = await frameTreeOf(cdp);
    const before = readableFrames(frameTree);
    const host = refuseOr(before[0]!.url, privateWindow);
    await cdp.send("Accessibility.enable");
    let ax = await treesOf(cdp, before);
    let snapshot = await cdp.send("DOMSnapshot.captureSnapshot", { computedStyles: [] });
    if (ax === null) continue;
    const tiny = (): boolean => ax !== null && ax[before[0]!.id]!.length < FEW_AX_NODES && domNodes(snapshot) > MANY_DOM_NODES;
    for (let waited = 0; tiny() && waited < TREE_WAIT_MS; waited += TREE_POLL_MS) {
      await sleep(TREE_POLL_MS);
      ax = await treesOf(cdp, before);
      // The page was still being built, so where things were a moment ago is out of date too.
      snapshot = await cdp.send("DOMSnapshot.captureSnapshot", { computedStyles: [] });
    }
    if (ax === null) continue;
    const metrics = await cdp.send("Page.getLayoutMetrics");
    const after = readableFrames(await frameTreeOf(cdp));
    const same = after.length === before.length && after.every((frame, at) => frame.loaderId === before[at]!.loaderId);
    if (!same) continue;
    const raw: RawPage = { frameTree, ax, snapshot, metrics };
    return buildWebPage(raw, host);
  }
  throw new WebReadFailed("changed");
}
