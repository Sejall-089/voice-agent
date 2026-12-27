import { asksFor, losesWhatWasRead, sendsItOn, type ChannelKnowledge } from "./chain.ts";
import { SAYS_COPIED, wordsIn } from "./messageWords.ts";
import { pastFillers } from "./pageRequest.ts";
import { CREATE_ROUTINE } from "./tools/createRoutine.ts";
import { translatesInto } from "./translateRequest.ts";
import type { PlannedStep, Tool, ToolChoice } from "./types.ts";

// When an answer is worth asking for once more (the 50-task test, 2026-12-27).
//
// The planner already asks twice in two cases: several calls at once (core/llm/toolChoice.ts) and a request for later planned for now
// (tools/createRoutine.ts, FOR_LATER). This is the third: the answer plainly isn't what she asked for, by a rule in code, and the model
// gets it right most of the time. One fixed sentence is added after her own words, naming what was missing.
//
//   - She asked for a SEND and got words. Live and in the test, the Realtime planner said "I can't send a message to Slack from here,
//     there's no Slack connection available" with `sendMessage` on its menu (3 of 15 Slack tries).
//   - She asked to TRANSLATE what she copied and got words, or nothing at all.
//   - The plan reads something, and its message leaves that out (core/chain.ts, `losesWhatWasRead`).
//   - She asked for something to be made AND posted, and the answer has no sending in it ("summarize what I copied and post it to the social
//     channel": `summarize` alone, 2 of 3 in the second paid run, 2026-12-27). A routine is left alone: its own words hold the sending.
//
// ONE EXTRA ASK PER REQUEST, whichever of these applies: the planner never asks a third time. Whatever comes back the second time goes
// down the ordinary path, with every check and gate. So this can only cost a second, and can never let anything through.
export type AskAgain = { why: "a send, answered in words" | "a send, left out" | "a translation, answered in words" | "not what was read"; sentence: string };

export const SEND_TOOL = "sendMessage";
export const TRANSLATE_TOOL = "rewrite";

export const CALL_SEND = `(There is a tool for this: call ${SEND_TOOL}, which posts to a Slack channel. Don't answer in words.)`;
export const CALL_TRANSLATE = `(There is a tool for this: call ${TRANSLATE_TOOL}, with the language as its \`tone\`. Don't answer in words.)`;
export const ADD_THE_SEND = `(You left out the last part: it has to be posted too. Answer with a plan whose last step is ${SEND_TOOL}, with {step1} in its \`notes\`.)`;
export const SEND_WHAT_WAS_READ =
  "(The message must hold what the earlier step reads. Put {step1} in `notes`, or the number of the step that reads it; don't describe it in your own words.)";

const SEND_LEADS: ReadonlySet<string> = new Set(["send", "post", "share", "tell", "let", "message", "ping", "notify", "inform"]);
const TO_HER: ReadonlySet<string> = new Set(["me", "us"]);

// Whether she asked for a message to be sent on Slack: the request begins with a word of sending, not to herself ("tell me…"), and names
// Slack, a channel, or somewhere memory knows. "How do I send a message on Slack?" begins with a question, and words are its answer.
export function asksForASend(instruction: string, channels: ChannelKnowledge): boolean {
  const words = wordsIn(instruction).map((word) => word.text);
  const at = pastFillers(words);
  if (!SEND_LEADS.has(words[at] ?? "") || TO_HER.has(words[at + 1] ?? "")) return false;
  return namesAChannel(words, instruction, channels);
}

function namesAChannel(words: readonly string[], instruction: string, channels: ChannelKnowledge): boolean {
  if (words.some((word) => word === "slack" || word === "channel" || /^#[a-z0-9]/.test(word))) return true;
  return asksFor(instruction, ["send", "post", "share", "tell", "let ... know", "message", "ping", "notify", "inform"], channels);
}

export function askAgain(
  instruction: string,
  choice: ToolChoice,
  tools: readonly Pick<Tool, "name" | "risk" | "askedWithCreateBy">[],
  canonical: (name: string) => string,
  channels: () => ChannelKnowledge,
): AskAgain | null {
  const offered = (name: string): boolean => tools.some((tool) => tool.name === name);
  if (choice.kind === "plan" || choice.kind === "tool") {
    const steps: PlannedStep[] = (choice.kind === "plan" ? choice.steps : [{ tool: choice.name, arguments: choice.input, describe: "" }]).map((step) => ({
      ...step,
      tool: canonical(step.tool),
    }));
    if (losesWhatWasRead(instruction, steps, tools)) return { why: "not what was read", sentence: SEND_WHAT_WAS_READ };
    const leftOut = offered(SEND_TOOL) && sendsItOn(instruction) && !steps.some((step) => step.tool === SEND_TOOL || step.tool === CREATE_ROUTINE);
    if (!leftOut || !namesAChannel(wordsIn(instruction).map((word) => word.text), instruction, channels())) return null;
    return { why: "a send, left out", sentence: ADD_THE_SEND };
  }
  if (choice.kind !== "none") return null;
  if (offered(SEND_TOOL) && asksForASend(instruction, channels())) return { why: "a send, answered in words", sentence: CALL_SEND };
  // "Translate 'good morning' into French" is answered in words, and rightly. So only what she copied, or an answer with nothing in it.
  const empty = (choice.text?.trim() ?? "") === "";
  if (offered(TRANSLATE_TOOL) && translatesInto(instruction) !== null && (empty || SAYS_COPIED.test(instruction))) {
    return { why: "a translation, answered in words", sentence: CALL_TRANSLATE };
  }
  return null;
}
