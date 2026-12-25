import { googleAuthError } from "../errors.ts";
import type { InboxRead, InboxSurface } from "../types.ts";

// A planner built without an inbox can read none.
export class UnavailableInbox implements InboxSurface {
  read(): Promise<InboxRead> {
    return Promise.reject(googleAuthError("not-connected", "email"));
  }
}
