// M41e. YOUR WORDS: a short list of names the transcription is told it may hear, so "post it in
// #social" or "ask Priya" comes back spelled the way you spell them.
//
// Built in code, at each press, from four sources and nothing else:
//   - Slack channel names the app already has cached (never a fetch made for this);
//   - things you asked it to remember: each fact's subject and value, when three words or fewer;
//   - the apps it can open (`BUILT_IN_APPS`);
//   - the services it connects to.
// NEVER from the clipboard, the screen, the history or anything a model wrote: those can be long,
// private, and someone else's words. The function takes only these four lists, so it cannot see
// anything else (a test pins its inputs and what comes out).
//
// It goes to OpenAI with the recording as the transcription's `prompt`, only to the models that
// take one (`TRANSCRIBE_MODELS[...].takesPrompt`, from M41b's probe), and only with "Help it hear my
// names" on (off by default until her voice test shows it helps). The log gets the count, never
// the words.
//
// Pure: no store, no network, no electron.

export const VOCABULARY_MAX_TERMS = 60;
export const VOCABULARY_MAX_CHARS = 600;
// A term longer than this is a sentence someone stored, not a name.
export const VOCABULARY_MAX_TERM_CHARS = 40;
export const VOCABULARY_MAX_TERM_WORDS = 3;

// The services the app talks to, by the names people say.
export const CONNECTOR_NAMES: readonly string[] = ["Slack", "Linear", "GitHub", "Notion", "Gmail", "Google Calendar", "Spotify"];

export interface VocabularySources {
  channels: readonly string[];
  facts: readonly { subject: string; value: string }[];
  apps: readonly string[];
  connectors: readonly string[];
}

export interface Vocabulary {
  prompt: string;
  terms: number;
}

// The words and the few marks a name may carry: "lo-fi", "#social", "O'Brien", "R&D", "v2.1".
const ALLOWED = /^#?[\p{L}\p{N}][\p{L}\p{N} '’&._-]*$/u;

// A term as it may be sent, or null: trimmed, one line, short, a few words, a letter in it, and
// only the characters a name carries.
export function vocabularyTerm(raw: string): string | null {
  const term = raw.normalize("NFKC").replace(/\s+/gu, " ").trim();
  if (term.length === 0 || term.length > VOCABULARY_MAX_TERM_CHARS) return null;
  if (term.split(" ").length > VOCABULARY_MAX_TERM_WORDS) return null;
  if (!/\p{L}/u.test(term)) return null;
  if (!ALLOWED.test(term)) return null;
  return term;
}

const channelTerm = (name: string): string | null => {
  const bare = name.trim().replace(/^#/u, "");
  return bare.length === 0 ? null : vocabularyTerm(`#${bare}`);
};

// The prompt's wording, shared with scripts/transcribe-language-recon.ts so the voice test sends
// what the app sends.
export function vocabularyPrompt(terms: readonly string[]): string {
  return `Names and words that may come up: ${terms.join(", ")}.`;
}

// The press's prompt: null with the switch off (and then nothing is read); otherwise the
// vocabulary, with one log line giving its size, never its words. A source that fails to read
// (memory's database, say) leaves the press without a vocabulary rather than without a voice.
export function pressVocabulary(on: boolean, read: () => VocabularySources, log: (line: string) => void): string | null {
  if (!on) return null;
  let vocabulary: Vocabulary | null;
  try {
    vocabulary = buildVocabulary(read());
  } catch {
    log("[realtime] your words could not be read: none sent");
    return null;
  }
  log(`[realtime] hearing with ${vocabulary?.terms ?? 0} of your words`);
  return vocabulary?.prompt ?? null;
}

// F3 (M41 live pass). What the OFFLINE voice is told it may hear: the apps it can open, and nothing
// else. whisper heard "open Notepad" as "open note bag" three times in three; with the names it got
// about half as many app commands wrong (scripts/whisper-hint-recon.ts: 34 of 108 down to 16).
//
// IT MUST STAY A LIST OF NAMES, NEVER A COMMAND. Worded "Open Notepad, open Spotify." it scored
// better still (6 of 108) and then heard "Open the door." in 8 seconds of hiss with nobody speaking.
//
// It stays on this computer, so the "Help it hear my names" switch, which is about what goes to
// OpenAI, does not govern it.
export function offlineHint(apps: readonly string[]): string | undefined {
  return buildVocabulary({ channels: [], facts: [], apps, connectors: [] })?.prompt;
}

// In order of what is most worth hearing right: your channels and your remembered names first,
// then apps, then services. Duplicates (ignoring case) keep their first place. Stops at the caps.
export function buildVocabulary(sources: VocabularySources): Vocabulary | null {
  const candidates: (string | null)[] = [
    ...sources.channels.map(channelTerm),
    ...sources.facts.flatMap((fact) => [vocabularyTerm(fact.value), vocabularyTerm(fact.subject)]),
    ...sources.apps.map(vocabularyTerm),
    ...sources.connectors.map(vocabularyTerm),
  ];
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const term of candidates) {
    if (term === null) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    if (terms.length >= VOCABULARY_MAX_TERMS) break;
    if (vocabularyPrompt([...terms, term]).length > VOCABULARY_MAX_CHARS) break;
    seen.add(key);
    terms.push(term);
  }
  return terms.length === 0 ? null : { prompt: vocabularyPrompt(terms), terms: terms.length };
}
