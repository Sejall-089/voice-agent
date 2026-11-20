import type { EmailMessage, GmailSurface } from "../types.ts";

// M35 (B3): Settings starts the agent's Chrome; the manual flags and .env are from-source only.
const REASON =
  "I can't reach the agent's Chrome. Open Settings (the gear in the command bar), press Launch " +
  "Chrome for the agent, and sign in to Gmail there.";

// The default `GmailSurface` (M10) — the exact counterpart of `UnavailableSender`.
//
// A Planner built without a configured Chrome gets this, so "no browser configured" is a
// missing capability that explains itself rather than a null that blows up somewhere deeper.
// In the running app the Gmail tools are not even offered to the model when Chrome isn't
// configured (see registry.buildRegistry), so this is the second line of defence, not the first.
export class UnavailableGmail implements GmailSurface {
  readOpenEmail(): Promise<EmailMessage> {
    return Promise.reject(new Error(REASON));
  }
  // Not a refusal: with no browser configured there is simply no open email to hint at.
  hasOpenEmail(): Promise<boolean> {
    return Promise.resolve(false);
  }
  openReplyBox(): Promise<void> {
    return Promise.reject(new Error(REASON));
  }
  readComposeText(): Promise<string | null> {
    return Promise.reject(new Error(REASON));
  }
  readComposeRecipients(): Promise<string | null> {
    return Promise.reject(new Error(REASON));
  }
  setComposeText(): Promise<void> {
    return Promise.reject(new Error(REASON));
  }
  clickSend(): Promise<void> {
    return Promise.reject(new Error(REASON));
  }
}
