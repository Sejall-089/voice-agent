// M47 part 2 RECON: DOES THE REAL GMAIL BEHAVE AS THE TESTS' STAND-IN DOES (tests/google/fakeGmail.ts)?
//
//   npx vite-node scripts/gmail-recon.ts
//
// SEJAL RUNS THIS ONE, ON HER OWN ACCOUNT. It opens Google's page in her browser, once, with the Google setup in .env
// (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET), and asks to read email and nothing else. It only reads: every request is a GET.
//
// IT PRINTS COUNTS AND YES OR NO, and nothing of any email: no sender, subject, word, date or address. Nothing is saved. The
// sign-in is kept in memory and is gone when the script ends. (Google is not told to end it: that would end the app's own sign-ins
// to the same Google project. It is listed at myaccount.google.com/permissions with the app's.)
//
// What it settles, which Google's pages don't say:
//   1. whether the newest come first when only 20 are asked for;
//   2. whether a list with nothing in it has no `messages` at all;
//   3. whether from:"name" finds a person by the name shown, and by the address;
//   4. whether "after" in seconds holds to the second;
//   5. what a wrong id and a wrong token are answered with;
//   6. whether real emails come out of the mapping with words in them.
import "dotenv/config";
import { spawn } from "node:child_process";
import { GmailInbox } from "../src/core/gmail/GmailInbox.ts";
import { senderWords } from "../src/core/gmail/inboxMap.ts";
import { GoogleAuth } from "../src/core/google/GoogleAuth.ts";
import { GOOGLE_SERVICES } from "../src/core/google/google.ts";
import { consentUrl, exchangeCode, readRedirect } from "../src/core/google/oauth.ts";
import { listenOnThisPc, randomToken, sha256Url } from "../src/main/google/loopback.ts";

const id = process.env["GOOGLE_CLIENT_ID"]?.trim() ?? "";
const secret = process.env["GOOGLE_CLIENT_SECRET"]?.trim() ?? "";
if (id === "" || secret === "") {
  console.log("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not in .env, so there is nothing to sign in with.");
  process.exit(1);
}
const client = { id, secret, own: true };
const { scope } = GOOGLE_SERVICES.email;
const say = (what: string, answer: string | number | boolean): void => console.log(`${what}: ${typeof answer === "boolean" ? (answer ? "yes" : "NO") : answer}`);

async function signIn(): Promise<string> {
  const state = randomToken();
  const verifier = randomToken();
  let got = (_code: string): void => undefined;
  let refused = (_error: Error): void => undefined;
  const code = new Promise<string>((resolve, reject) => ((got = resolve), (refused = reject)));
  const listener = await listenOnThisPc(async (url) => {
    const back = readRedirect(url, state);
    if (back.kind === "not-ours") return null;
    if (back.kind === "refused") refused(new Error("refused on Google's page"));
    else got(back.code);
    return "Done. Go back to the terminal.";
  });
  const page = consentUrl({ client, scope, redirectUri: listener.address }, { state, challenge: sha256Url(verifier) });
  spawn("rundll32", ["url.dll,FileProtocolHandler", page], { stdio: "ignore", detached: true }).unref();
  console.log("Sign in on the page that just opened in your browser. Waiting, five minutes at most.\n");
  const timer = setTimeout(() => refused(new Error("not finished in five minutes")), 5 * 60_000);
  try {
    const answer = await exchangeCode(fetch, { client, scope, redirectUri: listener.address }, { code: await code, verifier });
    if (!answer.ok) throw new Error(`Google did not finish it: ${answer.why}, HTTP ${answer.status}`);
    return answer.refreshToken;
  } finally {
    clearTimeout(timer);
    listener.close();
  }
}

const refreshToken = await signIn();
const auth = new GoogleAuth({ service: "email", credentials: () => ({ clientId: id, clientSecret: secret, refreshToken }) });

// What each list and email looked like, by shape alone.
interface Seen {
  labelIds?: string[];
  internalDate?: string;
  messages?: { id: string }[];
}
let lists: Seen[] = [];
const byId = new Map<string, Seen>();
const watched = (async (url: string, init?: RequestInit) => {
  const response = await fetch(url, init);
  if (response.ok) {
    const body = (await response.clone().json()) as Seen & { id?: string };
    if (body.id === undefined) lists.push(body);
    else byId.set(body.id, body);
  }
  return response;
}) as typeof globalThis.fetch;
const inbox = new GmailInbox({ auth, fetchFn: watched });
const ALL = { unread: false, since: null, from: null };
async function look(query: Parameters<GmailInbox["read"]>[0]) {
  lists = [];
  const read = await inbox.read(query);
  const listed = (lists[0]?.messages ?? []).map(({ id: each }) => byId.get(each)!);
  return { ...read, listed, list: lists[0]! };
}
const dates = (seen: Seen[]): number[] => seen.map(({ internalDate }) => Number(internalDate));
const falling = (all: number[]): boolean => all.every((at, i) => i === 0 || at <= all[i - 1]!);

const all = await look(ALL);
say("1. emails read", all.emails.length);
say("   more than were read", all.more);
say("   listed newest first by Google itself", falling(dates(all.listed)));
say("   every one is in the inbox", all.listed.every(({ labelIds }) => labelIds?.includes("INBOX") === true));
say("6. with words in them", all.emails.filter(({ body }) => body.length > 0).length);
say("   cut at 2,000 characters", all.emails.filter(({ cut }) => cut).length);
say("   with a sender", all.emails.filter(({ from }) => from !== "").length);
say("   with a time", all.emails.filter(({ received }) => received !== null).length);
say("   with a tag left in the words", all.emails.filter(({ body }) => /<\/?(?:div|span|td|table|style|script)\b/i.test(body)).length);
say("   with an address left in the words", all.emails.filter(({ body }) => /https?:\/\//i.test(body)).length);

const unread = await look({ ...ALL, unread: true });
say("   unread read", unread.emails.length);
say("   every one is unread", unread.listed.every(({ labelIds }) => labelIds?.includes("UNREAD") === true));

const middle = dates(all.listed)[Math.floor(all.listed.length / 2)];
if (middle !== undefined) {
  const since = await look({ ...ALL, since: middle - 1_000 });
  say("4. nothing older than the moment asked for", dates(since.listed).every((at) => at >= middle - 1_000));
  say("   and the one at that moment is there", dates(since.listed).includes(middle));
}

// The first sender with a name of two words or more beside the address.
const named = all.emails.map(({ from }) => /^"?([^"<]+?)"?\s*<([^>]+)>$/.exec(from)).find((found) => found !== null && /\s/.test(found[1]!));
if (named) {
  const [, name, address] = named;
  for (const [what, from] of [["the whole name", name!], ["the first word of the name", name!.split(/\s+/)[0]!], ["the address", address!]] as const) {
    const found = await look({ ...ALL, from: senderWords(from) });
    say(`3. from, by ${what}: found any`, found.emails.length > 0);
  }
}
const nobody = await look({ ...ALL, from: "zzqx nobody by this name" });
say("2. nothing found: emails", nobody.emails.length);
say("   and the answer has no `messages` at all", !("messages" in nobody.list));

const refusal = async (path: string, token: string): Promise<string> => {
  const response = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me${path}`, { headers: { authorization: `Bearer ${token}` } });
  const body = (await response.json().catch(() => ({}))) as { error?: { errors?: { reason?: string }[]; status?: string } };
  return `HTTP ${response.status}, ${body.error?.errors?.[0]?.reason ?? "no reason"}, ${body.error?.status ?? "no status"}`;
};
const token = await auth.getAccessToken();
say("5. an id that was never there", await refusal("/messages/1111111111111111?format=full", token));
say("   an id that is not one", await refusal("/messages/not-an-id?format=full", token));
say("   a wrong token", await refusal("/messages?maxResults=1", "ya29.wrong"));
console.log("\nDone. Nothing was saved, and nothing in your inbox was changed.");
process.exit(0);
