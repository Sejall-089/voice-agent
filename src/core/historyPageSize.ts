// M38b. How many history items one page holds. On its own so the renderer can read it without
// importing the planner (which history.ts needs, and which pulls in node-only modules).
export const HISTORY_PAGE_SIZE = 20;
