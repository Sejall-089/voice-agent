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
// What it settles, which Google's pages don't say: the order of a list and how far out it is, what "after" goes by, whether a sender
// is found by name and by address, what an empty list looks like, and what a refusal is.
//
// The first run (2026-12-27) read 20 whole emails six times over and met Google's limit: 6,000 units a person a minute, and a whole email
// is 60. It found the list not in order of `internalDate`, and "after" letting older ones through. This one asks only for times (20
// units each, about 3,500 in all).
import "dotenv/config";
import { spawn } from "node:child_process";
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

const BASE = "https://gmail.googleapis.com/gmail/v1/users/me";
const rest = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// One GET. At Google's limit it waits a minute, once, and says so.
async function get<T>(path: string, again = false): Promise<T> {
  const response = await fetch(`${BASE}${path}`, { headers: { authorization: `Bearer ${await auth.getAccessToken()}` } });
  if (response.ok) return (await response.json()) as T;
  const body = (await response.json().catch(() => ({}))) as { error?: { errors?: { reason?: string }[] } };
  const why = `HTTP ${response.status}, ${body.error?.errors?.[0]?.reason ?? "no reason"}`;
  if (again || (response.status !== 429 && response.status !== 403)) throw new Error(why);
  console.log(`   (Google's limit: ${why}. Waiting a minute.)`);
  await rest(61_000);
  return get<T>(path, true);
}

// The times an email carries, and its place in Gmail's own numbering. Nothing else of it is kept, but the first few senders, to
// search for one.
interface Times {
  internal: number;
  // When Google's own server took it in: the first Received line.
  received: number;
  // What the sender wrote as its date.
  written: number;
  id: bigint;
}
const known = new Map<string, Times>();
const senders: string[] = [];
async function learn(ids: string[]): Promise<void> {
  const unknown = ids.filter((each) => !known.has(each));
  for (let at = 0; at < unknown.length; at += 5) {
    await Promise.all(
      unknown.slice(at, at + 5).map(async (each) => {
        const mail = await get<{ internalDate: string; payload?: { headers?: { name: string; value: string }[] } }>(
          `/messages/${each}?format=metadata&metadataHeaders=Received&metadataHeaders=Date&metadataHeaders=From`,
        );
        const header = (name: string) => mail.payload?.headers?.find((one) => one.name.toLowerCase() === name)?.value ?? "";
        known.set(each, {
          internal: Number(mail.internalDate),
          received: Date.parse(header("received").split(";").at(-1)?.trim() ?? ""),
          written: Date.parse(header("date")),
          id: BigInt(`0x${each}`),
        });
        if (senders.length < 40) senders.push(header("from"));
      }),
    );
  }
}
async function list(search: string | null, most = 100, unread = false): Promise<{ ids: string[]; raw: object }> {
  const params = new URLSearchParams({ maxResults: String(most) });
  params.append("labelIds", "INBOX");
  if (unread) params.append("labelIds", "UNREAD");
  if (search !== null) params.set("q", search);
  const raw = await get<{ messages?: { id: string }[] }>(`/messages?${params.toString()}`);
  return { ids: (raw.messages ?? []).map(({ id: each }) => each), raw };
}

const long = (ms: number): string =>
  !Number.isFinite(ms) ? "unknown" : ms < 1_000 ? "under a second" : ms < 120_000 ? `${Math.round(ms / 1_000)} seconds` : ms < 7_200_000 ? `${Math.round(ms / 60_000)} minutes` : ms < 172_800_000 ? `${Math.round(ms / 3_600_000)} hours` : `${Math.round(ms / 86_400_000)} days`;
const backwards = (all: number[]): number[] => all.slice(1).map((at, i) => at - all[i]!).filter((step) => step > 0);
const largest = (all: number[]): number => all.reduce((a, b) => Math.max(a, b), 0);

// A part that fails doesn't stop the rest.
async function part(name: string, work: () => Promise<void>): Promise<void> {
  console.log(`\n${name}`);
  await work().catch((error: unknown) => console.log(`   this part stopped: ${error instanceof Error ? error.message : "unknown"}`));
}

function order(ids: string[]): void {
  const times = ids.map((each) => known.get(each)!);
  for (const [what, of] of [["the time the app goes by", (one: Times) => one.internal], ["when Google took it in", (one: Times) => one.received], ["the date its sender wrote", (one: Times) => one.written]] as const) {
    const steps = backwards(times.map(of));
    say(`   out of order by ${what}`, `${steps.length} of ${Math.max(0, ids.length - 1)}${steps.length === 0 ? "" : `, the largest ${long(largest(steps))}`}`);
  }
  say("   out of order by Gmail's own numbering", times.slice(1).filter((one, i) => one.id > times[i]!.id).length);
  const newest = new Set([...ids].sort((a, b) => known.get(b)!.internal - known.get(a)!.internal).slice(0, 20));
  say("   of the 20 newest, in the first 20 listed", `${ids.slice(0, 20).filter((each) => newest.has(each)).length} of ${newest.size}`);
}

let inbox: string[] = [];
await part("1. The order Google lists the inbox in", async () => {
  inbox = (await list(null)).ids;
  await learn(inbox);
  say("   emails listed", inbox.length);
  order(inbox);
});

await part("2. Unread", async () => {
  const { ids } = await list(null, 50, true);
  await learn(ids);
  say("   emails listed", ids.length);
  order(ids);
});

await part("3. Since a moment", async () => {
  const sorted = [...inbox].sort((a, b) => known.get(b)!.internal - known.get(a)!.internal);
  for (const place of [10, 40]) {
    const at = known.get(sorted[place] ?? "")?.internal;
    if (at === undefined) return;
    const moment = Math.floor(at / 1_000) - 1;
    const { ids } = await list(`after:${moment}`);
    const strangers = ids.filter((each) => !known.has(each)).length;
    await learn(ids.slice(0, 40));
    const read = ids.filter((each) => known.has(each)).map((each) => known.get(each)!);
    const older = read.filter(({ internal }) => internal < moment * 1_000);
    const should = sorted.filter((each) => known.get(each)!.internal >= moment * 1_000);
    say(`   the ${place + 1}th newest: listed`, `${ids.length}, ${strangers} of them not in the list above`);
    say("      older than asked for", `${older.length}${older.length === 0 ? "" : `, at most by ${long(largest(older.map(({ internal }) => moment * 1_000 - internal)))}`}`);
    say("      of those, newer by when Google took it in", older.filter(({ received }) => received >= moment * 1_000).length);
    say("      of those, newer by the date its sender wrote", older.filter(({ written }) => written >= moment * 1_000).length);
    say("      new enough and not listed", should.filter((each) => !ids.includes(each)).length);
  }
});

await part("4. From somebody", async () => {
  const named = senders.map((from) => /^"?([^"<]+?)"?\s*<([^>]+)>$/.exec(from)).find((found) => found !== null && /\s/.test(found[1]!));
  if (!named) return console.log("   nobody with a name of two words");
  for (const [what, from] of [["the whole name", named[1]!], ["the first word of the name", named[1]!.split(/\s+/)[0]!], ["the address", named[2]!]] as const) {
    say(`   by ${what}: found any`, (await list(`from:"${senderWords(from) ?? ""}"`)).ids.length > 0);
  }
  const nobody = await list('from:"zzqx nobody by this name"');
  say("   nobody by that name: emails", nobody.ids.length);
  say("   and the answer has no `messages` at all", !("messages" in nobody.raw));
});

await part("5. Refusals", async () => {
  const refusal = async (path: string, token: string): Promise<string> => {
    const response = await fetch(`${BASE}${path}`, { headers: { authorization: `Bearer ${token}` } });
    const body = (await response.json().catch(() => ({}))) as { error?: { errors?: { reason?: string }[]; status?: string } };
    return `HTTP ${response.status}, ${body.error?.errors?.[0]?.reason ?? "no reason"}, ${body.error?.status ?? "no status"}`;
  };
  const token = await auth.getAccessToken();
  say("   an id that was never there", await refusal("/messages/1111111111111111?format=full", token));
  say("   an id that is not one", await refusal("/messages/not-an-id?format=full", token));
  say("   a wrong token", await refusal("/messages?maxResults=1", "ya29.wrong"));
});
console.log("\nDone. Nothing was saved, and nothing in your inbox was changed.");
process.exit(0);
