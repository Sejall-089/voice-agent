import { UserFixableError } from "../errors.ts";
import { asksInWords, NO_ROUTINES_HERE, settleDraft, settleSchedule, type RoutineDraft } from "../routines/draft.ts";
import { agrees, dateSaid, NOT_HER_WORDS, saysEveryDay, whatSheAsked, whatToSave, WHEN_UNCLEAR, type Asked } from "../routines/request.ts";
import { DAY_CODES, howManyInWords, readTimes, scheduleInWords, type LocalNow } from "../routines/schedule.ts";
import type { Tool, ToolInput } from "../types.ts";

// "Every weekday at 9, tell me the top AI news" (M47d). What it saves runs by itself afterwards, so:
//
//   - ALONE IN ITS PLAN (the planner, and `preflight`): no step can come before it, so nothing a page, an email or a search result said can
//     become a routine or part of one.
//   - HER WORDS ONLY, AND ALL OF THEM (`prepare`): what is saved is her sentence less the schedule (request.ts whatToSave).
//   - CHECKED NOW (`prepare`): the words are planned as a run would plan them, and nothing is run.
//   - `dangerous`: the window shows the schedule in fixed words and, under it, exactly the words that are saved. That yes
//     is to saving it. Each message it later wants to send asks again.

export const CREATE_ROUTINE = "createRoutine";
export const ONLY_A_ROUTINE = "Ask for one routine at a time, with nothing before or after it.";
// Set by the planner when it took this call out of a plan of several steps (`runChain`).
export const ALONE = "takenFromAPlan";
// Something for later that the model would have done now (request.ts `isForLater`): asked once more with this after her words, and then not done.
export const FOR_LATER = "(The user said when: a time still to come, so this must not be done now. Save it with createRoutine, or make a calendar event if that is what it is.)";
export const NOT_NOW = "You asked for that at a later time, so I didn't do it now, but I couldn't save it either. Say it again, like: tomorrow at 9, tell me the top AI news.";
// The tools that are about a later time themselves.
export const FOR_LATER_TOOLS: readonly string[] = [CREATE_ROUTINE, "createEvent", "moveEvent"];
export const NOTHING_ELSE = "I only saved the routine. I did nothing else now.";

// `prepare` puts the settled draft here; the model has no such argument, and one it made up is replaced.
const draftOf = (args: ToolInput): RoutineDraft => args["draft"] as RoutineDraft;

// The voice model at times leaves the days out, writes "every day" where their list goes, or says "daily", which it isn't offered.
// Days it did list are kept: the window shows them. By the month or once is not what she said, and `agrees` refuses it.
function everyDay(args: ToolInput): ToolInput {
  if (args["repeat"] === "monthly" || args["repeat"] === "once") return args;
  const listed = Array.isArray(args["days"]) && args["days"].length > 0;
  return { ...args, repeat: "weekly", days: listed ? args["days"] : DAY_CODES };
}

// The voice model gets the date of a once-only one wrong in its own ways (the second part 2 eval): none at all, a date with the time after it,
// every day of the week for "at 5 PM, tell me…", the day she asks ABOUT, or tomorrow's date for "today". Where her words settle it, the date is
// code's, whatever the model gave, and the window shows it.
function withDate(args: ToolInput, asked: Asked, instruction: string, now: LocalNow): ToolInput {
  const times = readTimes(args["times"]);
  if (times === null) return args;
  const date = dateSaid(asked, instruction, times, now);
  if (date === null || (asked.todo === undefined && args["repeat"] !== "once")) return args;
  return { ...args, repeat: "once", date };
}

export const createRoutineTool: Tool = {
  name: CREATE_ROUTINE,
  description:
    "Save something for the app to do by itself later, once or again and again: 'every weekday at 9, tell me the top AI " +
    "news', 'each Monday morning post the week's goals to #team', 'every hour from 9 to 5', 'on the 1st of every month', " +
    "'tomorrow at 9', 'today at 6', 'at 5 PM, open Spotify'. Use it whenever the user asks for something to be done repeatedly or later. " +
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
      repeat: {
        type: "string",
        enum: ["weekly", "monthly", "once"],
        description: "'weekly' goes by days of the week, every day and every hour included; 'monthly' by the month; 'once' is one date, like 'tomorrow'.",
      },
      days: {
        type: "array",
        items: { type: "string", enum: DAY_CODES },
        description: "For weekly, the days it runs: 'every day' is all seven; 'weekdays' is mon to fri. For monthly, only with monthWeek: the one day.",
      },
      everyWeeks: { type: "integer", minimum: 1, maximum: 4, description: "For weekly: 2 for 'every other week' or 'every other Monday'. Otherwise left out." },
      monthDay: { type: "integer", minimum: 1, maximum: 31, description: "For monthly: the day of the month, 31 for its last day." },
      monthWeek: { type: "integer", minimum: 1, maximum: 5, description: "For monthly by a weekday, instead of monthDay: 1 for 'the first Monday', 5 for the last." },
      date: { type: "string", description: "For once: the date, 'YYYY-MM-DD'. With no day said, the next time that hour comes: today, or tomorrow." },
      times: {
        type: "array",
        items: { type: "string" },
        description:
          "Each time of day it runs, 24-hour 'HH:MM'. Usually one. 'every hour from 9 to 5' is all nine, 09:00 to 17:00. By the hour " +
          "with no start and end given: from 09:00 to 18:00. With no time given: morning 09:00, afternoon 14:00, evening 18:00, otherwise 09:00.",
      },
    },
    required: ["what", "repeat", "times"],
    additionalProperties: false,
  },
  risk: "dangerous",
  background: "ok",
  planPhrase: "save a routine",
  // Her words are kept as she said them: "the team" is looked up at each run.
  resolvesReferences: false,
  confirmLabel: "Save routine",
  // Before it asks her, it works out what each run would do.
  saysWhile: "Setting up the routine…",
  preflight: () => Promise.resolve(ONLY_A_ROUTINE),
  prepare: async (args, { chained, instruction, routines, working }): Promise<ToolInput> => {
    if (chained) throw new UserFixableError(ONLY_A_ROUTINE);
    if (routines === undefined) throw new UserFixableError(NO_ROUTINES_HERE);
    const asked = whatSheAsked(instruction);
    if (typeof asked === "string") throw new UserFixableError(asked);
    const now = routines.now();
    const schedule = settleSchedule(saysEveryDay(instruction, asked) ? everyDay(args) : withDate(args, asked, instruction, now), now);
    if (!agrees(asked, schedule, instruction, now)) throw new UserFixableError(WHEN_UNCLEAR);
    const what = whatToSave(String(args["what"] ?? ""), instruction, schedule, asked);
    if (what === null) throw new UserFixableError(NOT_HER_WORDS);
    await working?.();
    const draft = await settleDraft(routines, { what, schedule }, null);
    return { ...args, what: draft.what, draft };
  },
  confirmSummary: (args) => {
    const draft = draftOf(args);
    const { what, schedule } = draft;
    const about = [`${scheduleInWords(schedule)}.`, howManyInWords(schedule), asksInWords(draft)].filter((line) => line !== null);
    return `Save this routine?\n${about.join(" ")}\n\n${what}`;
  },
  handler: (args, { routines }) => {
    if (routines === undefined) throw new UserFixableError(NO_ROUTINES_HERE);
    const draft = draftOf(args);
    const saved = routines.save(draft);
    if (!saved.ok) throw new UserFixableError(saved.sentence);
    const next = saved.next === null ? "" : ` Next: ${saved.next}.`;
    return Promise.resolve(`Saved. ${scheduleInWords(draft.schedule)}.${next}${args[ALONE] === true ? ` ${NOTHING_ELSE}` : ""}`);
  },
};
