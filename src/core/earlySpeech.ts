import { MAX_SPOKEN_CHARS, MIN_SPOKEN_PIECE, toSpokenLine, type SpokenText } from "./speech.ts";

// An answer that starts being spoken while it is still being written (the 50-task test's fixes, part D, 2026-12-27).
//
// WHY. For a page, a file, copied text and her email, writing the answer takes 1 to 15 s, and the app said nothing until the last word was
// there. The first sentence is ready long before. So the model's text arrives in pieces (`LLMClient.complete`, `onText`), and each sentence of it
// is said as soon as it is whole. The notch and the log still get the finished answer, at the end.
//
// THE RULE: WHAT IS SAID EARLY IS THE START OF WHAT WOULD HAVE BEEN SAID. `toSpokenResult` (core/speech.ts) decides what is spoken, from the whole
// answer: the first paragraph, cut to MAX_SPOKEN_CHARS, with "want me to read the rest?" after it. Only its beginning can be known sooner:
//   - the FIRST LINE and nothing after it, since a second line may turn the paragraph into a list;
//   - whole sentences, each with white space after it, within the length the cut leaves alone;
//   - no sentence inside a bracket still open, and none whose spoken form changes with what follows (an address swallows its full stop).
// When the answer is done, only the part not yet said is said. If the two ever disagree, the whole answer is said, as before.
//
// AT MOST MAX_EARLY pieces, so that they, a line said before them and the rest after them all fit in the voice's queue (SpeechSession, 8), which
// drops the oldest when it is full.
export const MAX_EARLY = 4;

// After a full stop, a question or exclamation mark, and the marks the cleaner takes away.
const SENTENCE_END = /[.!?]["”*_`)]*(?=\s|$)/g;

const closed = (text: string, open: string, close: string): boolean => text.split(open).length === text.split(close).length;

// The spoken form of the sentences that are certain in the text so far, or "".
export function readyToSay(soFar: string): string {
  const text = soFar.trimStart();
  const newline = text.search(/\r?\n/);
  const line = newline < 0 ? text : text.slice(0, newline);
  let ready = "";
  for (const match of line.matchAll(SENTENCE_END)) {
    const end = match.index + match[0].length;
    // The end of what has arrived is not yet the end of a sentence: "3." may be going on as "3.5".
    if (end === line.length && newline < 0) break;
    const raw = line.slice(0, end);
    if (!closed(raw, "(", ")") || !closed(raw, "[", "]")) continue;
    const spoken = toSpokenLine(raw);
    if (spoken.length >= MAX_SPOKEN_CHARS) break;
    if (toSpokenLine(`${raw} x`) === `${spoken} x.`) ready = spoken;
  }
  return ready;
}

export class EarlySpeech {
  private said = "";
  private pieces = 0;
  private speaking: Promise<unknown> = Promise.resolve();

  // `speak` puts one piece in the voice's queue. `written` is the text it came from, for the caption.
  constructor(private readonly speak: (text: string, written: string) => Promise<unknown>) {}

  // The answer as far as it has been written, from its beginning each time.
  hear(soFar: string): void {
    if (this.pieces >= MAX_EARLY) return;
    const ready = readyToSay(soFar);
    if (!ready.startsWith(this.said)) return;
    const next = ready.slice(this.said.length).trim();
    if (next.length < MIN_SPOKEN_PIECE) return;
    this.said = ready;
    this.pieces += 1;
    this.speaking = this.speaking.then(() => this.speak(next, soFar)).catch(() => undefined);
  }

  get started(): boolean {
    return this.pieces > 0;
  }

  // What is left to say of the finished answer. Waits for the pieces to be in the queue, so that nothing overtakes them.
  async rest(spoken: SpokenText): Promise<SpokenText> {
    await this.speaking;
    if (!this.started || !spoken.text.startsWith(this.said)) return spoken;
    return { ...spoken, text: spoken.text.slice(this.said.length).replace(/^[\s,;:]+/, "") };
  }
}
