import { GoogleApi } from "../google/GoogleApi.ts";
import { mapEvent, mapEvents, toGoogleEvent, toGoogleMove } from "./googleCalendarMap.ts";
import type { CalendarAuth } from "./CalendarAuth.ts";
import type { GoogleEvent } from "./googleCalendarMap.ts";
import type { CalendarEvent, CalendarSurface, EventDraft } from "../types.ts";

const BASE = "https://www.googleapis.com/calendar/v3";
// M13 acts on the primary calendar only (spec §6c). Named as a constant rather than inlined
// four times, so the day this becomes a choice there is one place to change.
const CALENDAR_ID = "primary";

// The real `CalendarSurface` (M13): Google Calendar over its own HTTP API.
//
// Deliberately THIN, the same way `ChromeGmail` is thin — every judgement call lives either in
// `googleCalendarMap.ts` (which is pure and exhaustively tested) or in the tools (which are
// tested against a fake), and what a refusal means is `GoogleApi.ts`. What is left here is request-shaping.

export interface GoogleCalendarOptions {
  auth: CalendarAuth;
  fetchFn?: typeof globalThis.fetch;
}

export class GoogleCalendar implements CalendarSurface {
  private readonly api: GoogleApi;
  // The calendar's timezone changes about never, and it is read on nearly every call — for
  // narration, for the confirm dialog, for the result text. Fetched once per app run.
  private timeZone: string | null = null;

  constructor(options: GoogleCalendarOptions) {
    this.api = new GoogleApi({ service: "calendar", base: BASE, auth: options.auth, fetchFn: options.fetchFn ?? globalThis.fetch });
  }

  // Read from the EVENTS collection, not from `GET /calendars/primary`.
  //
  // This was M13's first live bug, and a good one. `/calendars/primary` is the Calendars
  // resource, which the `calendar.events` scope does not grant — it returns 403
  // ACCESS_TOKEN_SCOPE_INSUFFICIENT. Since this method is the FIRST call in nearly every
  // path (narration, the confirm dialog, readSchedule's handler), every single calendar
  // instruction failed on its opening request, while the token itself was perfectly fine.
  //
  // The events list response carries the calendar's timezone at its top level, so the fix
  // needs no extra scope and no reconnect: ask the collection we already have permission for.
  // `maxResults=1` because the events themselves are irrelevant here — only the envelope is.
  async calendarTimeZone(): Promise<string> {
    if (this.timeZone !== null) return this.timeZone;
    const page = await this.api.request<{ timeZone?: string }>(
      "GET",
      `/calendars/${CALENDAR_ID}/events?maxResults=1`,
    );
    // A calendar with no timezone shouldn't happen; UTC is the one fallback that is wrong in a
    // visible, obvious way rather than a plausible one.
    this.timeZone = page.timeZone ?? "UTC";
    return this.timeZone;
  }

  async listUpcoming(from: string, to: string, limit: number): Promise<CalendarEvent[]> {
    const query = new URLSearchParams({
      timeMin: from,
      timeMax: to,
      maxResults: String(limit),
      // Expand recurring series into individual occurrences, ordered by when they happen.
      // Without this a weekly standup comes back once, as a rule, with a start date months ago.
      singleEvents: "true",
      orderBy: "startTime",
      showDeleted: "false",
    });
    const page = await this.api.request<{ items?: GoogleEvent[]; timeZone?: string }>(
      "GET",
      `/calendars/${CALENDAR_ID}/events?${query.toString()}`,
    );
    this.rememberTimeZone(page.timeZone);
    return mapEvents(page.items ?? []);
  }

  async findEvent(query: string, from: string, to: string): Promise<CalendarEvent[]> {
    const params = new URLSearchParams({
      q: query,
      timeMin: from,
      timeMax: to,
      // Deliberately more than the caller can use: the tool refuses on more than one match, so
      // it needs to SEE the extras. Capping at 1 would turn an ambiguous request into a
      // confident wrong answer, which is the exact failure the default-deny rule exists for.
      maxResults: "10",
      singleEvents: "true",
      orderBy: "startTime",
      showDeleted: "false",
    });
    const page = await this.api.request<{ items?: GoogleEvent[]; timeZone?: string }>(
      "GET",
      `/calendars/${CALENDAR_ID}/events?${params.toString()}`,
    );
    this.rememberTimeZone(page.timeZone);
    return mapEvents(page.items ?? []);
  }

  // Every events listing carries the calendar's timezone in its envelope, so take it while
  // it is going spare. In practice this means `calendarTimeZone()` almost never has to make
  // a request of its own — `readSchedule` and `moveEvent` both list before they need it.
  private rememberTimeZone(timeZone: string | undefined): void {
    if (this.timeZone === null && typeof timeZone === "string" && timeZone.length > 0) {
      this.timeZone = timeZone;
    }
  }

  async getEvent(id: string): Promise<CalendarEvent> {
    const raw = await this.api.request<GoogleEvent>(
      "GET",
      `/calendars/${CALENDAR_ID}/events/${encodeURIComponent(id)}`,
    );
    return mapEvent(raw);
  }

  async createEvent(draft: EventDraft): Promise<CalendarEvent> {
    const timeZone = await this.calendarTimeZone();
    const created = await this.api.request<GoogleEvent>(
      "POST",
      `/calendars/${CALENDAR_ID}/events?sendUpdates=all`,
      toGoogleEvent(draft, timeZone),
    );
    return mapEvent(created);
  }

  async moveEvent(id: string, start: string, end: string): Promise<CalendarEvent> {
    const timeZone = await this.calendarTimeZone();
    // PATCH, not PUT: a move changes the times and must not be able to erase a description, a
    // guest list, or a meeting link this app never modelled.
    const moved = await this.api.request<GoogleEvent>(
      "PATCH",
      `/calendars/${CALENDAR_ID}/events/${encodeURIComponent(id)}?sendUpdates=all`,
      toGoogleMove(start, end, timeZone),
    );
    return mapEvent(moved);
  }

  // `sendUpdates=all` on both writes above is explicit rather than left to Google's default,
  // and it is the honest setting: the confirm dialog told the user their guests would be
  // emailed, so the request has to actually do that. On an event with no guests it notifies
  // nobody, which is why one value is correct for both cases.
}
