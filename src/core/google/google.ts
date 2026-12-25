import type { Config, ConfigSource } from "../config.ts";
import type { SettingsStore } from "../settings.ts";

// Google in the app (M47 part 2, E): which Google project signs people in, and what each sign-in gives.
//
// CALENDAR AND EMAIL ARE TWO SIGN-INS, each asking for one thing, so either can be used without the other. A token is kept
// with the client it came from, because it works with no other: a person who puts in their own Google setup signs in again.

export type GoogleServiceId = "calendar" | "email";
export interface GoogleService {
  label: string;
  scope: string;
  tokenKey: string;
}
export const GOOGLE_SERVICES: Readonly<Record<GoogleServiceId, GoogleService>> = {
  // Read and write events, and nothing else of the calendar.
  calendar: { label: "Calendar", scope: "https://www.googleapis.com/auth/calendar.events", tokenKey: "GOOGLE_REFRESH_TOKEN" },
  // Read only: with this Google refuses to send, delete, or mark as read.
  email: { label: "Email", scope: "https://www.googleapis.com/auth/gmail.readonly", tokenKey: "GOOGLE_EMAIL_REFRESH_TOKEN" },
};
export const GOOGLE_SERVICE_IDS = ["calendar", "email"] as const;
export const isGoogleService = (value: unknown): value is GoogleServiceId => value === "calendar" || value === "email";

export interface GoogleClient {
  id: string;
  secret: string;
  // Hers, from "Use your own Google setup", and not the app's.
  own: boolean;
}

const text = (value: string | undefined): string => value?.trim() ?? "";

// Hers when she set one, else the app's. Half of one is not one: nothing falls back to the app's behind her.
export function googleClient(config: Config, builtIn: { id: string; secret: string } | null): GoogleClient | null {
  const id = text(config["GOOGLE_CLIENT_ID"]);
  const secret = text(config["GOOGLE_CLIENT_SECRET"]);
  if (id !== "" && secret !== "") return { id, secret, own: true };
  if (id !== "" || secret !== "" || builtIn === null) return null;
  return { ...builtIn, own: false };
}

export interface GoogleNow {
  config: Config;
  source: Readonly<Record<string, ConfigSource>>;
  client: GoogleClient | null;
  store: Pick<SettingsStore, "get">;
}

// again: there is a token, and it came from another Google setup than the one in use, or Google has ended it.
// env: from .env, which this app only reads.
export type GoogleState = "none" | "connected" | "again" | "env";

export const signedInWithKey = (service: GoogleServiceId): string => `google.${service}.client`;
// "yes" once Google has said the sign-in is over.
export const endedKey = (service: GoogleServiceId): string => `google.${service}.ended`;

export function googleState(service: GoogleServiceId, { config, source, client, store }: GoogleNow): GoogleState {
  const { tokenKey } = GOOGLE_SERVICES[service];
  if (text(config[tokenKey]) === "") return "none";
  if (client === null) return "again";
  if (source[tokenKey] === "env") return "env";
  return store.get(signedInWithKey(service)) === client.id && store.get(endedKey(service)) !== "yes" ? "connected" : "again";
}

export interface GoogleCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

// What a request to Google is made with, or null when there is no sign-in to make it with.
export function googleCredentials(service: GoogleServiceId, now: GoogleNow): GoogleCredentials | null {
  const state = googleState(service, now);
  if (now.client === null || (state !== "connected" && state !== "env")) return null;
  return { clientId: now.client.id, clientSecret: now.client.secret, refreshToken: text(now.config[GOOGLE_SERVICES[service].tokenKey]) };
}

// What the Accounts page is told. Never an ID, a secret or a token.
export interface GoogleView {
  // Whose Google setup signs in: hers, the app's, or none (this build has none, or hers is half filled in).
  setup: "own" | "app" | null;
  services: readonly { id: GoogleServiceId; state: GoogleState }[];
  waiting: GoogleServiceId | null;
  // How the last one ended. `limit`: Google may have turned sign-in off for the app, so telling the developer is offered.
  last: { service: GoogleServiceId; ok: boolean; sentence: string; limit: boolean } | null;
  // Something signed in to here is not on this run's menu yet.
  restart: boolean;
}
