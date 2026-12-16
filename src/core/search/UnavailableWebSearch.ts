import type { SearchAnswer } from "../llm/searchResponse.ts";
import type { WebSearchSurface } from "../types.ts";

// The default `WebSearchSurface` (M43a): the counterpart of `UnavailableCalendar` and the rest. A
// planner built without search gets this, so a search that isn't set up explains itself. In the
// running app `webSearch` is marked not set up when there is no search (core/setup.ts), so the
// planner refuses it before a handler runs: this is the second line of defence, not the first.
export const SEARCH_NOT_SET_UP = "Web search needs OpenAI as the model provider.";

export class UnavailableWebSearch implements WebSearchSurface {
  search(): Promise<SearchAnswer> {
    return Promise.reject(new Error(SEARCH_NOT_SET_UP));
  }
}
