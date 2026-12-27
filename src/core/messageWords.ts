import { isKnownDestination, type ChannelKnowledge } from "./chain.ts";
import { pastFillers } from "./pageRequest.ts";

// The message she DICTATED, taken from her own words (the 50-task test, 2026-12-27).
//
// THE FAILURE. "Tell my team the build is fixed", 3 of 3: the Realtime planner sent the whole sentence as `notes`, exactly as the
// action log's rows 417 and 419 had it for "send these notes to the bugs channel". `sendMessage` rightly takes the instruction
// repeated as no message at all, and then took the clipboard, which had nothing to do with it: the dialog offered to send copied text
// to her team. The two sentences look alike to that check and are opposites. One points at what was copied; the other says it.
//
// THE RULE, over the instruction only, asked when the model gave no message of its own (nothing, the whole instruction, or the
// clipboard's text):
//   - "… saying X": X is the message, whatever the verb.
//   - "tell / inform / notify / message / ping WHO X", "let WHO know X": X is the message, past an optional "that". WHO is the
//     longest run of words that names the channel this call goes to: a #name, something memory knows, the channel's own name, or
//     "everyone". A WHO that can't be told is not guessed at.
//   - X that only points ("this", "these notes", "what I copied") is the clipboard, as before.
//   - X that isn't a message ("about the outage", "to join at 5", nothing at all), or a WHO that can't be told: UNCLEAR. The clipboard is
//     not used and nothing is sent, because she did say something and the app could not tell what.
//   - any other sentence ("send these notes to #bugs", "post to the team"): the clipboard, as before.
//
// The dialog still shows the channel and the whole message before anything goes.
export type Dictated = { kind: "said"; text: string } | { kind: "clipboard" } | { kind: "unclear" };

const TELLS: ReadonlySet<string> = new Set(["tell", "inform", "notify", "let"]);
// These also begin a request with no message in it ("message the team", with something copied), which stays the clipboard's.
const MAY_TELL: ReadonlySet<string> = new Set(["message", "ping"]);
const SENDS: ReadonlySet<string> = new Set([...TELLS, ...MAY_TELL, "send", "post", "share", "write", "drop", "put"]);
const EVERYONE: ReadonlySet<string> = new Set(["everyone", "everybody"]);
const MAX_WHO_WORDS = 5;

const ONLY_POINTS =
  /^(?:about\s+)?(?:this|these|those|that|it|them)(?:\s+(?:notes?|text|message|update|summary|email|list|file|page|link))?[\s.!?]*$/i;
export const SAYS_COPIED = /\b(?:copied|clipboard|selected|selection|highlighted)\b/i;
// A first word that makes the rest a subject, an order or a question, not a message.
const NOT_A_MESSAGE: ReadonlySet<string> = new Set([
  "about", "to", "of", "what", "how", "why", "who", "where", "when", "which", "whether", "if", "regarding",
]);

export interface Word {
  // Lower case, the punctuation around it gone. A leading "#" stays.
  text: string;
  start: number;
  end: number;
}

export function wordsIn(instruction: string): Word[] {
  return [...instruction.matchAll(/\S+/g)]
    .map((match) => ({
      // Any alphabet's letters: what she says to her team may be in Hindi, and a word dropped here is a message lost.
      text: match[0].toLowerCase().replace(/[‘’]/g, "'").replace(/^[^\p{L}\p{N}#']+|[^\p{L}\p{M}\p{N}']+$/gu, ""),
      start: match.index,
      end: match.index + match[0].length,
    }))
    .filter((word) => word.text.length > 0);
}

// "#design-team", "the design team", "design team channel" → "design-team".
function bareName(words: readonly string[]): string {
  return words
    .join(" ")
    .toLowerCase()
    .trim()
    .replace(/^(?:the|my|our)\s+/, "")
    .replace(/\s+channel$/, "")
    .replace(/^#/, "")
    .replace(/\s+/g, "-");
}

function whoLength(words: readonly Word[], from: number, channel: string, channels: ChannelKnowledge): number {
  const texts = words.map((word) => word.text);
  if (EVERYONE.has(texts[from] ?? "")) return 1;
  const wanted = bareName([channel]);
  for (let length = Math.min(MAX_WHO_WORDS, texts.length - from); length >= 1; length--) {
    const who = texts.slice(from, from + length);
    if (isKnownDestination(who, channels) || (wanted !== "" && bareName(who) === wanted)) return length;
  }
  return 0;
}

// Her words from `at` on, without the quotes around them. The first letter is made a capital: she said the sentence in the middle of
// another one. A word with a capital of its own ("iPhone") is left as it is.
function messageFrom(instruction: string, at: number): string {
  const text = instruction
    .slice(at)
    .trim()
    .replace(/^["“'‘]+|["”'’]+$/g, "")
    .trim();
  return /^[a-z]+(?![A-Za-z])/.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

const said = (text: string): Dictated => (/[\p{L}\p{N}]/u.test(text) ? { kind: "said", text } : { kind: "unclear" });

export function dictatedMessage(instruction: string, channel: string, channels: ChannelKnowledge): Dictated {
  const words = wordsIn(instruction);
  let at = pastFillers(words.map((word) => word.text));
  const verb = words[at]?.text ?? "";
  if (!SENDS.has(verb)) return { kind: "clipboard" };

  const saying = words.findIndex((word, index) => index > at && word.text === "saying");
  if (saying >= 0) return said(messageFrom(instruction, words[saying]!.end));
  if (!TELLS.has(verb) && !MAY_TELL.has(verb)) return { kind: "clipboard" };

  const pointed = (from: number): boolean => {
    const rest = instruction.slice(words[from]?.start ?? instruction.length);
    return ONLY_POINTS.test(rest) || SAYS_COPIED.test(rest);
  };

  at += 1;
  const length = whoLength(words, at, channel, channels);
  // Nobody could be told from the words. If they point at something copied, it is still the clipboard they mean.
  if (length === 0) return SAYS_COPIED.test(instruction) ? { kind: "clipboard" } : { kind: "unclear" };
  at += length;
  if ((words[at]?.text === "on" || words[at]?.text === "in") && words[at + 1]?.text === "slack") at += 2;
  if (verb === "let") {
    if (words[at]?.text !== "know") return { kind: "unclear" };
    at += 1;
  }
  if (at >= words.length) return MAY_TELL.has(verb) ? { kind: "clipboard" } : { kind: "unclear" };
  if (pointed(at)) return { kind: "clipboard" };
  if (words[at]!.text === "that") at += 1;
  if (at >= words.length || NOT_A_MESSAGE.has(words[at]!.text)) return { kind: "unclear" };
  return said(messageFrom(instruction, words[at]!.start));
}

// Said when she dictated something and the app could not tell what. A statement, not a question: nothing is waiting for an answer
// (CLAUDE.md, M21).
export const MESSAGE_UNCLEAR =
  "I didn't send anything: I couldn't tell what the message should say. Say it like this: tell my team saying the build is fixed. " +
  "Or copy the text first, and say: send this to my team.";

// "Send the reply", and nothing else (E2 of the same test). Planned once as draftReply and then sendReply, which wrote over the reply she
// had ready before asking to send it. Whole sentences from a closed list; any word more and the model's plan stands.
const ONLY_SENDS_IT =
  /^(?:send|send off)\s+(?:it|(?:the|that|this|my)\s+(?:reply|draft|response|email))(?:\s+(?:now|please|off))*$/;

export function onlySendsTheReply(instruction: string): boolean {
  const words = wordsIn(instruction).map((word) => word.text);
  return ONLY_SENDS_IT.test(words.slice(pastFillers(words)).join(" "));
}
