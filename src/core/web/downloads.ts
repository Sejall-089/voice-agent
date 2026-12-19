// M45c: downloads are stopped while a task works in a browser (spec.md §2, "Added after v0 (M45)"), and put back after.
// Over the port this is asked of the browser itself; the extension has its own way (M45e). "Stopped" means no file is
// saved: the request still reaches the site (W4).
//
// FAILS CLOSED: when the browser will not stop them, this rejects, and the caller does nothing in the browser.
import type { CdpTransport } from "./types.ts";

export interface StoppedDownloads {
  // How many have been stopped so far: the hands compare it before and after an act, so a press that only started a
  // download is never reported as done.
  count(): number;
  // Downloads work again. Never rejects.
  putBack(): Promise<void>;
}

export async function stopDownloads(browser: CdpTransport): Promise<StoppedDownloads> {
  let begun = 0;
  const off = browser.on("Browser.downloadWillBegin", () => {
    begun += 1;
  });
  const putBack = async (): Promise<void> => {
    off();
    // If the browser does not answer, closing this connection puts it back too (checked: scripts/web-act-check.ts).
    await browser.send("Browser.setDownloadBehavior", { behavior: "default" }).catch(() => undefined);
  };
  try {
    await browser.send("Browser.setDownloadBehavior", { behavior: "deny", eventsEnabled: true });
  } catch (error) {
    // It may have been set all the same: asking twice harms nothing.
    await putBack();
    throw error;
  }
  return { count: () => begun, putBack };
}
