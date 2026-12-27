import type { CalendarAuth } from "../calendar/CalendarAuth.ts";
import { GoogleApi, GoogleRefusal } from "../google/GoogleApi.ts";
import type { InboxEmail, InboxRead, InboxSurface } from "../types.ts";
import { listParams, MAX_EMAILS, toInboxEmail, type GmailMessage, type InboxQuery } from "./inboxMap.ts";

const BASE = "https://gmail.googleapis.com/gmail/v1/users/me";

// Gmail refuses a person's app that asks for too much at the same moment.
const AT_ONCE = 5;

// Her inbox through Google's API (M47 part 2, F), read only: the sign-in is `gmail.readonly`, so Google itself refuses
// anything else, marking as read included. Only GETs are written here.
//
// Not the email open in the agent's Chrome (ChromeGmail.ts), which stays as it is.
export class GmailInbox implements InboxSurface {
  private readonly api: GoogleApi;

  constructor({ auth, fetchFn }: { auth: CalendarAuth; fetchFn?: typeof globalThis.fetch }) {
    this.api = new GoogleApi({ service: "email", base: BASE, auth, fetchFn: fetchFn ?? globalThis.fetch });
  }

  async read(query: InboxQuery): Promise<InboxRead> {
    const list = await this.api.request<{ messages?: { id?: string }[]; nextPageToken?: string }>(
      "GET",
      `/messages?${listParams(query).toString()}`,
    );
    const ids = (list.messages ?? []).flatMap(({ id }) => (typeof id === "string" ? [id] : [])).slice(0, MAX_EMAILS);
    const emails: InboxEmail[] = [];
    for (let at = 0; at < ids.length; at += AT_ONCE) {
      const read = await Promise.all(ids.slice(at, at + AT_ONCE).map((id) => this.one(id)));
      emails.push(...read.filter((email) => email !== null));
    }
    // In Google's order, the last to arrive first. Its page doesn't say so; her inbox did, 148 of 148 (scripts/gmail-recon.ts).
    return { emails, more: typeof list.nextPageToken === "string" && list.nextPageToken !== "" };
  }

  // Null: deleted since it was listed.
  private async one(id: string): Promise<InboxEmail | null> {
    try {
      return toInboxEmail(await this.api.request<GmailMessage>("GET", `/messages/${encodeURIComponent(id)}?format=full`));
    } catch (error) {
      if (error instanceof GoogleRefusal && error.status === 404) return null;
      throw error;
    }
  }
}
