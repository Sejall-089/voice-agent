import { describe, expect, it } from "vitest";
import type { Config, ConfigSource } from "../../src/core/config.ts";
import { signedInWithKey, type GoogleClient, type GoogleServiceId } from "../../src/core/google/google.ts";
import {
  DISCONNECTED,
  GOOGLE_NOT_TOLD,
  GoogleSignIn,
  MAYBE_FULL,
  NO_BROWSER,
  NO_SETUP,
  NOT_FINISHED,
  PAUSED,
  REFUSED,
  SAVE_FAILED,
  SIGN_IN_MS,
  SIGNED_IN,
} from "../../src/core/google/GoogleSignIn.ts";
import { InMemorySettings } from "../../src/core/settings.ts";
import { listenOnThisPc, randomToken, sha256Url } from "../../src/main/google/loopback.ts";
import { CALENDAR, FakeGoogle, GMAIL } from "./fakeGoogle.ts";

// M47 part 2, E. The sign-in as a whole: the real address on this PC, the real keys, and a stand-in Google with its own rules.

const APP: GoogleClient = { id: "app.apps.googleusercontent.com", secret: "GOCSPX-app-secret", own: false };
const HERS: GoogleClient = { id: "hers.apps.googleusercontent.com", secret: "GOCSPX-her-secret", own: true };

function world(options: { client?: GoogleClient | null; onMenu?: GoogleServiceId[]; config?: Config; source?: Record<string, ConfigSource> } = {}) {
  const google = new FakeGoogle({ [APP.id]: APP.secret, [HERS.id]: HERS.secret });
  const store = new InMemorySettings();
  const w = {
    google,
    store,
    config: { ...options.config } as Record<string, string>,
    client: options.client === undefined ? APP : options.client,
    paused: false,
    pausedAsked: 0,
    keeps: true,
    opens: true,
    openedPages: [] as string[],
    shown: [] as { status: number; text: string }[],
    // The browser's trip, when a test wants to take it itself.
    travel: true,
    lines: [] as string[],
    timers: [] as { ms: number; run: () => void; stopped: boolean }[],
    listening: 0,
    async settled(): Promise<void> {
      for (let i = 0; i < 400 && signIn.view().waiting !== null; i += 1) await new Promise((resolve) => setTimeout(resolve, 2));
      expect(signIn.view().waiting).toBeNull();
    },
    async waitFor(what: () => boolean): Promise<void> {
      for (let i = 0; i < 400 && !what(); i += 1) await new Promise((resolve) => setTimeout(resolve, 2));
      expect(what()).toBe(true);
    },
    async visit(address: string): Promise<{ status: number; text: string }> {
      const response = await fetch(address);
      const seen = { status: response.status, text: await response.text() };
      w.shown.push(seen);
      return seen;
    },
  };
  const signIn = new GoogleSignIn({
    offered: ["calendar", "email"],
    onMenu: options.onMenu ?? [],
    resolve: () => ({ config: w.config, source: options.source ?? {} }),
    client: () => w.client,
    store,
    save: async (changes) => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      if (!w.keeps) return { ok: false, problems: ["Windows couldn't keep it."] } as never;
      Object.assign(w.config, changes);
      return { ok: true } as never;
    },
    listen: async (answer) => {
      const listener = await listenOnThisPc(answer);
      w.listening += 1;
      return { address: listener.address, close: () => ((w.listening -= 1), listener.close()) };
    },
    open: async (url) => {
      if (!w.opens) throw new Error("no browser");
      w.openedPages.push(url);
      const back = google.consent(url);
      if (back !== null && w.travel) setTimeout(() => void w.visit(back), 2);
    },
    fetchFn: google.fetch,
    paused: async () => ((w.pausedAsked += 1), w.paused),
    random: randomToken,
    sha256: sha256Url,
    after: (ms, run) => {
      const timer = { ms, run, stopped: false };
      w.timers.push(timer);
      return () => void (timer.stopped = true);
    },
    log: (line) => void w.lines.push(line),
  });
  return Object.assign(w, { signIn });
}

const state = (w: ReturnType<typeof world>, id: GoogleServiceId) => w.signIn.view().services.find((service) => service.id === id)!.state;

describe("signing in", () => {
  it("opens Google's page, keeps the sign-in, and says so in the app and in the browser", async () => {
    const w = world();
    expect(state(w, "calendar")).toBe("none");
    expect(w.signIn.start("calendar").waiting).toBe("calendar");
    await w.settled();
    expect(w.signIn.view()).toMatchObject({ last: { service: "calendar", ok: true, sentence: SIGNED_IN, limit: false }, restart: true });
    expect(state(w, "calendar")).toBe("connected");
    expect(state(w, "email")).toBe("none");
    expect(w.google.live.has(w.config["GOOGLE_REFRESH_TOKEN"]!)).toBe(true);
    expect(w.signIn.credentials("calendar")).toEqual({ clientId: APP.id, clientSecret: APP.secret, refreshToken: w.config["GOOGLE_REFRESH_TOKEN"] });
    await w.waitFor(() => w.shown.length === 1);
    expect(w.shown[0]!.status).toBe(200);
    expect(w.shown[0]!.text).toContain(SIGNED_IN);
    // Over: nothing listens, and the five minutes are not still running.
    expect(w.listening).toBe(0);
    expect(w.timers.map(({ ms, stopped }) => [ms, stopped])).toEqual([[SIGN_IN_MS, true]]);
  });

  it("asks for the one thing it is for, and each sign-in is its own", async () => {
    const w = world({ onMenu: ["calendar", "email"] });
    w.signIn.start("calendar");
    await w.settled();
    w.signIn.start("email");
    await w.settled();
    expect(w.google.asked.map((url) => url.searchParams.get("scope"))).toEqual([CALENDAR, GMAIL]);
    expect(w.config["GOOGLE_EMAIL_REFRESH_TOKEN"]).not.toBe(w.config["GOOGLE_REFRESH_TOKEN"]);
    expect([state(w, "calendar"), state(w, "email")]).toEqual(["connected", "connected"]);
    // Both were on this run's menu: nothing to restart for.
    expect(w.signIn.view().restart).toBe(false);
    // Neither the state nor the PKCE secret is used twice.
    for (const key of ["state", "code_challenge"]) expect(new Set(w.google.asked.map((url) => url.searchParams.get(key))).size).toBe(2);
    // offline and consent: without them Google gives no refresh token the second time.
    for (const url of w.google.asked) expect([url.searchParams.get("access_type"), url.searchParams.get("prompt")]).toEqual(["offline", "consent"]);
  });

  it("is one at a time", async () => {
    const w = world();
    w.google.person = "close";
    w.signIn.start("calendar");
    expect(w.signIn.start("email").waiting).toBe("calendar");
    await w.waitFor(() => w.openedPages.length === 1);
    w.signIn.cancel();
    await w.settled();
    expect(w.openedPages).toHaveLength(1);
  });
});

describe("the address on this PC", () => {
  const waiting = async () => {
    const w = world();
    w.travel = false;
    const back = { url: "" };
    const consent = w.google.consent.bind(w.google);
    w.google.consent = (address) => (back.url = consent(address) ?? "");
    w.signIn.start("calendar");
    await w.waitFor(() => back.url !== "");
    return { w, back: new URL(back.url) };
  };

  it("takes nothing without this sign-in's state: not a code, and not a refusal, and it goes on waiting", async () => {
    const { w, back } = await waiting();
    for (const query of ["?code=4/stolen", "?code=4/stolen&state=guess", "?error=access_denied", "?error=access_denied&state=guess", ""]) {
      expect((await w.visit(`${back.origin}/${query}`)).status).toBe(404);
    }
    // The right state on another path, or with nothing in it, is not Google's either.
    expect((await w.visit(`${back.origin}/other${back.search}`)).status).toBe(404);
    expect((await w.visit(`${back.origin}/?state=${back.searchParams.get("state")}`)).status).toBe(404);
    expect((await fetch(back, { method: "POST" })).status).toBe(404);
    expect(w.google.requests).toEqual([]);
    expect(w.signIn.view().waiting).toBe("calendar");
    expect((await w.visit(back.href)).status).toBe(200);
    await w.settled();
    expect(state(w, "calendar")).toBe("connected");
  });

  it("answers once: the same address again gets nothing, and Google is asked once", async () => {
    const { w, back } = await waiting();
    w.google.wait = 30;
    const [first, second] = await Promise.all([w.visit(back.href), w.visit(back.href)]);
    expect([first.status, second.status].sort()).toEqual([200, 404]);
    await w.settled();
    expect(w.google.requests).toHaveLength(1);
  });

  it("listens on this PC only", async () => {
    const { w, back } = await waiting();
    expect(back.hostname).toBe("127.0.0.1");
    // Another address of this same PC: open there would be open to the network.
    await expect(fetch(back.href.replace("127.0.0.1", "127.0.0.2"))).rejects.toThrow();
    w.signIn.cancel();
    await w.settled();
    await expect(fetch(back)).rejects.toThrow();
  });
});

describe("when it doesn't happen", () => {
  it.each([
    ["she says no on Google's page", (w: ReturnType<typeof world>) => void (w.google.person = "deny"), REFUSED],
    ["she unticks the permission", (w: ReturnType<typeof world>) => void (w.google.person = "unticks"), /without the permission this needs/],
    ["the internet goes", (w: ReturnType<typeof world>) => void (w.google.offline = true), /Couldn't reach Google/],
    ["Google breaks", (w: ReturnType<typeof world>) => void (w.google.broken = { status: 503, body: "<html>SENTINEL</html>" }), "Google didn't finish the sign-in (HTTP 503). Try again."],
    ["Google leaves the token out", (w: ReturnType<typeof world>) => void (w.google.leaveOutRefreshToken = true), /left out part of its answer/],
    ["Windows can't keep it", (w: ReturnType<typeof world>) => void (w.keeps = false), SAVE_FAILED],
    ["the browser doesn't open", (w: ReturnType<typeof world>) => void (w.opens = false), NO_BROWSER],
  ])("%s: says so, keeps nothing, and offers nothing about the limit", async (_what, change, sentence) => {
    const w = world();
    change(w);
    w.signIn.start("calendar");
    await w.settled();
    const { last } = w.signIn.view();
    expect(last).toMatchObject({ ok: false, limit: false });
    expect(last!.sentence).toMatch(sentence instanceof RegExp ? sentence : new RegExp(`^${sentence.replace(/[.()?]/g, "\\$&")}$`));
    expect(w.config["GOOGLE_REFRESH_TOKEN"]).toBeUndefined();
    expect(state(w, "calendar")).toBe("none");
    expect(w.listening).toBe(0);
  });

  it("a wrong ID or secret is hers to check, or a version of the app that is too old", async () => {
    const mine = world({ client: { ...HERS, secret: "GOCSPX-wrong" } });
    mine.signIn.start("calendar");
    await mine.settled();
    expect(mine.signIn.view().last?.sentence).toBe("Google doesn't know that client ID and secret. Check both below.");
    const apps = world({ client: { ...APP, secret: "GOCSPX-old" } });
    apps.signIn.start("calendar");
    await apps.settled();
    expect(apps.signIn.view().last?.sentence).toMatch(/^Google no longer accepts this version of the app/);
  });

  it("with no Google setup at all, nothing opens", async () => {
    const w = world({ client: null });
    expect(w.signIn.view().setup).toBeNull();
    w.signIn.start("calendar");
    await w.settled();
    expect(w.signIn.view().last?.sentence).toBe(NO_SETUP);
    expect(w.openedPages).toEqual([]);
  });
});

describe("Google's limit of 100 people", () => {
  // Google shows it on its own page and sends the browser nowhere, so it ends as the five minutes do.
  it("the app's own setup: says what it may be, and offers to tell the developer", async () => {
    const w = world();
    w.google.person = "full";
    w.signIn.start("calendar");
    await w.waitFor(() => w.openedPages.length === 1);
    w.timers[0]!.run();
    await w.settled();
    expect(w.signIn.view().last).toEqual({ service: "calendar", ok: false, sentence: MAYBE_FULL, limit: true });
    expect(w.listening).toBe(0);
  });

  it("her own setup: it isn't the app's limit, so nothing is said of one", async () => {
    const w = world({ client: HERS });
    w.google.person = "close";
    w.signIn.start("calendar");
    await w.waitFor(() => w.openedPages.length === 1);
    w.signIn.cancel();
    await w.settled();
    expect(w.signIn.view().last).toEqual({ service: "calendar", ok: false, sentence: NOT_FINISHED, limit: false });
  });

  it("paused by the developer: nobody new, and Google is never opened", async () => {
    const w = world();
    w.paused = true;
    w.signIn.start("calendar");
    await w.settled();
    expect(w.signIn.view().last).toMatchObject({ ok: false, sentence: PAUSED });
    expect(w.openedPages).toEqual([]);
  });

  it("paused: someone already signed in goes on, and so does a person with their own setup", async () => {
    const w = world();
    w.signIn.start("calendar");
    await w.settled();
    w.paused = true;
    w.signIn.start("email");
    await w.settled();
    expect(state(w, "email")).toBe("connected");
    const hers = world({ client: HERS });
    hers.paused = true;
    hers.signIn.start("calendar");
    await hers.settled();
    expect(state(hers, "calendar")).toBe("connected");
    expect(hers.pausedAsked).toBe(0);
  });
});

describe("after a cancel, nothing is kept", () => {
  it("even when Google's answer was already on its way", async () => {
    const w = world();
    w.google.wait = 40;
    w.signIn.start("calendar");
    await w.waitFor(() => w.google.requests.length === 1);
    w.signIn.cancel();
    await w.settled();
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(w.config["GOOGLE_REFRESH_TOKEN"]).toBeUndefined();
    expect(w.signIn.view().last?.sentence).toBe(MAYBE_FULL);
  });

  it("and the next sign-in works", async () => {
    const w = world();
    w.google.person = "close";
    w.signIn.start("calendar");
    await w.waitFor(() => w.openedPages.length === 1);
    w.signIn.cancel();
    await w.settled();
    w.google.person = "allow";
    expect(w.signIn.start("calendar").last).toBeNull();
    await w.settled();
    expect(state(w, "calendar")).toBe("connected");
  });
});

describe("Disconnect", () => {
  const both = async () => {
    const w = world();
    for (const id of ["calendar", "email"] as const) {
      w.signIn.start(id);
      await w.settled();
    }
    return w;
  };

  it("with the other still signed in, Google isn't told: it would end that one too", async () => {
    const w = await both();
    const view = await w.signIn.disconnect("calendar");
    expect(view.last).toMatchObject({ ok: true, sentence: `${DISCONNECTED} Google still lists Voice Agent, because Email uses it.` });
    expect([state(w, "calendar"), state(w, "email")]).toEqual(["none", "connected"]);
    expect(w.signIn.credentials("calendar")).toBeNull();
    expect(w.google.live.has(w.config["GOOGLE_EMAIL_REFRESH_TOKEN"]!)).toBe(true);
    // The last one: now it is told, in the body and not in the address.
    expect((await w.signIn.disconnect("email")).last?.sentence).toBe(DISCONNECTED);
    expect(w.google.live.size).toBe(0);
    expect(w.google.requests.at(-1)!.url).toBe("https://oauth2.googleapis.com/revoke");
  });

  it("one Google has ended: signing in again is offered, and the other's Disconnect still tells Google", async () => {
    const w = await both();
    const old = w.config["GOOGLE_EMAIL_REFRESH_TOKEN"]!;
    // Told late, of one she has replaced: nothing changes.
    w.signIn.endedAtGoogle("email", "1//an-older-one");
    expect(state(w, "email")).toBe("connected");
    w.signIn.endedAtGoogle("email", old);
    expect([state(w, "calendar"), state(w, "email")]).toEqual(["connected", "again"]);
    expect(w.signIn.credentials("email")).toBeNull();
    w.signIn.start("email");
    await w.settled();
    expect(state(w, "email")).toBe("connected");
    w.signIn.endedAtGoogle("email", w.config["GOOGLE_EMAIL_REFRESH_TOKEN"]!);
    expect((await w.signIn.disconnect("calendar")).last?.sentence).toBe(DISCONNECTED);
    expect(w.google.live.size).toBe(0);
  });

  it("disconnected after Google ended it: a new sign-in starts clean", async () => {
    const w = await both();
    w.signIn.endedAtGoogle("email", w.config["GOOGLE_EMAIL_REFRESH_TOKEN"]!);
    await w.signIn.disconnect("email");
    expect(state(w, "email")).toBe("none");
    expect(w.store.get("google.email.ended")).toBe("");
  });

  it("Google can't be reached: gone here at once, and it says what is left to do", async () => {
    const w = world();
    w.signIn.start("calendar");
    await w.settled();
    w.google.offline = true;
    expect((await w.signIn.disconnect("calendar")).last?.sentence).toBe(GOOGLE_NOT_TOLD);
    expect(state(w, "calendar")).toBe("none");
  });

  it("already ended at Google is ended", async () => {
    const w = world();
    w.signIn.start("calendar");
    await w.settled();
    w.google.live.clear();
    expect((await w.signIn.disconnect("calendar")).last?.sentence).toBe(DISCONNECTED);
  });

  it("not cleared here: says so, and Google keeps it", async () => {
    const w = world();
    w.signIn.start("calendar");
    await w.settled();
    w.keeps = false;
    expect((await w.signIn.disconnect("calendar")).last?.ok).toBe(false);
    expect(state(w, "calendar")).toBe("connected");
    expect(w.google.live.size).toBe(1);
  });

  it("the other signed in with another setup: Google is told about this one", async () => {
    const w = world({ client: HERS });
    w.signIn.start("calendar");
    await w.settled();
    w.client = APP;
    w.signIn.start("email");
    await w.settled();
    expect(state(w, "calendar")).toBe("again");
    expect((await w.signIn.disconnect("calendar")).last?.sentence).toBe(DISCONNECTED);
    expect(w.google.live.size).toBe(1);
  });
});

describe("whose sign-in it is", () => {
  it("another Google setup means signing in again, and the old token is never used with it", async () => {
    const w = world();
    w.signIn.start("calendar");
    await w.settled();
    w.client = HERS;
    expect(state(w, "calendar")).toBe("again");
    expect(w.signIn.credentials("calendar")).toBeNull();
    expect(w.signIn.view().setup).toBe("own");
    w.client = null;
    expect(w.signIn.credentials("calendar")).toBeNull();
  });

  it("from .env: used as it is, and never started over or taken out here", async () => {
    const w = world({ client: HERS, config: { GOOGLE_REFRESH_TOKEN: "1//env" }, source: { GOOGLE_REFRESH_TOKEN: "env" } });
    expect(state(w, "calendar")).toBe("env");
    expect(w.signIn.credentials("calendar")?.refreshToken).toBe("1//env");
    expect(w.signIn.start("calendar").waiting).toBeNull();
    await w.signIn.disconnect("calendar");
    expect(w.config["GOOGLE_REFRESH_TOKEN"]).toBe("1//env");
    expect(w.google.requests).toEqual([]);
  });

  it("a token kept without a note of its setup asks for a new sign-in", () => {
    const w = world({ config: { GOOGLE_REFRESH_TOKEN: "1//old" } });
    expect(w.store.get(signedInWithKey("calendar"))).toBeNull();
    expect(state(w, "calendar")).toBe("again");
  });
});

describe("the log", () => {
  it("has what happened, and never a token, code, secret, address or a word Google wrote", async () => {
    const w = world();
    const all: string[] = [];
    for (const change of [
      () => (w.google.person = "deny"),
      () => (w.google.person = "unticks"),
      () => (w.google.broken = { status: 400, body: JSON.stringify({ error: "SENTINEL" }) }),
      () => ((w.google.broken = null), (w.google.person = "allow")),
    ]) {
      change();
      w.signIn.start("calendar");
      await w.settled();
      all.push(JSON.stringify(w.signIn.view()));
    }
    await w.signIn.disconnect("calendar");
    all.push(...w.lines, ...w.shown.map(({ text }) => text));
    expect(w.lines).toContain("[google] calendar: not signed in: refused (HTTP 400)");
    expect(w.lines).toContain("[google] calendar: signed in with the app's Google setup");
    for (const text of all) expect(text).not.toMatch(/SENTINEL|1\/\/|4\/0|ya29|GOCSPX|apps\.googleusercontent|127\.0\.0\.1/);
  });
});
