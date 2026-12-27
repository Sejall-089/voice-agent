import { normalizeReference } from "./memory/normalize.ts";
import { pastFillers } from "./pageRequest.ts";
import { wordsIn } from "./messageWords.ts";
import type { Memory, ToolInput } from "./types.ts";

// "Change my team channel to general" (the 50-task test, 2026-12-27): wrong 3 times in 3. Twice the model explained in words how it could be
// changed; once it planned a message to #general, with the copied text in it. `remember` is the only tool that does this, so code picks it
// (core/planner.ts, `pick`), without asking a model.
//
// THE RULE. The whole request is "change / set / switch / update MY X to Y", and memory already holds X. Then it can only be that fact she is
// changing. It is picked and no more: `remember` checks a channel against Slack and asks her before it replaces a value, as always.
//   - "team channel" and "team" are one name, since that is how she says it and "team" is how it is saved.
//   - "the X" only when X ends in "channel": "change the tone to formal" is about the text she copied.
//   - Nothing after Y, and Y is short. A word that starts something else ("and", "then", "at", "tomorrow", "every") leaves the whole request to
//     the model.
const CHANGES: ReadonlySet<string> = new Set(["change", "set", "switch", "update"]);
const ANOTHER_THING: ReadonlySet<string> = new Set([
  "and", "then", "at", "on", "in", "for", "from", "when", "if", "after", "before", "until", "every", "each", "today", "tonight", "tomorrow", "later",
  "but", "or", "so", "because",
]);
const MAX_VALUE_WORDS = 3;

const isChannelName = (word: string): boolean => /^[a-z0-9][a-z0-9_-]*$/.test(word);

export function factToChange(instruction: string, memory: Pick<Memory, "query">): ToolInput | null {
  // "on Slack" at the end names no other thing: that is where channels are.
  const words = wordsIn(instruction.replace(/[\s,]+please[\s.!]*$/i, "").replace(/\s+(?:on|in)\s+slack[\s.!]*$/i, ""));
  const texts = words.map((word) => word.text);
  let at = pastFillers(texts);
  if (!CHANGES.has(texts[at] ?? "")) return null;
  const whose = texts[at + 1];
  at += 2;
  const to = texts.indexOf("to", at);
  if (to <= at || (whose !== "my" && whose !== "our" && whose !== "the")) return null;

  const name = texts.slice(at, to);
  const isChannel = name.length > 1 && name.at(-1) === "channel";
  if (whose === "the" && !isChannel) return null;
  const said = normalizeReference(name.join(" "));
  const names = isChannel ? [said, said.replace(/\s+channel$/, "")] : [said, `${said} channel`];
  const fact = names.map((subject) => memory.query(subject).find((saved) => saved.subject === subject)).find((saved) => saved !== undefined);
  if (fact === undefined) return null;

  // Where it goes is a channel's name when what is saved is one: "the general channel" and "bug reports" are #general and #bug-reports.
  let value = texts.slice(to + 1);
  if (fact.value.startsWith("#")) {
    if (value[0] === "the") value = value.slice(1);
    if (value.length > 1 && value.at(-1) === "channel") value = value.slice(0, -1);
    const bare = value.map((word, index) => (index === 0 ? word.replace(/^#/, "") : word));
    if (bare.length === 0 || bare.length > MAX_VALUE_WORDS || !bare.every((word) => isChannelName(word) && !ANOTHER_THING.has(word))) return null;
    return { subject: fact.subject, value: `#${bare.join("-")}` };
  }
  if (value.length === 0 || value.length > MAX_VALUE_WORDS || value.some((word) => ANOTHER_THING.has(word))) return null;
  // As she wrote it, capitals and all ("Sam").
  const written = instruction.slice(words[to + 1]!.start, words.at(-1)!.end).replace(/[.!?,\s]+$/, "");
  return { subject: fact.subject, value: written };
}
