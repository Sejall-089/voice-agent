import { UserFixableError } from "../errors.ts";
import { asksInWords, NO_ROUTINES_HERE, settleDraft, type RoutineDraft } from "../routines/draft.ts";
import { NOT_HER_WORDS, whatToSave, whyNotARoutine } from "../routines/request.ts";
import { DAY_CODES, scheduleInWords } from "../routines/schedule.ts";
import type { Tool, ToolInput } from "../types.ts";

// "Every weekday at 9, tell me the top AI news" (M47d). What it saves runs by itself afterwards, so:
//
//   - ALONE IN ITS PLAN (`preflight`): no step can come before it, so nothing a page, an email or a search result said can
//     become a routine or part of one.
//   - HER WORDS ONLY, AND ALL OF THEM (`prepare`): what is saved is her sentence less the schedule (request.ts whatToSave).
//   - CHECKED NOW (`prepare`): the words are planned as a run would plan them, and nothing is run.
//   - `dangerous`: the window shows the schedule in fixed words and, under it, exactly the words that are saved. That yes
//     is to saving it. Each message it later wants to send asks again.

export const ONLY_A_ROUTINE = "Ask for a routine by itself, with nothing before or after it.";

// `prepare` puts the settled draft here; the model has no such argument, and one it made up is replaced.
const draftOf = (args: ToolInput): RoutineDraft => args["draft"] as RoutineDraft;

export const createRoutineTool: Tool = {
  name: "createRoutine",
  description:
    "Save something for the app to do by itself again and again, at a time of day: 'every weekday at 9, tell me the top AI " +
    "news', 'each Monday morning post the week's goals to #team'. Use it whenever the user asks for something to be done " +
    "repeatedly or later: also for 'every hour', 'on the 1st of the month' or 'tomorrow at 9', which it answers itself. " +
    "Do it INSTEAD of doing the thing now, and never as a step of a plan. NOT for a calendar event that repeats ('a " +
    "meeting every Monday at 9'), and not for a question about a day or a time ('what's on at 9?').",
  inputSchema: {
    type: "object",
    properties: {
      what: {
        type: "string",
        description:
          "What to do each time, in the user's OWN words, copied exactly with only the days and the time left out: 'tell me " +
          "the top AI news'. Keep their order, even if it reads oddly. Never reworded, reordered, corrected or added to.",
      },
      days: {
        type: "array",
        items: { type: "string", enum: DAY_CODES },
        description: "The days it runs. 'every day' is all seven; 'weekdays' is mon to fri.",
      },
      time: {
        type: "string",
        description: "One time of day, 24-hour, 'HH:MM'. With no time given: morning 09:00, afternoon 14:00, evening 18:00, otherwise 09:00.",
      },
    },
    required: ["what", "days", "time"],
    additionalProperties: false,
  },
  risk: "dangerous",
  background: "ok",
  planPhrase: "save a routine",
  // Her words are kept as she said them: "the team" is looked up at each run.
  resolvesReferences: false,
  confirmLabel: "Save routine",
  preflight: () => Promise.resolve(ONLY_A_ROUTINE),
  prepare: async (args, { chained, instruction, routines }): Promise<ToolInput> => {
    if (chained) throw new UserFixableError(ONLY_A_ROUTINE);
    if (routines === undefined) throw new UserFixableError(NO_ROUTINES_HERE);
    const why = whyNotARoutine(instruction);
    if (why !== null) throw new UserFixableError(why);
    const what = whatToSave(String(args["what"] ?? ""), instruction, String(args["time"] ?? ""));
    if (what === null) throw new UserFixableError(NOT_HER_WORDS);
    const draft = await settleDraft(routines, { what, days: args["days"], time: args["time"] }, true);
    return { ...args, what: draft.what, draft };
  },
  confirmSummary: (args) => {
    const { what, schedule, sends } = draftOf(args);
    const asks = asksInWords(sends);
    return `Save this routine?\n${scheduleInWords(schedule)}.${asks === null ? "" : ` ${asks}`}\n\n${what}`;
  },
  handler: (args, { routines }) => {
    if (routines === undefined) throw new UserFixableError(NO_ROUTINES_HERE);
    const draft = draftOf(args);
    const saved = routines.save(draft);
    if (!saved.ok) throw new UserFixableError(saved.sentence);
    return Promise.resolve(`Saved. ${scheduleInWords(draft.schedule)}.${saved.next === null ? "" : ` Next: ${saved.next}.`}`);
  },
};
