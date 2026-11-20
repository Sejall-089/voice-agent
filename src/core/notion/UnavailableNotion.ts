import type { NotionPage, NotionSurface } from "../types.ts";

// M35 (B3): Settings starts the agent's Chrome; the manual flags and .env are from-source only.
const REASON =
  "I can't reach the agent's Chrome. Open Settings (the gear in the command bar), press Launch " +
  "Chrome for the agent, and open the Notion page there.";

// The default `NotionSurface` (M11) — the exact counterpart of `UnavailableGmail`.
//
// A planner built without a configured Chrome gets this, so "no browser configured" is a
// missing capability that explains itself rather than a null that blows up somewhere deeper.
// In the running app the Notion tools are not even offered to the model when Chrome isn't
// configured (see registry.buildRegistry), so this is the second line of defence, not the
// first.
export class UnavailableNotion implements NotionSurface {
  readOpenPage(): Promise<NotionPage> {
    return Promise.reject(new Error(REASON));
  }
  appendToPage(): Promise<void> {
    return Promise.reject(new Error(REASON));
  }
}
