// M45c: downloads are stopped while a task works in a browser (spec.md §2, "Added after v0 (M45)"), and put back after.
// Over the port this is asked of the browser itself; the extension has its own way (M45e). "Stopped" means no file is
// saved: the request still reaches the site (W4).
//
// FAILS CLOSED: when the browser will not stop them, the work is not run.
import type { CdpTransport } from "./types.ts";

// How many downloads have been stopped since the task began: the hands compare it before and after an act, so a press
// that only started a download is never reported as done.
export interface StoppedDownloads {
  count(): number;
}

export async function withDownloadsStopped<T>(
  browser: CdpTransport,
  work: (stopped: StoppedDownloads) => Promise<T>,
): Promise<T> {
  let begun = 0;
  const off = browser.on("Browser.downloadWillBegin", () => {
    begun += 1;
  });
  try {
    await browser.send("Browser.setDownloadBehavior", { behavior: "deny", eventsEnabled: true });
    return await work({ count: () => begun });
  } finally {
    off();
    // Put back whatever happened above, and also when it may never have been set: asking twice harms nothing. If the
    // browser does not answer, closing this connection puts it back too (checked: scripts/web-act-check.ts).
    await browser.send("Browser.setDownloadBehavior", { behavior: "default" }).catch(() => undefined);
  }
}
