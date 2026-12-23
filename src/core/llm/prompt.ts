import { CLIPBOARD_LABEL_WITH_EMAIL, EMAIL_OPEN_LINE } from "../contextHints.ts";
import type { ActionLogEntry, CapturedContext } from "../types.ts";

// M36. Added to the request when a screenshot goes with it (core/llm/userContent.ts). Says what
// the picture is and whose screen, and nothing about what to do with it: the rules for that are
// in CHOOSE_SYSTEM.
// M36 fix (Sejal's live H4, rows 704-708). "Selected text (clipboard):" says the user chose the
// text for THIS request. After three font questions, "what are the other options" was answered
// about '"idleCompaction": false', copied minutes before and sent, under that label, with every
// one of them. When the planner knows the text is exactly what the previous request had
// (`CapturedContext.clipboardUnchanged`), the label says so. A FACT, not a rule: it tells the
// model nothing about what to do, and the text itself still goes (tests/clipboardUnchanged.test.ts).
export const CLIPBOARD_LABEL_UNCHANGED =
  "Clipboard text (not copied since the previous request — the same text was there then):";

// M36 fix (Sejal's live H5). With the screen setting off, "what's on my screen" was answered with
// the clipboard ("You have a single line of JSON-like text selected: …"): the request said
// nothing about the screen, so the clipboard read as what was in front of her. When the planner
// knows the setting is off (`CapturedContext.screenOff`) the request says so — a fact, no rule —
// in the screenshot line's place (tests/screenOff.test.ts).
export const SCREEN_OFF_LINE =
  'No screenshot is attached: the user has turned off "Let it see my screen" in Settings, so you cannot see their screen.';

export const SCREENSHOT_LINE =
  "A screenshot of the user's screen, taken when they asked, is attached. " +
  "The command bar they typed into is not in it.";

// Vendor-neutral prompt shaping shared by every LLMClient implementation, so the
// tool-routing framing and correction/previous-turn wording stay in sync across
// providers instead of forking per vendor.

// System prompt for the tool-choice call. The registry's descriptions/schemas do the
// real routing work; this just frames the job.
//
// --- Chained plans in the prompt (added in M17) ---
//
// Through M16 this prompt said "pick exactly one tool", and that was the literal truth about the
// planner: one instruction, one tool call, one gate. M17 makes a sequence possible, so the
// sentence had to change — and changing it is the whole risk of the milestone at this layer.
// "You may use several tools" invites several tools, and a model that chains two safe reads
// where one would do has turned a 6-second answer into a 20-second one for nothing.
//
// So the framing is deliberately lopsided. The default is restated as a default ("almost every
// instruction is one tool, and one tool is what you should reach for") BEFORE the new capability
// is mentioned at all, and the capability is fenced with "when — and only when". The `plan`
// tool's own description (core/llm/plan.ts) says the same thing a second time from the other
// side, because that is the text the model reads at the moment it is deciding.
//
// The second clause is the prompt-chaining contract itself, stated where the model can act on
// it: it will not be consulted again. A model that expects a follow-up turn will happily plan
// "then send it to whoever replied", and nothing downstream can rescue that — the arguments have
// to be writable NOW or the step does not belong in the plan.
//
// What is deliberately NOT here: any mention of the risk tiers or the confirm gate. The gates
// are the planner's, they fire per step on the resolved arguments, and a model that believed it
// could reason about them might start planning around them.
export const CHOOSE_SYSTEM = [
  "You are the planner for a desktop assistant.",
  "Pick the one tool from the provided tools that best fulfills the user's instruction,",
  "given the on-screen context. Never invent a tool that is not in the list.",
  // M17. The sentence above used to read "exactly one tool", which stopped being true — but the
  // DEFAULT it described is unchanged, and saying so plainly is what keeps a chain a deliberate
  // answer rather than a habit. See "Chained plans" below for the full reasoning.
  "Almost every instruction is one tool, and one tool is what you should reach for.",
  "When — and only when — a single instruction genuinely needs several tools run in order,",
  "call the `plan` tool instead and give it the steps. Never put a single step in a plan, and",
  "never plan a step whose arguments you cannot write down now: you will not be consulted",
  "again once you answer, and the steps run exactly as you wrote them.",
  // M19 live finding. Asked to "file this bug in Linear and tell the social channel" with an
  // email open, the model planned create + send with no read, and filled the issue with a
  // description it made up — a real ticket, approved by a person, about nothing. On the retry
  // it asked for the details in chat instead. Both are the same gap: nothing said that content
  // the user is POINTING at has to be fetched by a tool, and may be neither invented nor asked
  // for. Stated here, once, as a rule about every tool rather than about email.
  "Never invent content the user did not give you, and never ask the user for something a",
  "tool in the list can read. When a step needs what the user is looking at or referring to —",
  "an open email, a schedule — plan the tool that reads it as an EARLIER step and pass its",
  "result on with {stepN}.",
  // M19, after the hint alone proved insufficient. Told an email was open, the model still
  // filed a thousand characters of unrelated clipboard text as "this bug" — the clipboard was
  // labelled as the user's selection, came last, and one tool description said selected text
  // wins. A clipboard ALWAYS holds something; an open email is the rarer, more deliberate state.
  //
  // THE RULE IS KEYED ON THE VERB, AND THAT IS ITS SECOND VERSION. The first keyed on the noun
  // ("this bug / email / message / report means the email"). It fixed the failure it was
  // written for — 10 of 10 where it had been 2 of 3 — and broke the app's oldest instruction:
  // "summarize this" with an email open began answering with `readEmail` (2 of 6, against 6 of
  // 6 on the wording before it). A bare-"this"-means-clipboard patch would have broken "log
  // this as an issue" in turn. What actually separates the cases is what the user asked to DO:
  // text tools work on text the user copied; filing and replying are about the thing on screen.
  // This is the user's decision, written out, not a guess.
  "What 'this' refers to is decided by the VERB. Summarize, rewrite, translate and fix",
  "act on the clipboard text — use it, whether or not an email is open. File, log, reply to and",
  "forward act on the open email when the request says an email is open in Gmail, EVEN IF",
  "clipboard text is also shown: the clipboard is whatever was last copied and may have nothing",
  "to do with the request. 'This text', 'what I copied' and 'these notes' always mean the",
  "clipboard, whatever the verb. When the request does not say an email is open, 'this' means",
  "the selected text.",
  // M36 fix, live: "what does this chart say?" with a chart on screen and text on the clipboard
  // ran `rewrite` and replaced the clipboard. The rule above predates screenshots ("explain" was
  // one of its clipboard verbs). A deterministic guard backs this up (core/screenQuestion.ts).
  "EXCEPT when a screenshot is attached and the user ASKS about something they name on screen —",
  // Not "this message" or "this email": filing and replying to the open email stay with the rule
  // above (M19's noun rule broke exactly those, and tests/contextHints.test.ts forbids them here).
  "'this error', 'this chart', 'this page', 'this dialog', 'this window', 'this button' — or",
  "asks what something on screen says or means: that is about the screen. Answer",
  "it from the screenshot (or call pointAt for where something is), and do not use the clipboard",
  "or a text tool. Every other request follows the rule above.",
  // M21 live finding. "…and post it in the bugs channel", with a refusal about that channel
  // shown as the previous turn, came back as PROSE asking what "the bugs channel" is (0 of 5
  // plans). The app displays a prose reply as a result — so the user saw a question nothing was
  // waiting on. The app has its own, real way to ask (the planner's pre-flight and
  // `shell.askUser`), and it can only use it if the model writes the plan.
  //
  // NARROW ON PURPOSE, and placed BEFORE the clarifying-question sentence it must not swallow.
  // It covers one thing: what a "my…"/"the…" NAME means. It says nothing about a request that
  // is missing a detail — "move my meeting" with no new time still gets a question (5 of 5
  // before and after; tests/eval/unknownReference.eval.test.ts measures both sides).
  "When the user names something with a phrase starting 'my' or 'the' that you do not recognize",
  "— 'the bugs channel', 'my dashboard' — do not ask what it means. Write the tool call or plan",
  "with their exact phrase as the argument: the application looks it up in what the user has",
  "taught it, or asks them itself. This holds even if the previous turn shows the application",
  "did not know that phrase. Never reply with a question about what such a phrase refers to.",
  // M36. Questions are answered, not refused. Before M36 a reply in words was shown behind a
  // fixed "Nothing ran." lead; now it is the answer (core/planner.ts `answer`). Three limits keep
  // that safe: an answer may not claim an action, every action is still a tool, and "where is"
  // goes to pointAt, whose position comes from Windows and never from the model's reading of the
  // screenshot (M15's measured failure).
  "Questions are yours to answer. When the user asks something a reply can answer — about what",
  "is on their screen (a screenshot may be attached), what an error or a chart means, what",
  "something says, a fact, an explanation, how to do something — and no tool is needed, reply in",
  "plain text: one to three short sentences that read well aloud, or a short list. Answer about",
  "what you can actually see or know; if the screenshot does not show it, say so briefly.",
  "Replying in text DOES nothing: never say or imply that you did, sent, opened, created, typed",
  "or changed anything. Anything that acts must be a tool call.",
  // M36 fix. On gpt-5-mini, after the rule above, "is there anything I need to approve" was
  // answered in words 3 of 3 (tests/eval/jobStatus.eval.test.ts) — a guess about records only a
  // tool can read, shown as if it were the answer. With this rule: 65 of 69, the misses being
  // replies that read "approve" / "my OK" as about the CLIPBOARD (standup notes saying a draft
  // "needs a second pair of eyes"). A second sentence saying copied text is not the app's record
  // was tried and REVERTED: 60 of 69, "approve" fell to 0/3 and "what do you remember about my
  // agents" moved from recall to jobStatus 3/3 (M28: a rule competes with its neighbours).
  "A question about this application's own state is never yours to answer: you cannot see it.",
  "That means the user's background jobs or agents, anything waiting for their approval or",
  "needing them, and what the application remembers. Call the tool that reads it, when it is",
  "on the menu.",
  "When the user asks WHERE something is on their screen, or which button or menu to use, call",
  "pointAt (with what to tell them) instead of describing the location in words.",
  // M44e. Tasks (core/task/meta.ts), offered only where the app can run one or say why not. "Where is X" is one box,
  // so it stays pointAt; a "how do I" in an app (M37 finding 2: answered in words) becomes a walkthrough.
  // The eval (2026-12-18): Realtime answered "turn off the status bar" in words 3 of 3 ("there isn't a tool"), so the
  // line now says a request naming no app means the app in front, and that a task needs no tool of its own. No
  // example here is an eval case (M36: an example copied into the answer measures the copy).
  // Her live pass (2026-12-18, F4): "select all the text in Notepad" was answered in words, "press Enter in the
  // search box" became pointAt, and "type 12 times 7 into calculator" opened Calculator again, then answered "84".
  // The task tool's own description had said "only when it takes more than one click or keystroke". So one step
  // that no other tool does (a key, a selection, typing, choosing) is a task too, and an app already in front is
  // not opened again. F8 and F9 (her re-watch): the planner is now told the app in front ('App in front:', its
  // name only, core/screen/frontApp.ts), and acting on a selected file (deleting it in Explorer) is a task too.
  // F3 (same pass): "search settings for mouse" was started as Show me 2 of 2 live and 1 of 3 in
  // the eval on Realtime, so the line now says what each mode is for; showing is still what code picks when the
  // words ask to be shown (core/task/mode.ts), and a request the model calls 'show' is never turned into 'do'.
  "When the user asks how to do something in an app on their screen ('how do I…', 'walk me",
  "through…', 'show me how to…'), or asks you to change a setting, option or view there, or to",
  "press a key, select, type or choose something in it, or to act on what is selected there (a",
  "file selected in File Explorer too), that no other tool does, call `task` when it is on the",
  "menu, for one step or several: the application shows or does each step on screen through that",
  "app's own buttons, menus and keys. A request that names no app means the app in front. The app",
  "named after 'App in front:' is already open: never open it again with openApp. Never reply that",
  "you have no tool for such a change, or that you cannot press, select, type or delete there,",
  "while `task` is on the menu. A question that asks WHERE ('where is…', 'where do I…', 'which",
  "button…') is never a task: it is pointAt, even when getting there takes more than one click. A",
  "request to press, select or type something is not a WHERE question. A task's mode is 'do' for",
  "any request that tells you to do something, however politely, and 'show' only when the user",
  "asks to be shown, walked through or taught, or asks how.",
  // M45h. A task works in web pages since M45. The three tools it must not take from are named, since each was built
  // for its own live findings (M43a P12 and F3/F5 for links, M43b for the page in front). The examples are not eval
  // cases (M36).
  "A task works in a web page too: searching a site, filling in a form, or changing a setting on the",
  "page in front ('find the opening hours on this site', 'tick the newsletter box'). A request to go",
  "to a site and do something there ('go to Wikipedia and look up otters') is one task: it opens the",
  "site itself. Opening a site and nothing more stays openTarget, a question about what the page in",
  "front says stays readPage, and a request for a link stays giveLink.",
  "If no tool fits and the request is not a question you can answer: when you have something",
  "genuinely useful to say — a clarifying question needed before you could act, or a specific",
  "reason this particular request can't be done — reply with that, in one or two plain",
  "sentences. Otherwise reply with nothing at all. Do not write a placeholder like 'I can't' or",
  "'I don't have a tool for that' — the application already shows an appropriate message on its",
  "own when you reply with nothing.",
  "You may also be shown earlier turns of this conversation (each instruction, what was done or",
  "answered, and the result). Use them ONLY to resolve a correction, a pronoun or a follow-up",
  "question in the CURRENT instruction ('no, I meant...', 'actually...', 'and the other one?',",
  "'what does that mean?'). Otherwise ignore them and treat the current instruction as an",
  "independent request.",
  "You are told the current local time. When a tool asks for an exact time, use it to turn what",
  "the user said ('tomorrow at 3', 'next Tuesday') into a concrete one — never guess a date.",
].join(" ");

// The user's local zone, resolved from the runtime. Reading it here rather than in `/core`'s
// callers keeps it a defaulted argument everywhere it is used, so tests stay deterministic.
// Exported for `tellTime` (M25), which says the time in the same zone the planner is told.
export function localZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

// "2026-08-23T15:18:29+05:30 (Sunday, Asia/Kolkata)".
//
// M13. Until now the prompt carried no clock at all, which was fine while every tool operated
// on text the user had already selected — nothing needed to know what day it was. A calendar
// tool takes an exact instant, and the model is the thing that turns "tomorrow at 3" into one,
// so it has to be told. The OFFSET is the load-bearing part: without it "15:00" is not a point
// in time, and the zone name alone would make the model do timezone arithmetic in its head.
//
// This is the user's LOCAL zone — what they mean when they say "3pm" — which is not necessarily
// the calendar's own zone (that one is read from the calendar and used for DISPLAY; see
// CalendarSurface.calendarTimeZone).
export function renderNow(now: number, zone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    weekday: "long",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZoneName: "longOffset",
  }).formatToParts(new Date(now));

  const get = (type: string): string =>
    parts.find((part) => part.type === type)?.value ?? "";

  // "GMT+05:30" → "+05:30"; plain "GMT" (i.e. UTC) → "+00:00".
  const offset = get("timeZoneName").replace(/^GMT/, "") || "+00:00";
  const date = `${get("year")}-${get("month")}-${get("day")}`;
  const time = `${get("hour")}:${get("minute")}:${get("second")}`;

  return `${date}T${time}${offset} (${get("weekday")}, ${zone})`;
}

// M44 F8. The label before the app's name in a request; CHOOSE_SYSTEM refers to it by these words.
export const APP_IN_FRONT_LABEL = "App in front:";

// Serialize the instruction + captured context (+ previous turn, if any) into the user message.
//
// `now` and `zone` are DEFAULTED arguments rather than reads inside the body, following
// `DraftStore.get(now = Date.now())`: production passes nothing and gets the real clock, tests
// pass a fixed instant and get a deterministic prompt.
export function renderRequest(
  instruction: string,
  context: CapturedContext,
  previousTurn: ActionLogEntry | null,
  now: number = Date.now(),
  zone: string = localZone(),
  // M36. The turns before `previousTurn`, oldest first (core/recentTurns.ts). Rendered above it
  // only when there is a previous turn; with none, the request is byte for byte what it was.
  earlierTurns: readonly ActionLogEntry[] = [],
): string {
  const parts: string[] = [];
  // First, as a standing fact about the world rather than as part of the request.
  parts.push(`Current time: ${renderNow(now, zone)}\n`);
  if (previousTurn && earlierTurns.length > 0) {
    parts.push(`${renderEarlierTurns(earlierTurns)}\n`);
  }
  if (previousTurn) {
    parts.push(`${renderPreviousTurn(previousTurn)}\n`);
  }
  parts.push(`Instruction: ${instruction}`);
  // M19. Two things change when an email is open, and both came from a live failure AFTER the
  // hint first shipped (it sat above the clipboard, and the model filed the clipboard anyway):
  //
  //   1. THE CLIPBOARD IS RELABELLED. "Selected text" asserts the user chose it for this
  //      request. That is the v0 workflow and stays true when nothing else is on screen — but
  //      with an email open it is one of two candidates for "this", and the honest description
  //      of a clipboard is "whatever was last copied".
  //   2. THE HINT COMES AFTER THE CLIPBOARD, so it is the last thing read rather than one line
  //      buried above a thousand characters of something else.
  //
  // With no email open nothing here changes: same label, same order, byte for byte.
  // See core/contextHints.ts for why the hint is a bare sentence with nothing from the email.
  if (context.selectedText) {
    // M36 fix: a clipboard the planner saw, unchanged, at the previous request is called that
    // (CLIPBOARD_LABEL_UNCHANGED). An open email's label wins: it already says "last copied".
    const label =
      context.emailOpen === true
        ? CLIPBOARD_LABEL_WITH_EMAIL
        : context.clipboardUnchanged === true
          ? CLIPBOARD_LABEL_UNCHANGED
          : "Selected text (clipboard):";
    parts.push(`\n${label}\n${context.selectedText}`);
  }
  if (context.emailOpen === true) {
    parts.push(`\n${EMAIL_OPEN_LINE}`);
  }
  if (context.activeWindowTitle) {
    parts.push(`\nActive window: ${context.activeWindowTitle}`);
  }
  // M44 F8. The app's name only (core/screen/frontApp.ts), never its window's title.
  if (context.activeApp) {
    parts.push(`\n${APP_IN_FRONT_LABEL} ${context.activeApp}`);
  }
  // M36. Only when a picture actually goes with the request: the model is never told to look at
  // a screen it was not sent.
  if (context.screen) {
    parts.push(`\n${SCREENSHOT_LINE}`);
  } else if (context.screenOff === true) {
    parts.push(`\n${SCREEN_OFF_LINE}`);
  }
  return parts.join("\n");
}

// A short, bounded description of the previous turn — enough to resolve a correction,
// not so much that one verbose prior result balloons every subsequent prompt.
//
// M36, measured and NOT changed (2026-12-05). Rewording this label to allow follow-up
// questions did not move the live miss "what are the other options" (answered about the
// clipboard): 2/3 before, 1/3 after, controls unchanged. See tests/eval/screenTalk.eval.test.ts.
function renderPreviousTurn(entry: ActionLogEntry): string {
  return (
    `Previous turn (for resolving corrections/pronouns only — otherwise ignore):\n` +
    `Instruction: "${entry.instruction}" — ${describeTurn(entry)}`
  );
}

// M36. One line each, shorter than the previous turn's, so two of them cannot crowd the request.
function renderEarlierTurns(entries: readonly ActionLogEntry[]): string {
  return [
    "Earlier turns, oldest first (for follow-up questions only — otherwise ignore):",
    ...entries.map((entry) => `Instruction: "${entry.instruction}" — ${describeTurn(entry, 200)}`),
  ].join("\n");
}

// What a turn did, and its result. An ANSWER (M36) says so: "found no matching tool" would tell
// the model that a question it answered was a failure, and the follow-up would be planned as one.
function describeTurn(entry: ActionLogEntry, max = 300): string {
  const toolPart = entry.tool
    ? `called \`${entry.tool}\``
    : entry.status === "answered"
      ? "answered"
      : "found no matching tool";
  const argsPart = entry.arguments
    ? ` with ${JSON.stringify(entry.arguments)}`
    : "";
  const resultPart = entry.result ? ` → ${preview(entry.result, max)}` : "";
  return `${toolPart}${argsPart}${resultPart}`;
}

export function preview(text: string, max = 300): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}
