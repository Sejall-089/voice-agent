import type { FetchLike } from "../calendar/CalendarAuth.ts";
import type { Config, ConfigSource } from "../config.ts";
import type { SaveResult } from "../secrets.ts";
import type { SettingsStore } from "../settings.ts";
import {
  GOOGLE_SERVICES,
  GOOGLE_SERVICE_IDS,
  endedKey,
  googleCredentials,
  googleState,
  signedInWithKey,
  type GoogleClient,
  type GoogleCredentials,
  type GoogleNow,
  type GoogleServiceId,
  type GoogleView,
} from "./google.ts";
import { consentUrl, exchangeCode, readRedirect, tellGoogle, type Exchanged } from "./oauth.ts";

// Signing in with Google, in her own browser (M47 part 2, E). Google sends the browser back to an address on this PC that
// exists only while a sign-in is waiting, and answers once.
//
// NOTHING IS EVER PAID. Google lets 100 people in all use an app it hasn't checked, and then turns new sign-ins off by
// itself. It shows that on its own page and tells the app nothing, so all the app can know is that a sign-in was not
// finished; it then says what that may mean, and offers to tell the developer.

export const SIGN_IN_MS = 5 * 60_000;

export const SIGNED_IN = "Signed in.";
export const NOT_FINISHED = "The sign-in wasn't finished.";
export const MAYBE_FULL =
  "The sign-in wasn't finished. If Google said that sign-in is turned off for this app, the app has reached Google's limit of 100 people.";
export const PAUSED = "New Google sign-ins are paused in this app for now. If you're already signed in, nothing changes.";
export const REFUSED = "Google wasn't given permission, so nothing was connected.";
export const NO_SETUP = "This version of the app has no Google sign-in of its own. Add your own Google setup below.";
export const NO_BROWSER = "Your browser didn't open. Try again.";
export const SAVE_FAILED = "You're signed in, but Windows couldn't keep it safely, so nothing was connected. Try again.";
export const DISCONNECTED = "Disconnected.";
export const GOOGLE_NOT_TOLD = "Disconnected on this PC. Google couldn't be told: remove Voice Agent at myaccount.google.com/permissions.";

const whyNot = ({ why, status }: Extract<Exchanged, { ok: false }>, own: boolean): string => {
  switch (why) {
    case "network":
      return "Couldn't reach Google. Check the internet, then try again.";
    case "client":
      return own ? "Google doesn't know that client ID and secret. Check both below." : "Google no longer accepts this version of the app. Update it, then try again.";
    case "scope":
      return "Google signed you in without the permission this needs, so nothing was connected. Try again and allow it.";
    case "no-token":
      return "Google left out part of its answer. Remove Voice Agent at myaccount.google.com/permissions, then sign in again.";
    case "refused":
      return `Google didn't finish the sign-in${status === null ? "" : ` (HTTP ${status})`}. Try again.`;
  }
};

export interface Listener {
  // "http://127.0.0.1:<port>"
  address: string;
  close(): void;
}

export interface GoogleSignInDeps {
  // The services this build can use.
  offered: readonly GoogleServiceId[];
  // Those whose tools are on this run's menu, settled at the start.
  onMenu: readonly GoogleServiceId[];
  resolve: () => { config: Config; source: Readonly<Record<string, ConfigSource>> };
  client: (config: Config) => GoogleClient | null;
  store: SettingsStore;
  save: (changes: Record<string, string>) => Promise<SaveResult>;
  // Every request to that address goes to `answer`, which says what the browser is shown; null is "nothing here".
  listen: (answer: (url: URL) => Promise<string | null>) => Promise<Listener>;
  open: (url: string) => Promise<void>;
  fetchFn: FetchLike;
  // Whether the developer has paused new sign-ins.
  paused: () => Promise<boolean>;
  random: () => string;
  sha256: (value: string) => string;
  after: (ms: number, run: () => void) => () => void;
  log: (line: string) => void;
}

type End = { ok: boolean; sentence: string; limit?: boolean; log: string };

export class GoogleSignIn {
  private waiting: { service: GoogleServiceId; stop: () => void } | null = null;
  private last: GoogleView["last"] = null;

  constructor(private readonly deps: GoogleSignInDeps) {}

  view(): GoogleView {
    const now = this.now();
    const services = this.deps.offered.map((id) => ({ id, state: googleState(id, now) }));
    return {
      setup: now.client === null ? null : now.client.own ? "own" : "app",
      services,
      waiting: this.waiting?.service ?? null,
      last: this.last,
      restart: services.some(({ id, state }) => state === "connected" && !this.deps.onMenu.includes(id)),
    };
  }

  // Read at each request, so a Disconnect holds at once and signing in again needs no restart.
  credentials(service: GoogleServiceId): GoogleCredentials | null {
    return googleCredentials(service, this.now());
  }

  // Google refused `refreshToken` for good: the page offers to sign in again. Not one she has replaced meanwhile.
  endedAtGoogle(service: GoogleServiceId, refreshToken: string): void {
    if (this.credentials(service)?.refreshToken !== refreshToken) return;
    this.deps.store.set(endedKey(service), "yes");
    this.deps.log(`[google] ${service}: ended at Google`);
  }

  // Opens the browser. The page asks `view` how it is going.
  start(service: GoogleServiceId): GoogleView {
    if (this.waiting === null && this.deps.offered.includes(service) && googleState(service, this.now()) !== "env") {
      this.last = null;
      void this.signIn(service);
    }
    return this.view();
  }

  cancel(): GoogleView {
    this.waiting?.stop();
    return this.view();
  }

  async disconnect(service: GoogleServiceId): Promise<GoogleView> {
    const { deps } = this;
    const { config } = this.now();
    const { tokenKey } = GOOGLE_SERVICES[service];
    const token = config[tokenKey];
    if (this.waiting !== null || token === undefined || token === "" || googleState(service, this.now()) === "env") return this.view();
    const from = deps.store.get(signedInWithKey(service));
    const saved = await deps.save({ [tokenKey]: "" });
    if (!saved.ok) return this.ended(service, { ok: false, sentence: "That didn't work. Try again.", log: "not disconnected" });
    deps.store.set(signedInWithKey(service), "");
    deps.store.set(endedKey(service), "");
    // Telling Google ends every sign-in of this person's to that Google project, so not while another still needs it.
    const other = GOOGLE_SERVICE_IDS.find((id) => id !== service && deps.store.get(endedKey(id)) !== "yes" && googleState(id, this.now()) !== "none" && deps.store.get(signedInWithKey(id)) === from);
    if (other !== undefined) {
      const sentence = `${DISCONNECTED} Google still lists Voice Agent, because ${GOOGLE_SERVICES[other].label} uses it.`;
      return this.ended(service, { ok: true, sentence, log: "disconnected; Google not told, the other is still signed in" });
    }
    const told = await tellGoogle(deps.fetchFn, token);
    return this.ended(service, { ok: true, sentence: told ? DISCONNECTED : GOOGLE_NOT_TOLD, log: `disconnected; Google ${told ? "" : "could not be "}told` });
  }

  private now(): GoogleNow {
    const { config, source } = this.deps.resolve();
    return { config, source, client: this.deps.client(config), store: this.deps.store };
  }

  private ended(service: GoogleServiceId, { ok, sentence, limit, log }: End): GoogleView {
    this.last = { service, ok, sentence, limit: limit ?? false };
    this.deps.log(`[google] ${service}: ${log}`);
    return this.view();
  }

  private async signIn(service: GoogleServiceId): Promise<void> {
    let stop = (_end: End): void => undefined;
    const stopped = new Promise<End>((resolve) => (stop = resolve));
    const { client } = this.now();
    const unfinished = (log: string): End => {
      const limit = client?.own === false;
      return { ok: false, sentence: limit ? MAYBE_FULL : NOT_FINISHED, limit, log };
    };
    this.waiting = { service, stop: () => stop(unfinished("cancelled")) };
    let left = false;
    let listener: Listener | undefined;
    const stopTimer = this.deps.after(SIGN_IN_MS, () => stop(unfinished("not finished in five minutes")));
    const attempt = this.ask(service, client, (opened) => (left ? opened.close() : (listener = opened)), () => left);
    const end = await Promise.race([stopped, attempt.catch((): End => ({ ok: false, sentence: "That didn't work. Try again.", log: "failed" }))]);
    left = true;
    stopTimer();
    listener?.close();
    this.waiting = null;
    this.ended(service, end);
  }

  // `left`: she cancelled, or the time ran out. Nothing is kept after that.
  private async ask(service: GoogleServiceId, client: GoogleClient | null, opened: (listener: Listener) => void, left: () => boolean): Promise<End> {
    const { deps } = this;
    if (client === null) return { ok: false, sentence: NO_SETUP, log: "no Google setup" };
    // Someone already signed in takes no new place among Google's 100.
    const isNew = !GOOGLE_SERVICE_IDS.some((id) => deps.store.get(signedInWithKey(id)) === client.id);
    if (!client.own && isNew && (await deps.paused())) return { ok: false, sentence: PAUSED, log: "new sign-ins are paused" };
    if (left()) return { ok: false, sentence: NOT_FINISHED, log: "left" };

    const state = deps.random();
    const verifier = deps.random();
    const { scope, tokenKey } = GOOGLE_SERVICES[service];
    let done = (_end: End): void => undefined;
    const answered = new Promise<End>((resolve) => (done = resolve));
    let used = false;
    let redirectUri = "";

    const listener = await deps.listen(async (url) => {
      const back = readRedirect(url, state);
      if (back.kind === "not-ours" || used || left()) return null;
      used = true;
      const end = back.kind === "refused" ? { ok: false, sentence: REFUSED, log: "refused on Google's page" } : await finish(back.code);
      done(end);
      return end.sentence;
    });
    opened(listener);
    redirectUri = listener.address;

    const finish = async (code: string): Promise<End> => {
      const answer = await exchangeCode(deps.fetchFn, { client, scope, redirectUri }, { code, verifier });
      if (!answer.ok) return { ok: false, sentence: whyNot(answer, client.own), log: `not signed in: ${answer.why}${answer.status === null ? "" : ` (HTTP ${answer.status})`}` };
      if (left()) return { ok: false, sentence: NOT_FINISHED, log: "left" };
      const saved = await deps.save({ [tokenKey]: answer.refreshToken });
      if (!saved.ok) return { ok: false, sentence: SAVE_FAILED, log: "signed in, but the sign-in could not be kept" };
      deps.store.set(signedInWithKey(service), client.id);
      deps.store.set(endedKey(service), "");
      return { ok: true, sentence: SIGNED_IN, log: `signed in with ${client.own ? "her own" : "the app's"} Google setup` };
    };

    try {
      await deps.open(consentUrl({ client, scope, redirectUri }, { state, challenge: deps.sha256(verifier) }));
    } catch {
      return { ok: false, sentence: NO_BROWSER, log: "the browser did not open" };
    }
    deps.log(`[google] ${service}: waiting for the browser`);
    return answered;
  }
}
