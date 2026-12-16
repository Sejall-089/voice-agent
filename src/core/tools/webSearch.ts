import { FOUND_ON, foundOnLine, type ResultSource } from "../resultLinks.ts";
import { toSpokenResult, type SpokenText } from "../speech.ts";
import type { SearchCare, Tool, ToolInput, ToolResult } from "../types.ts";

// M43a. "What's the weather?", "latest news on X", "who won last night?": answered from a web search
// (core/llm/openaiSearch.ts), on OpenAI's own search, on the task model.
//
// The planner only CHOOSES this tool and writes the query. The search, and the answer from what it
// found, happen in the handler, so the planning path (Realtime included) is unchanged.
//
// WHAT IT RETURNS. The answer with its inline citations already cut out (core/llm/searchResponse.ts),
// then one plain line naming where it was found: "I found this on apple.com and tomsguide.com." That
// line (core/resultLinks.ts `foundOnLine`) is shown, spoken and kept in History as text. The pages themselves travel beside the text as
// the result's sources, one per site, the first cited first: the notch turns each site name in that
// line into a link to its page, and main opens only those (core/resultLinks.ts `isVouchedLink`). An
// answer with no cited page (the weather, from OpenAI's own feed) has no line and no sources.
//
// `safe`, and `background: "ok"`: it reads the web and changes nothing, from only the query it was
// given. It reads no clipboard and no screen.

// The status line while it searches (6 to 15 s in the recon). Shown, not spoken: a safe tool is not
// narrated, and a detached job's line goes to its record, never to the bar (core/jobs/JobShell.ts).
export const SEARCHING = "Searching the web…";

// The empty answer, said plainly rather than shown blank.
export const SEARCH_SAID_NOTHING = "The search came back with nothing to say. Try asking another way.";

// One source per site, the first cited page of each, in the order first cited.
export function sourcesBySite(sources: readonly ResultSource[]): ResultSource[] {
  const out: ResultSource[] = [];
  for (const source of sources) if (!out.some((kept) => kept.site === source.site)) out.push(source);
  return out;
}

// What the voice says. The answer as any result is spoken (toSpokenResult), then the found-on line
// after it, so "where did that come from" is heard as well as seen. Without this the line would be a
// second paragraph, and a one-sentence answer would end "There's more. Want me to read the rest?" for
// nothing but the line. A long answer, cut, keeps its offer, and the line waits in what is held back.
// Never a URL: the line names sites, and the pages' addresses are only links in the notch.
export function speakSearchResult(result: string): SpokenText {
  const at = result.lastIndexOf(`\n\n${FOUND_ON}`);
  const line = at < 0 ? "" : result.slice(at + 2);
  if (at < 0 || line.includes("\n")) return toSpokenResult(result);
  const said = toSpokenResult(line).text;
  const spoken = toSpokenResult(result.slice(0, at));
  if (spoken.remainder !== null) return { text: spoken.text, remainder: `${spoken.remainder} ${said}` };
  return { text: spoken.text.length === 0 ? said : `${spoken.text} ${said}`, remainder: null };
}

export const webSearchTool: Tool = {
  name: "webSearch",
  description:
    "Search the web and answer from what it finds. Use it when the answer depends on facts that " +
    "change or that you can't know: news, today's weather, prices, scores and results, opening hours, " +
    "what something costs or whether it is out yet, or anything after your knowledge ends. Do NOT use " +
    "it for things you already know (a capital, a definition, how something works, maths), for the " +
    "text the user copied, for their screen, or to open a site (that is openTarget). `query`: the " +
    "question to search, in the user's own words, with any place or date they named. Health, medicine " +
    "and safety questions always search, even when you think you know the answer. `care`: always give " +
    "it, and decide it by one test: could the user act on the answer (go somewhere, phone someone, take " +
    "a medicine, catch a train or flight, pay, sign or decide something)? Then \"careful\". That is " +
    "anything about a named place, business, hospital or person (open now, hours, a phone number, an " +
    "address), health and medicine, law and tax, travel times and fares, and prices to pay. Sports scores " +
    "and results (who won, the score) are \"careful\" too: a wrong winner is worse than a slow answer. " +
    "\"quick\" only when nobody acts on it straight away: weather, news headlines, release dates, general " +
    "facts. When unsure, \"careful\".",
  inputSchema: {
    type: "object",
    properties: {
      query: { type: "string", description: "What to search for, as the user asked it." },
      // Not `required`: the planner refuses a plan missing a required input, and a search with no
      // label should run carefully, not be refused. The handler reads anything but "quick" as careful.
      care: {
        type: "string",
        enum: ["quick", "careful"],
        // 2026-12-16, reworded: as a list of kinds, Realtime labelled 5 of 15 careful questions quick (a
        // hospital's phone number 3 of 3). Now one test, the action the answer leads to, and a default.
        // Scores and results moved to careful the same day: luna named the wrong F1 winner, unhedged.
        description: "careful if the user could act on the answer: a named place or business (hours, phone number, address), health, law, travel times, money to pay; also sports scores and results. quick only for weather, news, release dates, general facts. Unsure: careful.",
      },
    },
    required: ["query"],
  },
  risk: "safe",
  background: "ok",
  planPhrase: "search the web",
  readsContext: false,
  speakResult: (result) => speakSearchResult(result),
  handler: async (input: ToolInput, deps): Promise<ToolResult> => {
    const query = typeof input["query"] === "string" ? input["query"].trim() : "";
    if (query.length === 0) throw new Error("There was nothing to search for.");
    await deps.shell.executeAction({ kind: "notify", payload: SEARCHING });
    const care: SearchCare = input["care"] === "quick" ? "quick" : "careful";
    const answer = await deps.webSearch.search(query, care);
    if (answer.text.length === 0) return { text: SEARCH_SAID_NOTHING, sources: [] };
    const sources = sourcesBySite(answer.sources);
    if (sources.length === 0) return { text: answer.text, sources: [] };
    return { text: `${answer.text}\n\n${foundOnLine(sources)}`, sources };
  },
};
