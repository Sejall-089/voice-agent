// Turning what the SCREEN shows into what the app SAYS (M14).
//
// The milestone's load-bearing decision lives here: the app keeps two representations of every
// narration, result, and confirm — the existing on-screen text, unchanged, and a spoken one
// DERIVED from it by the pure functions below. Nobody authors the same message twice, so the
// two cannot drift apart when a tool's output changes; the spoken version can only be wrong,
// and wrong is testable.
//
// Why not one unified string for both: the confirm dialog settles it. sendReply's summary is
// deliberately the WHOLE draft ("never a preview: this is the last moment anyone can stop it")
// and createEvent names EVERY attendee, never "and 2 others". Rewriting everything to be terse
// enough to speak would force brevity onto the one text this project deliberately made
// exhaustive — a safety regression in the worst possible place. So the screen stays exhaustive
// and speech gets its own, shorter derivation.
//
// Everything here is pure — no synthesizer, no shell, no electron. Per M13's lesson, this is
// the half of TTS that is ordinary logic and therefore gets tested from day one; only the
// actual audio synthesis is live-only.

// One utterance, plus whatever was held back for an "and the rest?" follow-up.
export interface SpokenText {
  // Safe to hand to a SpeechSynthesizer. "" means SAY NOTHING — callers must not speak it
  // (an empty utterance produces no audio, and playback that never ends would wedge the queue).
  text: string;
  // Already speakable, held for the `elaborate` tool. null when nothing was withheld.
  remainder: string | null;
}

// Roughly two or three spoken sentences — Clicky's own "one or two sentences unless asked to
// elaborate" shape, in characters because that is what we can actually measure here.
export const MAX_SPOKEN_CHARS = 240;

// And a separate ceiling on how many list items get read out, because the character cap alone
// is the wrong measure for a list: five schedule lines fit inside 240 characters and are still
// four more than anyone wants read at them. "Brief unless asked" is a count, not a length.
export const MAX_SPOKEN_ITEMS = 3;

// What a truncated utterance offers. Deliberately plain words: no ellipsis and no dash, because
// how a phonemizer voices punctuation is exactly the kind of thing we have not verified yet
// (see scripts/tts-recon.mjs). Letters, digits, and `. , ? '` only.
const MORE_ITEMS = (n: number): string =>
  `Plus ${n} more. Want me to read them?`;
const MORE_PROSE = "There's more. Want me to read the rest?";
const SEE_DIALOG = "Check the dialog.";

// --- The three call points (one per thing the planner shows) ---

// A tool's result. The richest case, because a result can be a headline plus a body, a list, or
// one plain sentence, and each wants different speech.
//
// The paragraph rule comes first and does most of the work: this codebase already uses a blank
// line to mean "headline, then the bulk" — `Sent via your Slack webhook.\n\n<the whole message>`,
// `Sent.\n\n<the whole reply>`. Speaking a message back at the person who just sent it is noise,
// so only the headline is spoken and the body becomes the remainder.
export function toSpokenResult(text: string, max: number = MAX_SPOKEN_CHARS): SpokenText {
  const [head, ...rest] = paragraphs(text);
  if (head === undefined) return { text: "", remainder: null };

  const tail = rest.length > 0 ? flatten(rest.join("\n")) : "";
  const spoken = speakParagraph(head, max);

  const held = [spoken.remainder, tail].filter(isPresent).join(" ");
  if (held.length === 0) return spoken;

  // The head fitted but there are further paragraphs: the offer has to be added here, since
  // speakParagraph could not see them.
  const offered =
    spoken.remainder === null ? join(spoken.text, MORE_PROSE) : spoken.text;
  return { text: offered, remainder: held };
}

// A fixed lead in front of text someone else wrote (M32: "Nothing ran. The model said: ").
// The text is spoken under a cap SHORTENED BY THE LEAD, so the lead and the first cut of the text
// together stay within MAX_SPOKEN_CHARS — and the lead is never what the cut lands on. Spoken
// through toSpokenResult's own rules otherwise; the lead must already be plain ASCII.
export function toSpokenWithLead(lead: string, text: string): SpokenText {
  const spoken = toSpokenResult(text, MAX_SPOKEN_CHARS - lead.length);
  return { text: `${lead}${spoken.text}`, remainder: spoken.remainder };
}

// What a `caution` tool says BEFORE it acts. Capped but never offered — "I'm about to add
// Design review to your calendar" is not something anyone wants to hear more of, and by the
// time they could ask, the action has already happened. Narration is authored as one short
// sentence by design (see each tool's `narrate`); the cap here is defensive, not expected.
export function toSpokenNarration(text: string): SpokenText {
  const line = flatten(text);
  if (line.length === 0) return { text: "", remainder: null };
  const [head] = cut(line, MAX_SPOKEN_CHARS);
  return { text: sentence(head), remainder: null };
}

// The `dangerous` gate. Speaks the FIRST PARAGRAPH ONLY, and never offers to read the rest.
//
// Both existing summaries lead with the decisive fact and put the bulk after a blank line —
// sendReply's `Send this reply to alex@example.com?\n\n<the draft>`, sendMessage's
// `Send via your Slack webhook?\n(You asked for #design-team. …)\n\n<the message>` — so the
// first paragraph is reliably the question itself, with its one-line note about where a
// webhook really posts. The draft body is never spoken, and there is deliberately no remainder: the dialog
// on screen IS the full text, so "want me to read the rest?" would be offering to duplicate
// the thing the user is already looking at, out loud, at the one moment they should be reading.
export function toSpokenConfirm(summary: string): SpokenText {
  const [head, ...rest] = paragraphs(summary);
  if (head === undefined) return { text: "", remainder: null };

  const line = flatten(head);
  const [spoken, held] = cut(line, MAX_SPOKEN_CHARS);
  const truncated = held.length > 0 || rest.length > 0;

  return {
    text: truncated ? join(sentence(spoken), SEE_DIALOG) : sentence(spoken),
    remainder: null,
  };
}

// One line of text, cleaned and given a terminal stop — the building block a tool reaches for
// when it writes its OWN spoken form (`Tool.speakResult`) instead of taking the derivation
// above. Exported so the stripping rules live in exactly ONE place: a fake synthesizer that
// rejects a stray bullet has to be able to assume every producer went through the same cleaner,
// or the rule catches honest tools instead of bugs.
export function toSpokenLine(text: string): string {
  return sentence(speakable(text));
}

// --- Internals ---

// One paragraph of a result, which may be a list or prose.
function speakParagraph(paragraph: string, max: number = MAX_SPOKEN_CHARS): SpokenText {
  const list = lines(paragraph);
  if (list.length === 0) return { text: "", remainder: null };
  if (list.length === 1) return speakProse(list[0] ?? "", max);

  // A list — formatSchedule's ten events are the case this exists for. Speak WHOLE items, never
  // a half-read event ("you have a meeting with" is worse than a count), stopping at whichever
  // ceiling comes first.
  const spoken: string[] = [];
  let used = 0;
  for (const item of list) {
    if (spoken.length >= MAX_SPOKEN_ITEMS) break;
    const next = sentence(item);
    if (spoken.length > 0 && used + next.length + 1 > max) break;
    spoken.push(next);
    used += next.length + 1;
  }

  // The first item is taken unconditionally above, so one enormous item (a schedule line with a
  // dozen guests on it) can still overflow. Cutting it is the lesser evil: the remainder carries
  // every word either way, and this is the only path that ever splits an item.
  const [head, overflow] = cut(spoken.join(" "), max);
  const left = list.slice(spoken.length);
  const held = [overflow, left.map(sentence).join(" ")]
    .filter((part) => part.length > 0)
    .join(" ");

  if (held.length === 0) return { text: head, remainder: null };
  return {
    text: join(head, left.length > 0 ? MORE_ITEMS(left.length) : MORE_PROSE),
    remainder: held,
  };
}

function speakProse(line: string, max: number = MAX_SPOKEN_CHARS): SpokenText {
  const [head, tail] = cut(line, max);
  if (tail.length === 0) return { text: sentence(head), remainder: null };
  return {
    text: join(sentence(head), MORE_PROSE),
    remainder: sentence(tail),
  };
}

// Split on blank lines, keeping each paragraph's own internal newlines (a list is one
// paragraph of several lines).
function paragraphs(text: string): string[] {
  return text
    .split(/\r?\n[ \t]*\r?\n/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

// The speakable lines of one paragraph, in order, each already cleaned.
function lines(paragraph: string): string[] {
  return paragraph
    .split(/\r?\n/)
    .map(speakable)
    .filter((line) => line.length > 0);
}

// A whole block as ONE speakable line.
function flatten(text: string): string {
  return lines(text).map(sentence).join(" ").trim();
}

// The actual cleaning, and the reason a strict fake can catch a bug here: everything removed
// or rewritten below is something a phonemizer either voices as a word ("asterisk", "hash"),
// silently drops, or — the dashes and curly quotes — GARBLES, because the bytes are being
// mis-decoded somewhere in the engine's stdin path (see the dash rule).
//
// Dates and times are rewritten here rather than by the tool that produced them. That was the
// other way round for one commit: `calendar/format.ts` had its own `speakableWhen`, and
// `readSchedule` had to split its formatted line apart to apply it. Recon killed that design by
// showing the problem was not calendar-shaped at all — `createEvent`'s narration and its confirm
// dialog run the same `formatWhen` output through the same engine, and would have been garbled
// in exactly the same way while only the schedule listing was fixed. One cleaner, every path.
function speakable(line: string): string {
  return (
    line
      // A leading list marker of any of the shapes this codebase actually emits.
      .replace(/^\s*[•*+\-–—]\s+/, "")
      // A markdown heading marker.
      .replace(/^\s*#{1,6}\s+/, "")
      // A URL read character by character is unbearable ("Opened https colon slash slash
      // github dot com slash dashboard"). The host is the part a person would say out loud.
      .replace(/\bhttps?:\/\/([^\s/]+)(\/\S*)?/gi, (_all, host: string) =>
        String(host).replace(/^www\./i, ""),
      )
      // "Wed 26 Aug" is read as "wed twenty six aug" — two of those are ordinary English words
      // and neither is the one meant.
      //
      // TWO rules, not one match of the whole date, and that is the fix for a live bug rather
      // than a stylistic choice. The original required the whole weekday-day-month shape with
      // single spaces, and it silently stopped matching in the real app because ELECTRON'S ICU
      // formats this date differently from NODE'S: "Wed, 26 Aug" against "Wed 26 Aug". The
      // tests ran under node and passed while the app said "wed" and "aug" out loud. Anchoring
      // each half separately means a change to the separator can no longer take the whole rule
      // down with it.
      //
      // Each half is still anchored to a NUMBER, which is what keeps this safe on arbitrary
      // text: a weekday only expands when a day-of-month follows it, and a month only when one
      // precedes it, so "the Sun is out" and "Mar is here" are left exactly alone.
      .replace(
        /\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun),?\s+(?=\d{1,2}\b)/g,
        (all, day: string) => {
          const weekday = WEEKDAYS[day];
          return weekday === undefined ? all : `${weekday} `;
        },
      )
      .replace(
        /\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\b/g,
        (all, date: string, month: string) => {
          const name = MONTHS[month];
          return name === undefined ? all : `${date} ${name}`;
        },
      )
      // A RANGE is said "to" — the one context where a dash's meaning is unambiguous, and so
      // the only one that gets a word rather than a comma.
      //
      // All three rules below match the EN dash (–) and deliberately not the em dash (—),
      // because calendar/format.ts uses the two for different jobs and the distinction turns
      // out to be load-bearing: `formatWhen` joins the ends of a range with an en dash, while
      // `formatSchedule` separates a time from its title, and a title from its guests, with an
      // em dash. Matching both turned "3 to 4 PM — Design review" into "3 to 4 PM to Design
      // review". An em dash is a field separator here, so it falls through to the comma rule.
      .replace(
        /(\d{1,2}(?::\d{2})?(?:\s*[AP]M)?)\s*–\s*(\d{1,2}(?::\d{2})?\s*[AP]M)/g,
        "$1 to $2",
      )
      // A COLON IS READ DIGIT BY DIGIT. Confirmed by ear: "3:00" came back as "three zero
      // zero", which also settles that the engine applies no time normalisation of its own —
      // if it did, that would have been "three" or "three o'clock". So the colon has to go.
      //
      // On the hour it disappears entirely ("3:00 PM" → "3 PM"). Otherwise the minutes stay as
      // a separate number, which is how the time is actually said: "3 30" reads as "three
      // thirty", and a leading zero becomes the "oh" an English speaker says out loud rather
      // than the "zero" the digits would give.
      //
      // NOT yet confirmed by ear, unlike the rule above it: recon's Q8 probes these exact
      // renderings. The current behaviour is known wrong (a colon reaches the engine); this is
      // believed right and marked as such rather than asserted.
      .replace(/\b(\d{1,2}):00\b/g, "$1")
      .replace(/\b(\d{1,2}):0(\d)\b/g, "$1 oh $2")
      .replace(/\b(\d{1,2}):(\d{2})\b/g, "$1 $2")
      // The other two range shapes `formatWhen` produces: a dash straight after a meridiem
      // (a meeting crossing midnight) or after a day and month (a multi-day all-day event).
      .replace(/\b([AP]M)\s*–\s*/g, "$1 to ")
      .replace(
        /(\d{1,2} (?:January|February|March|April|May|June|July|August|September|October|November|December))\s*–\s*/g,
        "$1 to ",
      )
      // Temperatures (M43 live pass, 2026-12-16): Piper said "21°C" as "21 degree C". Said in full,
      // and 1 degree is singular.
      .replace(/(\d+(?:\.\d+)?)\s*°\s*([CF])\b/g, (_all, n: string, unit: string) =>
        `${n} ${n === "1" || n === "-1" ? "degree" : "degrees"} ${unit === "C" ? "Celsius" : "Fahrenheit"}`)
      .replace(/(\d+(?:\.\d+)?)\s*°/g, (_all, n: string) => `${n} ${n === "1" || n === "-1" ? "degree" : "degrees"}`)
      // Parentheses are not voiced; a comma is how the aside is actually said.
      .replace(/\s*\(([^)]*)\)/g, ", $1")
      // A SPACED dash is a written pause; a comma is how it is said.
      .replace(/\s+[–—-]\s+/g, ", ")
      // And every REMAINING en or em dash, which the rules above leave behind. This was
      // originally the opposite rule — unspaced dashes were KEPT, on the theory that
      // "3:00–4:00 PM" would be voiced as "3 to 4". Recon proved that false in a way worth
      // recording: Piper does not mispronounce the character, it receives it as MOJIBAKE and
      // says the pieces. U+2013 is the bytes E2 80 93, and read as Windows-1252 that is
      // "â" + "€" + a quote — which is exactly the "a circumflex, euros" heard on the probe.
      // The encoding is the synthesizer's own bug to fix (spawn with PYTHONUTF8=1 and prove
      // it); this line is the belt to those braces, because a producer that forgets is
      // otherwise one character away from garbling a whole utterance.
      .replace(/[–—]/g, ", ")
      // An arrow is a word out loud. `remember` returns `Updated "team": #design → #design-team
      // (v2).` — a real result string with a real U+2192 in it, which would have been garbled
      // exactly like the en dash. Found by the FakeSynthesizer cross-check rather than by
      // reading the code, which is the entire argument for writing that fake's rules
      // independently of this cleaner.
      .replace(/\s*[→⇒]\s*/g, " to ")
      .replace(/\s*[←⇐]\s*/g, " from ")
      .replace(/\s*[↔⇔]\s*/g, " and ")
      // The rest of the typographic punctuation this codebase and the model can emit, mapped to
      // ASCII for the same reason. NOT letters: mangling a name like "José" is worse than
      // risking its pronunciation, and the encoding fix is what actually solves that.
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, "")
      .replace(/ /g, " ")
      // The ellipsis every `narrate` string ends with ("Adding ... to your calendar…").
      .replace(/…/g, ".")
      // Emphasis, code ticks, and stray hashes (including "#design-team", which reads better
      // as "design team" than as "hash design team").
      .replace(/[*_`#]/g, "")
      // Emoji and pictographs: voiced inconsistently at best, and never part of the message.
      .replace(/\p{Extended_Pictographic}/gu, " ")
      // Straight quotes around a title add nothing spoken and can be voiced as "quote".
      .replace(/["]/g, "")
      .replace(/\s+/g, " ")
      .replace(/\s+([,.?!])/g, "$1")
      .replace(/(,\s*){2,}/g, ", ")
      .replace(/^[,\s]+/, "")
      .trim()
  );
}

const WEEKDAYS: Record<string, string> = {
  Mon: "Monday",
  Tue: "Tuesday",
  Wed: "Wednesday",
  Thu: "Thursday",
  Fri: "Friday",
  Sat: "Saturday",
  Sun: "Sunday",
};

// "Sep" and "Sept" are both real Intl en-GB output depending on the ICU version in the runtime,
// so both are listed rather than assuming this machine's.
const MONTHS: Record<string, string> = {
  Jan: "January",
  Feb: "February",
  Mar: "March",
  Apr: "April",
  May: "May",
  Jun: "June",
  Jul: "July",
  Aug: "August",
  Sep: "September",
  Sept: "September",
  Oct: "October",
  Nov: "November",
  Dec: "December",
};

// Give a fragment a terminal stop, so joined items are spoken as separate sentences instead of
// running together into one breathless line.
function sentence(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length === 0) return "";
  return /[.?!,:;]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function join(...parts: string[]): string {
  return parts.filter((part) => part.length > 0).join(" ");
}

// Split at the last sentence end that fits, else the last word break, else hard. Returns
// [head, tail]; tail is "" when the whole thing fitted.
function cut(text: string, max: number): [string, string] {
  if (text.length <= max) return [text, ""];

  const window = text.slice(0, max);
  const sentenceEnd = Math.max(
    window.lastIndexOf(". "),
    window.lastIndexOf("? "),
    window.lastIndexOf("! "),
  );
  if (sentenceEnd > 0) {
    return [text.slice(0, sentenceEnd + 1).trim(), text.slice(sentenceEnd + 1).trim()];
  }

  const wordEnd = window.lastIndexOf(" ");
  if (wordEnd > 0) {
    return [text.slice(0, wordEnd).trim(), text.slice(wordEnd).trim()];
  }
  return [window.trim(), text.slice(max).trim()];
}

// M37b. What the speech queue says as one clip each: the sentences of an already-cleaned line,
// so the first sentence can play while the next is still being synthesized, and the bar can
// caption the one being heard.
//
// A split falls after `.`, `?` or `!` followed by whitespace, and at a line break. A piece shorter
// than MIN_SPOKEN_PIECE is joined to the one after it (to the one before, at the end): "Mr." or
// "e.g." is not a sentence, and a clip that short is all start-up and no speech. A piece with no
// letter or digit is dropped, because the engine cannot say it (Piper exits 1 on "...").
export const MIN_SPOKEN_PIECE = 12;

export function splitForSpeech(text: string): string[] {
  const raw = text
    .split(/\r?\n|(?<=[.!?])\s+/)
    .map((piece) => piece.replace(/\s+/g, " ").trim())
    .filter((piece) => /[\p{L}\p{N}]/u.test(piece));

  const pieces: string[] = [];
  let carry = "";
  for (const piece of raw) {
    const joined = carry.length > 0 ? `${carry} ${piece}` : piece;
    if (joined.length < MIN_SPOKEN_PIECE) {
      carry = joined;
      continue;
    }
    pieces.push(joined);
    carry = "";
  }
  if (carry.length > 0) {
    if (pieces.length > 0) pieces[pieces.length - 1] = `${pieces[pieces.length - 1]} ${carry}`;
    else pieces.push(carry);
  }
  return pieces;
}

// M37 finding 3: what the bar CAPTIONS while a sentence plays. The spoken sentences come from text
// already rewritten for the voice, so captioning them showed the rewrite: "Simple math check:,
// 15/100 × 240 = 36." for the written "Simple math check: (15/100) × 240 = 36.", "3 30 PM" for
// "3:30 PM", "design-team" for "#design-team". The caption should be the words as written.
//
// For each spoken sentence, the written sentence(s) it came from, found by running the written
// text through the SAME cleaner a sentence at a time and pairing runs that come out equal. An
// EXACT match or nothing: a spoken sentence with no written run that cleans to it (the app's own
// "There's more. Want me to read the rest?", a sentence cut in the middle, a tool's own spoken
// form) is captioned as spoken, which is how every caption looked before. So a caption can only
// ever be the written words of the sentence being said, or that sentence itself.
//
// `shown` is the written text the spoken one was derived from (SpokenText.shown); undefined means
// there is none, and every caption is the spoken sentence.
export function captionsFor(parts: readonly string[], shown: string | undefined): string[] {
  if (shown === undefined) return [...parts];
  const written = writtenSentences(shown);
  const keys = written.map((piece) => sentence(speakable(piece)));
  let from = 0;
  return parts.map((part) => {
    const target = comparable(part);
    for (let start = from; start < written.length; start += 1) {
      let joined = "";
      for (let end = start; end < written.length; end += 1) {
        const key = keys[end]!;
        if (key.length === 0) continue;
        joined = joined.length > 0 ? `${joined} ${key}` : key;
        const candidate = comparable(joined);
        if (candidate === target) {
          from = end + 1;
          return written.slice(start, end + 1).map(forCaption).filter((s) => s.length > 0).join(" ");
        }
        if (candidate.length >= target.length) break;
      }
    }
    return part;
  });
}

// The written text cut where splitForSpeech cuts the spoken one (line breaks, and after `.`, `?`
// or `!` before whitespace), without its joining of short pieces: captionsFor joins runs itself.
function writtenSentences(text: string): string[] {
  return text
    .split(/\r?\n|(?<=[.!?])\s+/)
    .map((piece) => piece.trim())
    .filter((piece) => piece.length > 0);
}

// Two cleaned sentences are the same sentence if they differ only in spacing and the stop at
// the end ("Event A" and "Event A." both come out of a list line).
function comparable(text: string): string {
  return text.replace(/\s+/g, " ").trim().replace(/[.,:;!?]+$/, "");
}

// A written sentence as the caption draws it: plain text, so the markers the result view turns
// into a list or bold (core/resultFormat.ts) are left out rather than shown as characters.
function forCaption(text: string): string {
  return text
    .replace(/^\s*[•*+\-–—]\s+/, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function isPresent(value: string | null): value is string {
  return value !== null && value.length > 0;
}
