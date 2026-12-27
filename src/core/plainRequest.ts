import { FILE_READER, PAGE_READER, pastFillers, wordsOf } from "./pageRequest.ts";
import type { FrontKind, Tool, ToolInput } from "./types.ts";

// A request that can only mean one thing needs no model to pick its tool (the 50-task test's fixes, part E, 2026-12-27). About 1 in 7 of her
// requests is one of these, and the planning call was about 1.4 s of each.
//
// A CLOSED LIST, AND THE WHOLE SENTENCE. Past the fillers ("please", "can you"), every word has to be in the pattern: "what time is it" is here
// and "what time is it in London" is not. Anything else, a word in another alphabet included, goes to the model as before, so a sentence this
// list lacks costs what it always did.
//
// NOTHING HERE SENDS OR CHANGES ANYTHING OF HERS. Four tools, by name: the clock, the volume and media keys, and the two readers. Which one is
// all that is decided here: the call then goes the way of a call the model chose, with every check (core/planner.ts, `pick`).
//   - A page or a file is read only when the window in front is the kind that holds one, and its own word is used: "this page" with a browser in
//     front, "this file" with File Explorer or the desktop.
//   - "Pause", "play" and "next" alone are left to the model: they may be about a slide or a video in front of her.
const MEDIA = "(?:music|song|track|video|podcast)";
const PAGE = "(?:page|web ?page|article|site|website|post|blog)";
const FILE = "(?:file|document|doc|pdf|text file)";
const THIS = "(?:this|the current)";

const ACTS: readonly (readonly [string, string, ToolInput])[] = [
  ["what time is it(?: right now| now)?|what is the time(?: right now| now)?|(?:tell me |give me )?the time", "tellTime", { what: "time" }],
  ["what is (?:the|today's) date(?: today)?|what date is it(?: today)?|what day is (?:it|today|it today)|(?:tell me |give me )?(?:the|today's) date", "tellTime", { what: "date" }],
  ["what is the (?:date and time|time and date)", "tellTime", { what: "both" }],
  ["turn the volume up|turn up the volume|volume up|(?:increase|raise) the volume", "systemVolume", { direction: "up" }],
  ["turn the volume down|turn down the volume|volume down|(?:decrease|reduce|lower) the volume", "systemVolume", { direction: "down" }],
  ["mute(?: the (?:volume|sound|computer)| my computer)?", "systemVolume", { direction: "mute" }],
  [`(?:play|pause|resume) (?:the|this) ${MEDIA}`, "mediaControl", { action: "playPause" }],
  [`next (?:song|track)|(?:play |go to |skip to )the next (?:song|track)|skip (?:this|the) (?:song|track)`, "mediaControl", { action: "next" }],
  [`previous (?:song|track)|(?:play |go to |go back to )the previous (?:song|track)`, "mediaControl", { action: "previous" }],
];
const reads = (what: string): RegExp =>
  new RegExp(`^(?:(?:summarize|summarise|read|explain) ${THIS} ${what}(?: (?:for|to) me)?|what does ${THIS} ${what} say|what is ${THIS} ${what} about)$`);
const READS_PAGE = reads(PAGE);
const READS_FILE = reads(FILE);

// Her sentence as the patterns have it, or null when some of it is in no pattern's alphabet.
function plainWords(instruction: string): string | null {
  if (/[^\x20-\x7E‘’“”…]/.test(instruction.trim())) return null;
  const words = wordsOf(instruction);
  return words
    .slice(pastFillers(words))
    .join(" ")
    .replace(/\bwhat's\b|\bwhats\b/g, "what is")
    .replace(/\btodays\b/g, "today's")
    .replace(/(?: (?:please|thanks|thank you))+$/, "");
}

export interface PlainRequest {
  tool: string;
  input: ToolInput;
}

// The call this request can only mean, or null. `front` is asked only for a page or a file, and says which kind of window she was in.
export async function plainRequest(instruction: string, menu: readonly Pick<Tool, "name" | "notSetUp">[], front: () => Promise<FrontKind>): Promise<PlainRequest | null> {
  const said = plainWords(instruction);
  if (said === null) return null;
  const offered = (tool: string): boolean => menu.some((one) => one.name === tool && one.notSetUp === undefined);
  for (const [pattern, tool, input] of ACTS) {
    if (new RegExp(`^(?:${pattern})$`).test(said)) return offered(tool) ? { tool, input } : null;
  }
  const page = READS_PAGE.test(said) && offered(PAGE_READER);
  const file = READS_FILE.test(said) && offered(FILE_READER);
  if (!page && !file) return null;
  const kind = await front();
  if (page && kind === "browser") return { tool: PAGE_READER, input: { ask: instruction } };
  if (file && (kind === "explorer" || kind === "desktop")) return { tool: FILE_READER, input: { ask: instruction } };
  return null;
}
