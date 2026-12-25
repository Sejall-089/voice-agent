import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SECRET_KEYS } from "../../src/core/config.ts";
import { GoogleAuth } from "../../src/core/google/GoogleAuth.ts";
import { GOOGLE_SERVICES, googleClient, type GoogleCredentials } from "../../src/core/google/google.ts";
import { redactSecrets } from "../../src/core/logRedact.ts";
import { appGoogle, signInsPaused } from "../../src/main/google/appGoogle.ts";

const BUILT_IN = { id: "app.apps.googleusercontent.com", secret: "GOCSPX-app" };

describe("which Google setup signs in", () => {
  it("hers when she has both halves, else the app's; half of one is none, never quietly the app's", () => {
    expect(googleClient({}, BUILT_IN)).toEqual({ ...BUILT_IN, own: false });
    expect(googleClient({ GOOGLE_CLIENT_ID: " a ", GOOGLE_CLIENT_SECRET: "b" }, BUILT_IN)).toEqual({ id: "a", secret: "b", own: true });
    expect(googleClient({ GOOGLE_CLIENT_ID: "a" }, BUILT_IN)).toBeNull();
    expect(googleClient({ GOOGLE_CLIENT_SECRET: "b", GOOGLE_CLIENT_ID: "  " }, BUILT_IN)).toBeNull();
    expect(googleClient({}, null)).toBeNull();
  });

  it("this repository has none of the app's: it is put in when GitHub builds the installer, for that step only", () => {
    expect(appGoogle()).toBeNull();
    const release = readFileSync(new URL("../../.github/workflows/release.yml", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    const steps = release.split(/\n {6}- /).filter((step) => step.includes("VOICE_AGENT_GOOGLE"));
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatch(/^run: npm run release\n/);
    expect(steps[0]).toContain("VOICE_AGENT_GOOGLE_CLIENT_ID: ${{ secrets.VOICE_AGENT_GOOGLE_CLIENT_ID }}");
    expect(steps[0]).toContain("VOICE_AGENT_GOOGLE_CLIENT_SECRET: ${{ secrets.VOICE_AGENT_GOOGLE_CLIENT_SECRET }}");
  });
});

describe("what is asked for and how it is kept", () => {
  it("events for the calendar, reading for email, and nothing wider", () => {
    expect(GOOGLE_SERVICES.calendar.scope).toBe("https://www.googleapis.com/auth/calendar.events");
    expect(GOOGLE_SERVICES.email.scope).toBe("https://www.googleapis.com/auth/gmail.readonly");
  });
  it("both tokens are kept as keys are, and both kinds of token are masked in the log", () => {
    for (const { tokenKey } of Object.values(GOOGLE_SERVICES)) expect(SECRET_KEYS).toContain(tokenKey);
    expect(redactSecrets("got ya29.a0AbCdEfGhIjKlMnOpQrStUvWxYz back")).not.toContain("AbCdEf");
  });
});

describe("the pause file", () => {
  const answering = (status: number, body: string) => (async () => new Response(body, { status })) as unknown as typeof fetch;
  it("only a plain off pauses", async () => {
    expect(await signInsPaused(answering(200, '{ "newSignIns": "off" }'))).toBe(true);
    for (const body of ['{ "newSignIns": "on" }', "{}", "null", "[]", '"off"', "off", '{ "newSignIns": false }']) {
      expect(await signInsPaused(answering(200, body)), body).toBe(false);
    }
  });
  it("a file that can't be read stops nobody", async () => {
    expect(await signInsPaused(answering(404, '{ "newSignIns": "off" }'))).toBe(false);
    expect(await signInsPaused((async () => Promise.reject(new TypeError("fetch failed"))) as unknown as typeof fetch)).toBe(false);
  });
  it("the one in the repository is on", async () => {
    const file = readFileSync(new URL("../../google-sign-in.json", import.meta.url), "utf8");
    expect(JSON.parse(file)).toEqual({ newSignIns: "on" });
  });
});

describe("signing out or in while the app runs", () => {
  const signedIn = (refreshToken: string): GoogleCredentials => ({ clientId: "c", clientSecret: "s", refreshToken });
  // Hands back an access token that names the refresh token it was made from, after a moment.
  const world = () => {
    const w = { now: signedIn("one") as GoogleCredentials | null, asked: [] as string[], release: [] as (() => void)[], hold: false };
    const auth = new GoogleAuth({
      credentials: () => w.now,
      fetchFn: async (_url, init) => {
        const token = new URLSearchParams(init.body).get("refresh_token")!;
        w.asked.push(token);
        await new Promise<void>((resolve) => (w.hold ? w.release.push(resolve) : setTimeout(resolve, 1)));
        return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: `from-${token}`, expires_in: 3600 }) };
      },
      now: () => 0,
    });
    return Object.assign(w, { auth });
  };

  it("signed out: the access token in hand is not used again", async () => {
    const w = world();
    expect(await w.auth.getAccessToken()).toBe("from-one");
    w.now = null;
    await expect(w.auth.getAccessToken()).rejects.toThrow(/not connected/);
    w.now = signedIn("one");
    expect(await w.auth.getAccessToken()).toBe("from-one");
    expect(w.asked).toEqual(["one", "one"]);
  });

  it("signed in as someone else: the first one's token is never handed out, even when it arrives late", async () => {
    const w = world();
    w.hold = true;
    const first = w.auth.getAccessToken();
    w.now = signedIn("two");
    const second = w.auth.getAccessToken();
    // The second's comes first, then the first's.
    w.release[1]!();
    expect(await second).toBe("from-two");
    w.release[0]!();
    await first;
    w.hold = false;
    expect(await w.auth.getAccessToken()).toBe("from-two");
    expect(w.asked).toEqual(["one", "two"]);
  });
});
