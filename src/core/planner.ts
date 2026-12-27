import type { RoutineKeeper } from "./routines/draft.ts";
import { isForLater } from "./routines/request.ts";
import { askAgain, TRANSLATE_TOOL } from "./askedAct.ts";
import { EarlySpeech } from "./earlySpeech.ts";
import { factToChange } from "./factRequest.ts";
import { plainRequest } from "./plainRequest.ts";
import { translatesInto } from "./translateRequest.ts";
import { onlySendsTheReply } from "./messageWords.ts";
import { ALONE, CREATE_ROUTINE, FOR_LATER, FOR_LATER_TOOLS, NOT_NOW } from "./tools/createRoutine.ts";
import { createHash } from "node:crypto";
import { endSentence, runTask, startSentence, type TaskEnd, type TaskSetup, type TaskStepDeps } from "./task/engine.ts";
import { decideMode } from "./task/mode.ts";
import { TASK_TOOL, type TaskOff } from "./task/meta.ts";
import { ONE_TASK_AT_A_TIME } from "./task/lock.ts";
import type { OSShell } from "../main/shell/OSShell.ts";
import { toToolSchemas } from "./registry.ts";
import { ChooseFileRefusal, UserFixableError, accountProblem } from "./errors.ts";
import { lookForStatus, notSetUpLook, SENT, type ResultLook } from "./notch/look.ts";
import { stepFinished, stepStarted, stepsView, type StepsView } from "./notch/steps.ts";
import { UnavailableSender } from "./senders/SlackSender.ts";
import { UnavailableGmail } from "./gmail/UnavailableGmail.ts";
import { UnavailableNotion } from "./notion/UnavailableNotion.ts";
import { UnavailableCalendar } from "./calendar/UnavailableCalendar.ts";
import { UnavailableWebSearch } from "./search/UnavailableWebSearch.ts";
import { UnavailableDocuments } from "./files/UnavailableDocuments.ts";
import { UnavailableScreen } from "./screen/UnavailableScreen.ts";
import { UnavailableElements } from "./screen/UnavailableElements.ts";
import { frontAppName } from "./screen/frontApp.ts";
import { UnavailableChooser } from "./screen/UnavailableChooser.ts";
import { InMemoryDraftStore } from "./draft.ts";
import { InMemorySpeechStore } from "./speechStore.ts";
import { withLoggedArgs } from "./loggedArgs.ts";
import { highestTier, needsConfirm, needsNarration, resolveRisk } from "./risk.ts";
import { MULTIPLE_TOOL_CALLS, parallelWrapperCalls, withPlanRetry } from "./llm/toolChoice.ts";
import { OPEN_GATE } from "./jobs/gate.ts";
import type { GateAnswer, JobGate } from "./jobs/gate.ts";
import { CANCELLED_BEFORE_START, CANCELLED_BY_YOU, EXPIRED, cancelledWording } from "./jobs/messages.ts";
import { jobsLead } from "./jobs/answerLead.ts";
import { toSpokenConfirm, toSpokenNarration, toSpokenResult, toSpokenWithLead } from "./speech.ts";
import { emailOpenHint } from "./contextHints.ts";
import { EARLIER_TURNS_FETCH, followUpTurns, withoutStrangersWords } from "./recentTurns.ts";
import { UnavailableInbox } from "./gmail/UnavailableInbox.ts";
import {
  isScreenQuestionRefusal,
  rewritesForAScreenQuestion,
  SCREEN_QUESTION_NOT_REWRITE,
  withoutClipboardForScreenOff,
} from "./screenQuestion.ts";
import { FILE_READER, isReader, readerForWindow, readerInsteadOfAnswer, readerInsteadOfSummary, CLIPBOARD_SUMMARIZER, asksAboutAFile, asksAboutThePage, pastFillers, wordsOf } from "./pageRequest.ts";
import {
  actsAfterRefusal, mayBeATask, needsSite, planIsOneTask, POINTER, searchStaysOn, TASK, TASK_IN_A_PLAN, taskInsteadOf, WEB_SEARCHER, type TaskInstead,
} from "./webRequest.ts";
import { asksForAKeyNeverPressed, KEY_NOT_PRESSED } from "./task/keys.ts";
import { chainOpensAskedLink, givesOwnLink, linkInsteadOfOpen, LINK_NOT_OPENED, OPENER, OWN_LINK_NOT_GIVEN } from "./linkRequest.ts";
import { screenshotBytes, type Screenshot } from "./screen/screenshot.ts";
import {
  MAX_QUESTIONS_PER_CHAIN,
  OVER_STEP_CAP,
  SAVED_HOLD_MS,
  canonicalToolName,
  channelKnowledge,
  checkDroppedSends,
  checkNotSetUp,
  checkStrangersWords,
  isReadNotSentRefusal,
  losesWhatWasRead,
  READ_NOT_SENT,
  checkUnaskedSteps,
  checkUnfilledBlanks,
  checkUnreadContent,
  createDescriptions,
  isDroppedSendRefusal,
  isStrangersWordsRefusal,
  isUnaskedStepRefusal,
  isUnfilledBlankRefusal,
  isUnknownReferenceRefusal,
  isUnreadContentRefusal,
  preflightReferences,
  previewHoldRemaining,
  plannedStepsNote,
  planPhrases,
  previewPlan,
  resolveStepArgs,
  spokenPlan,
  stoppedMessage,
  validatePlan,
} from "./chain.ts";
import type { PreflightCheck } from "./chain.ts";
import { normalizeReference } from "./memory/normalize.ts";
import { userSource } from "./memory/source.ts";
import { InMemoryChainState } from "./chainState.ts";
import type { ChainState } from "./chainState.ts";
import type { DraftStore } from "./draft.ts";
import type { SpokenText } from "./speech.ts";
import { ClipboardMemory } from "./clipboardMemory.ts";
import type { SpeechStore } from "./speechStore.ts";
import type {
  ActionLog,
  ActionStatus,
  ActionLogEntry,
  CalendarSurface,
  InboxSurface,
  CapturedContext,
  ChannelDirectory,
  GmailSurface,
  JobsReader,
  LLMClient,
  Memory,
  MessageSender,
  NotionSurface,
  PlannedStep,
  PlannerOutcome,
  PrepareDeps,
  ScreenSurface,
  StepCheckDeps,
  ElementSurface,
  ElementChooser,
  Tool,
  ToolChoice,
  ToolDeps,
  ToolResult,
  WebSearchSurface,
  DocumentReader,
  FrontKind,
  ToolInput,
  ToolSchema,
} from "./types.ts";

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const REMEMBER = "remember";
const SEND_REPLY = "sendReply";
const WRITES_REPLY: readonly string[] = ["draftReply", "reviseDraft"];

const REFUSAL = "I can't do that yet — I don't have a tool for that.";

// M32. A previous turn older than this is not handed to the model. The previous turn exists to
// resolve a correction or a pronoun ("no, I meant…", "send it"), which follow at once; one from
// hours ago is only somebody else's words. Rows 647 and 667, both answered in prose about their
// previous turn, had turns 76 and 152 minutes old.
export const PREVIOUS_TURN_MAX_AGE_MS = 10 * 60 * 1000;

// The kinds of turn never handed to the model as a previous or earlier turn, for the reasons
// `decide` gives (an unknown reference, unread content, an unfilled blank, an unasked step, a
// dropped send, a screen question refused). M38b: exported so the island's history thread marks
// follow-up turns by the very rule the planner applies.
export function withheldFromFollowUps(entry: ActionLogEntry): boolean {
  return (
    isUnknownReferenceRefusal(entry) ||
    isUnreadContentRefusal(entry) ||
    isUnfilledBlankRefusal(entry) ||
    isUnaskedStepRefusal(entry) ||
    isDroppedSendRefusal(entry) ||
    isReadNotSentRefusal(entry) ||
    isStrangersWordsRefusal(entry) ||
    isScreenQuestionRefusal(entry)
  );
}
const TRUNCATED =
  "I couldn't work out what to do — the model ran out of room before it answered. " +
  "Try a shorter, more direct instruction.";
// What a cancelled step contributes as a stop reason. The `cancelled` outcome carries no
// message of its own (there is nothing to explain — the user just said no), but a chain still
// has to account for the steps that consequently did not run.
const DECLINED = "You didn't approve that, so I stopped there.";

// Where one call sits, and therefore how it reports itself (M17). A single instruction and a
// step inside a chain run the SAME code; this is the whole of the difference between them.
interface StepPosition {
  // Prefixed to the narration and the confirm summary. Empty outside a chain.
  label: string;
  // M45 F5. The same for what is SAID at the confirm, when it differs: a task's question is spoken without its number.
  spokenLabel?: string;
  // Say the result out loud? False for a chain's intermediate steps — see `runStep`.
  speak: boolean;
  // Show and speak a FAILURE here? False inside a chain, where `runChain` composes one message
  // about the whole plan instead of letting the tool's refusal and the accounting arrive as two.
  report: boolean;
  // Handed to the tool as `deps.chained` (M19) — see ToolDeps. A fact about POSITION, which is
  // why it lives here: the planner knows it, and nothing the model wrote can set it.
  chained: boolean;
  // M43c part 2. The file picked in the open-file dialog, handed to readFile as `deps.chosenFile`. Set only by
  // readChosenFile, from the path main's dialog returned: nothing a model wrote can set it.
  chosenFile?: string;
  // Where this step sits, for the job gate (M23): 1-based, and the plan's length.
  index: number;
  total: number;
  // M44b. A task's step: the gate to ask (the job's, with the task's clock stopped while it waits on her), and
  // what the tool is told about the task (`ToolDeps.task`). Both set by the task engine, never by a model.
  gate?: JobGate;
  task?: TaskStepDeps;
}

// M44b. Said when a model starts a task and this app has no task engine to run it (M44e wires one, with Pointing
// on and OpenAI as the provider).
export const TASK_NOT_AVAILABLE = "I can't do tasks of several steps here yet.";

// The shape every milestone before M17 had, and the shape a lone instruction still has.
const SINGLE: StepPosition = {
  label: "",
  speak: true,
  report: true,
  chained: false,
  index: 1,
  total: 1,
};

// What the planner is told about the world before it plans: what the shell captured, plus the
// one fact only Gmail knows (M19, core/contextHints.ts).
export interface Captured {
  context: CapturedContext;
  planning: NonNullable<PlannerOutcome["planning"]>;
}

// Capture it — ONCE, at the moment an instruction is given. Extracted from `Planner.run` at M23
// because a job may not start executing until later (three are already running), and what
// "these notes" meant is what was on the clipboard when the user said it, not when a slot came
// free. The caller holds the result and hands it to `run`; nothing reads the clipboard again.
//
// The Gmail check is concurrent and deadlined, because this precedes every planning call and
// must not be able to slow one down or fail it: a check that is slow, broken or unconfigured
// contributes nothing, and the context is then exactly what the shell captured.
//
// M35: THE CLIPBOARD TOGGLE ("Include clipboard text in requests", core/secrets.ts). When it is
// off, the clipboard's text is dropped HERE, at the one place every instruction's context is
// taken, so nothing downstream — the planning prompt, `prepare`, any tool, a later step — ever
// holds it. Asked per instruction, so switching it takes effect at once. Omitted → included, as
// before M35 (the `Planner.run` fallback below and every test that does not ask).
export async function captureContext(
  shell: Pick<OSShell, "getContext">,
  gmail: Pick<GmailSurface, "hasOpenEmail">,
  options: {
    includeClipboard?: () => boolean;
    // M36. The screenshot the hotkey started, if any (core/screen/screenshot.ts `ScreenshotSlot`
    // `take()`). Already bounded where it was started, so awaiting it here cannot hang a run.
    screen?: () => Promise<Screenshot | null>;
    // M36 fix (H5). The "Let it see my screen when I ask" setting, read per instruction. False
    // puts `screenOff` on the context (the request then says so) and drops any picture. Omitted:
    // not known, and nothing is said.
    seeScreen?: () => boolean;
  } = {},
): Promise<Captured> {
  const asked = Date.now();
  const [shellContext, hint, screen] = await Promise.all([
    shell.getContext(),
    emailOpenHint(gmail).then((open) => ({ open, ms: Date.now() - asked })),
    (options.screen?.() ?? Promise.resolve(null)).catch(() => null),
  ]);
  const include = options.includeClipboard?.() ?? true;
  const clipped = include ? shellContext : { ...shellContext, selectedText: null };
  // The setting wins over a picture a press may already have started.
  const off = options.seeScreen?.() === false;
  const captured = off ? { ...clipped, screenOff: true } : screen ? { ...clipped, screen } : clipped;
  return {
    context: hint.open ? { ...captured, emailOpen: true } : captured,
    // What the model was told, for the console (M19). A live run filed the clipboard as the bug
    // with an email open, and "was the hint even in the prompt?" could not be answered
    // afterwards: nothing recorded it. COUNTS AND A FLAG ONLY — never the clipboard's text.
    planning: {
      emailHint: hint.open,
      emailCheckMs: hint.ms,
      clipboardChars: captured.selectedText?.length ?? 0,
      // M36. How big the screenshot was, in bytes; 0 when none went. Never the picture.
      screenBytes: off ? 0 : screenshotBytes(screen),
      ...(off ? { screenOff: true as const } : {}),
    },
  };
}

// The planner loop (spec.md §5). It is generic: it never names a specific tool. The LLM
// PROPOSES a tool; the planner DISPOSES — registry check, resolve, validate, confirm gate,
// execute, record. Dependencies are injected so the whole loop runs headless in tests.
export class Planner {
  // M37a. This run's time waiting on the planning model (`chooseTool` only), on `now`. Reset at
  // the start of every `run()`; read into the outcome at its end (core/timing.ts).
  private planMs = 0;
  private planCalls = 0;
  // M37b fix. Whether this run's request was sent with the "unchanged" label (`clipboardFact`).
  private clipboardFlagged = false;

  constructor(
    private readonly llm: LLMClient,
    private readonly shell: OSShell,
    private readonly registry: Tool[],
    private readonly memory: Memory,
    actionLog: ActionLog,
    // Optional with a safe default: a planner built without a sender cannot send anything.
    private readonly sender: MessageSender = new UnavailableSender(),
    // Same idea for the browser (M10): a planner built without a configured Chrome cannot
    // reach one. The default explains what to set rather than failing obscurely.
    private readonly gmail: GmailSurface = new UnavailableGmail(),
    // Scratch state for the reply being iterated on. Owned by the planner (one per app run),
    // handed to handlers through ToolDeps like every other dependency.
    private readonly draft: DraftStore = new InMemoryDraftStore(),
    // Same idea again for Notion (M11) — the same Chrome, a second app surface in it.
    private readonly notion: NotionSurface = new UnavailableNotion(),
    // And again for the calendar (M13) — not a browser this time, an API. The default rejects
    // with a NAMED auth failure rather than a bare error, so "not connected" reads as something
    // to fix rather than something broken.
    private readonly calendar: CalendarSurface = new UnavailableCalendar(),
    // M14. Scratch state again, like `draft`: what the app held back the last time it spoke a
    // summary rather than the whole thing, so an "and the rest?" follow-up has something to
    // answer from. One per app run, in memory only.
    private readonly speech: SpeechStore = new InMemorySpeechStore(),
    // M15/M16. The screen surface — the overlay, and the display lookup that feeds the
    // coordinate conversion. Same rule as every surface above: an unavailable default means a
    // tool can never reach a screen this install was not configured for.
    private readonly screen: ScreenSurface = new UnavailableScreen(),
    // M16. Reading a window's controls and asking a model which one was meant fail differently
    // and are fixed differently, so they are two parameters rather than one bundle — the same
    // split every surface pair above uses.
    private readonly elements: ElementSurface = new UnavailableElements(),
    private readonly chooser: ElementChooser = new UnavailableChooser(),
    // M16. The settle loop's delay, injected so it is a dependency rather than a wall-clock
    // fact. Tests pass one that resolves immediately.
    private readonly sleep: (ms: number) => Promise<void> = defaultSleep,
    // M17. Whether a chain is running, and where it has got to. Injected rather than owned
    // outright because the HOTKEY HANDLERS read it — main.ts hands the same instance to the
    // planner and to both guards, which is the only way a handler outside this class can know
    // that a `run()` is partway through a sequence. See core/chainState.ts.
    private readonly chain: ChainState = new InMemoryChainState(),
    // M22. Slack's channel list, in bot mode only — main.ts passes it when SLACK_BOT_TOKEN is set,
    // and nothing otherwise. Handed to tools as `channelDirectory` in both ToolDeps and
    // PrepareDeps, and ONLY when present: a planner built without it hands out neither key.
    private readonly channelDirectory?: ChannelDirectory,
    // M23. Where this run may have to wait — for a free slot, for the user to come back, for a
    // confirm nobody is there to answer. The default answers "go" to everything at once, which
    // is every milestone before M23. See core/jobs/gate.ts.
    private readonly gate: JobGate = OPEN_GATE,
    // M23. The app's job records, read-only, handed to tools as `jobs` — and only when present.
    private readonly jobs?: JobsReader,
    // M32. The clock the previous turn's age is judged by. Tests pass a fixed one.
    private readonly now: () => number = () => Date.now(),
    // M36 fix, moved out of the planner by M37b: what the clipboard held at the previous request,
    // app-wide. A planner per job (M23) must be handed the app's one (main/jobs/JobRunner.ts); the
    // default is this planner's own, which is right only for a planner that runs every request.
    private readonly clipboardMemory: ClipboardMemory = new ClipboardMemory(),
    // M43a. Web search. Same rule as every surface above: the default refuses, so a planner built
    // without one cannot search.
    private readonly webSearch: WebSearchSurface = new UnavailableWebSearch(),
    // M43c. Reading a selected file's text (src/main/files/readDocument.ts). Same rule: the default refuses.
    private readonly documents: DocumentReader = new UnavailableDocuments(),
    // M44b. What runs a task (core/task/engine.ts). Absent: a task the model starts is refused (TASK_NOT_AVAILABLE).
    private readonly tasks?: TaskSetup,
    // M44e. Why there is no task engine, when there is none (Pointing off, or not OpenAI). With it, `task` is still
    // offered, and a task the model starts is refused with this sentence and its "Set up" look. Absent with no
    // engine: `task` is not offered at all.
    private readonly taskOff?: TaskOff,
    // M47d. Her routines, for `createRoutine` alone.
    private readonly routines?: RoutineKeeper,
    // M47 part 2. Her inbox, read only. Same rule: the default refuses.
    private readonly inbox: InboxSurface = new UnavailableInbox(),
  ) {
    // M44d. Every row the planner writes goes through the tool's `loggedArgs` (core/loggedArgs.ts): a task's typed
    // text is kept as its length. Looked up by name in the registry and the task tools, at write time.
    this.log = withLoggedArgs(
      actionLog,
      (name) => this.registry.find((tool) => tool.name === name) ?? this.tasks?.tools.find((tool) => tool.name === name),
    );
  }

  private readonly log: ActionLog;
  // Whether a step of this run gave back somebody else's words (`Tool.strangersWords`).
  private strangersWords = false;

  // `captured` is what was on the clipboard, and whether an email was open, WHEN THE
  // INSTRUCTION WAS GIVEN (M23). A job passes it in, having taken it at submission; with
  // nothing passed it is taken here, now, which is the same moment for a caller that runs at
  // once — every caller before M23.
  async run(instruction: string, captured?: Captured): Promise<PlannerOutcome> {
    // 1. Capture context (see `captureContext`), unless the caller already did.
    this.planMs = 0;
    this.planCalls = 0;
    this.clipboardFlagged = false;
    this.strangersWords = false;
    const { context: taken, planning: told } = captured ?? (await captureContext(this.shell, this.gmail));
    // M36 fix (Sejal's H5b). With the screen off, a question about the screen goes without the
    // clipboard — to the model AND to every tool (core/screenQuestion.ts). The record says so.
    const unnamed = withoutClipboardForScreenOff(instruction, taken);
    const withheld =
      unnamed === taken ? told : { ...told, clipboardChars: 0, clipboardWithheld: true as const };
    // M44 F8. The name of the app in front (core/screen/frontApp.ts), never its window's title, so the model
    // knows Calculator is already open. Nothing is told when it cannot be had.
    const app = await this.frontAppName();
    const context = app === null ? unnamed : { ...unnamed, activeApp: app };
    const planning = { ...withheld, appNamed: app !== null };
    const outcome = await this.decide(instruction, context);
    return {
      ...outcome,
      planning: this.clipboardFlagged ? { ...planning, clipboardUnchanged: true as const } : planning,
      timing: { planMs: this.planMs, planCalls: this.planCalls },
      ...(this.strangersWords ? { strangersWords: true as const } : {}),
    };
  }

  // The planning call, timed (M37a). Every `chooseTool` goes through here, so the time counted is
  // exactly the time spent waiting on the planning model. A call that throws still counts.
  private async ask(...args: Parameters<LLMClient["chooseTool"]>): Promise<ToolChoice> {
    const started = this.now();
    try {
      return await this.llm.chooseTool(...args);
    } finally {
      this.planMs += this.now() - started;
      this.planCalls += 1;
    }
  }

  // The job gate's first question (M23): may this run start executing? Asked once, after the
  // model has answered and everything knowable about the plan is settled, and before any step.
  // Returns null to carry on. A status question (`Tool.statusOnly`, alone) never waits.
  private async admit(instruction: string, tools: readonly Tool[]): Promise<PlannerOutcome | null> {
    const only = tools.length === 1 ? tools[0] : undefined;
    const answer = await this.gate.admit({
      tools: tools.map((tool) => tool.name),
      statusOnly: only?.statusOnly === true,
    });
    if (answer === "go") return null;
    return await this.gateStopped(instruction, null, null, answer, true, CANCELLED_BEFORE_START);
  }

  // The gate said no: the user cancelled the job, or it waited past its limit. NOTHING RAN —
  // this is reached only from points before a handler is called. Logged like any other step
  // that did not happen, and reported like one.
  private async gateStopped(
    instruction: string,
    tool: string | null,
    args: ToolInput | null,
    answer: Exclude<GateAnswer, "go">,
    report: boolean,
    cancelledText: string = CANCELLED_BY_YOU,
  ): Promise<PlannerOutcome> {
    const status: ActionStatus = answer === "expired" ? "expired" : "cancelled";
    const result = answer === "expired" ? (this.gate.expiredText?.() ?? EXPIRED) : cancelledText;
    this.log.logAction({
      ts: new Date().toISOString(),
      instruction,
      tool,
      arguments: args,
      result,
      status,
    });
    if (report) {
      this.shell.showResult(result, lookForStatus(status));
      await this.say(toSpokenResult(result), result);
    }
    return { status, tool, result };
  }

  // M36 fix (Sejal's live H4). The context the model is asked with: `clipboardUnchanged` set
  // when there IS a previous turn being sent and the clipboard is exactly the text the previous
  // `decide()` had. Remembers this request's clipboard for the next one, every time, before any
  // outcome is known — an answer, a miss and a refusal all count as "the previous request".
  private clipboardFact(context: CapturedContext, previousTurn: ActionLogEntry | null): CapturedContext {
    const text = context.selectedText;
    const hash = text ? createHash("sha256").update(text).digest("hex") : null;
    const before = this.clipboardMemory.swap(hash);
    const unchanged = previousTurn !== null && hash !== null && hash === before;
    if (unchanged) this.clipboardFlagged = true;
    return unchanged ? { ...context, clipboardUnchanged: true } : context;
  }

  // Steps 2 onward: ask the model once, then dispose of what it proposed.
  private async decide(instruction: string, context: CapturedContext): Promise<PlannerOutcome> {
    // 2. LLM picks a tool (or declines). The previous turn — the planner's one turn of
    //    state — goes along too, so a bare correction ("no, I meant...") has something to
    //    resolve against instead of routing on the current instruction alone.
    //
    //    ONE KIND OF TURN IS LEFT OUT: a plan the pre-flight refused for an unknown reference
    //    (core/chain.ts, `isUnknownReferenceRefusal`). Its words — "teach me with: remember the
    //    bugs channel is…" — made the model answer the NEXT instruction with a question of its
    //    own in prose instead of a plan, so the user was shown something that looked like a
    //    question and was not one. The row stays in the log; it is only not handed to the model.
    //    Nothing is substituted for it: the turn before would be a staler context still.
    //
    //    The same for a create refused because nothing read what the user pointed at
    //    (`isUnreadContentRefusal`): its "open the email or copy the text, then ask again" is an
    //    instruction to the user, and shown to the model it is the same kind of text that M21
    //    found turning the next answer into prose. And for a plan refused for a blank nothing
    //    fills (`isUnfilledBlankRefusal`, M28), whose "copy the text you mean" is the same kind,
    //    and for a step nobody asked for before a create (`isUnaskedStepRefusal`, M30), and for a
    //    create that dropped a requested send (`isDroppedSendRefusal`, M31).
    //
    //    And a turn older than PREVIOUS_TURN_MAX_AGE_MS (M32), whatever it was. At the cutoff it
    //    is still sent; a moment past it, not. A timestamp that cannot be read is judged as before.
    //
    //    M36. And up to two turns before it, for follow-up questions (core/recentTurns.ts): only
    //    when there is a previous turn, under the same age limit and the same exclusions.
    //
    //    M38b: the choice is `followUpTurns`, which the island's history thread also calls to
    //    mark the turns a follow-up can use, so what it shows is what this sends.
    const { previous: previousTurn, earlier: earlierTurns } = followUpTurns(
      withoutStrangersWords(this.log.getRecent(EARLIER_TURNS_FETCH), (name) => this.registry.some((tool) => tool.name === name && tool.strangersWords === true)),
      this.now(),
      PREVIOUS_TURN_MAX_AGE_MS,
      withheldFromFollowUps,
    );
    // M36 fix. Whether the clipboard is the very text the previous request had, as a fact for
    // the MODEL only: `asked` goes to the two planning calls below, and every tool, `prepare`
    // and gate keeps `context` exactly as captured.
    const asked = this.clipboardFact(context, previousTurn);
    // A request code can tell by itself (`pick`) needs no planning call. It is disposed of like any other answer.
    const picked = await this.pick(instruction);
    if (picked !== null) return { ...(await this.dispose(instruction, picked.choice, context, false)), picked: picked.why };
    let choice = await this.ask(
      instruction,
      asked,
      this.menu(),
      previousTurn,
      // No label: the first call is "planning" by default, and the usage log tells it from the
      // retry by the label's absence (tests/llmUsage.test.ts).
      undefined,
      earlierTurns,
    );

    // M47 part 2, F3 (core/routines/request.ts, `isForLater`): she gave a day and a time first, and the model would do it now. Asked
    // once more, and still not saved for later, it isn't done at all. Before the retry below, so the model is asked twice at most.
    if (this.routines !== undefined && isForLater(instruction) && !this.savesForLater(choice)) {
      choice = await this.ask(`${instruction}\n\n${FOR_LATER}`, asked, this.menu(), previousTurn, "retry", earlierTurns);
      if (choice.kind !== "incomplete" && !this.savesForLater(choice)) {
        const sent = choice.kind === "tool" ? choice.name : choice.kind;
        return { ...(await this.refuseLone(instruction, sent, NOT_NOW)), askedForLater: true };
      }
      return { ...(await this.dispose(instruction, choice as Exclude<ToolChoice, { kind: "multiple" }>, context, false)), askedForLater: true };
    }

    // 2a. SEVERAL TOOL CALLS AT ONCE instead of one tool or one plan. Asked ONCE more, with a
    //     fixed sentence from code appended (core/llm/toolChoice.ts) — and only for this: a
    //     single tool, a plan, a decline and a truncation are all taken as they come.
    //
    //     Nothing has run and the model has been shown no result, so this is still one accepted
    //     answer decided before step 1. Whatever comes back is an ordinary answer and goes down
    //     the ordinary path below: a plan meets the same validation as any plan. A second
    //     multi-call answer is refused, by name, and never truncated to its first call.
    //
    //     The provider's parallel wrapper (`multi_tool_use.parallel`) is the same case in another
    //     shape — a lone call by that name, or a plan with a step by that name — and is turned
    //     into it here, after EACH ask, so it is retried and refused like any multi-call answer.
    //     Never unwrapped, and never through `logMiss`: it is not a tool anyone could build.
    const menu = this.menuNames();
    const wrapped = parallelWrapperCalls(choice);
    if (wrapped !== null) choice = { kind: "multiple", tools: wrapped };
    if (choice.kind === "multiple") {
      choice = await this.ask(
        withPlanRetry(instruction),
        asked,
        this.menu(),
        previousTurn,
        "retry",
        earlierTurns,
      );
      const wrappedAgain = parallelWrapperCalls(choice);
      if (wrappedAgain !== null) choice = { kind: "multiple", tools: wrappedAgain };
      if (choice.kind === "multiple") {
        // The wrapper BOTH times means the model was packing actions into one "step" to fit
        // the step cap, so the user is told the thing they can act on — say fewer at once —
        // not that something was decided twice (live, gpt-5-mini low: 2 trials of 3). A
        // genuine multi-call answer, either time, keeps the multi-call wording.
        const packing = wrapped !== null && wrappedAgain !== null;
        return await this.refuseMultiple(instruction, choice.tools, packing ? OVER_STEP_CAP : MULTIPLE_TOOL_CALLS);
      }
    }
    // The answer plainly isn't what she asked for (core/askedAct.ts): asked once more, unless it already was, just above.
    const again = wrapped === null && this.planCalls === 1 ? askAgain(instruction, choice, this.registry, (name) => canonicalToolName(name, menu), () => channelKnowledge(this.memory)) : null;
    if (again !== null) {
      choice = await this.ask(`${instruction}\n\n${again.sentence}`, asked, this.menu(), previousTurn, "retry", earlierTurns);
      if (choice.kind === "multiple") return await this.refuseMultiple(instruction, choice.tools, MULTIPLE_TOOL_CALLS);
    }

    const outcome = { ...(await this.dispose(instruction, choice, context, wrapped !== null)), ...(again === null ? {} : { askedAgain: again.why }) };
    // M30, for the `[main]` line only: where each create's description came from — the clipboard
    // as it is, something else, or an earlier step (core/chain.ts, `createDescriptions`). Judged on
    // the answer as sent, whatever then became of it, so a refused plan is described too.
    const sent: readonly PlannedStep[] =
      choice.kind === "plan"
        ? choice.steps
        : choice.kind === "tool"
          ? [{ tool: choice.name, arguments: choice.input, describe: "" }]
          : [];
    const descriptions = createDescriptions(
      sent.map((step) => ({ ...step, tool: canonicalToolName(step.tool, menu) })),
      this.registry,
      context.selectedText,
    );
    return descriptions.length === 0 ? outcome : { ...outcome, descriptions };
  }

  // The tool a request can only mean, read from her words alone. Which tool, and nothing after that: its checks, its dialog and its refusals are the
  // same as when a model picks it. Null for every other request, which the model plans.
  private async pick(instruction: string): Promise<{ why: string; choice: Exclude<ToolChoice, { kind: "multiple" }> } | null> {
    if (isForLater(instruction)) return null;
    const plain = await plainRequest(instruction, this.registry, () => this.frontKind());
    if (plain !== null) return { why: "a plain request", choice: { kind: "tool", name: plain.tool, input: plain.input } };
    const fact = this.registry.some((tool) => tool.name === REMEMBER) ? this.factToChange(instruction) : null;
    return fact === null ? null : { why: "a fact to change", choice: { kind: "tool", name: REMEMBER, input: fact } };
  }

  // A memory that can't be read leaves it to the model, and `remember` says what is wrong.
  private factToChange(instruction: string): ToolInput | null {
    try {
      return factToChange(instruction, this.memory);
    } catch {
      return null;
    }
  }

  // A plan too, when a routine is in it: `runChain` keeps that step alone.
  private savesForLater(choice: ToolChoice): boolean {
    const names = choice.kind === "tool" ? [choice.name] : choice.kind === "plan" ? choice.steps.map((step) => step.tool) : [];
    const menu = this.menuNames();
    const all = names.map((name) => canonicalToolName(name, menu));
    return all.includes(CREATE_ROUTINE) || (all.length === 1 && FOR_LATER_TOOLS.includes(all[0]!));
  }

  // Step 3 onward: dispose of the one answer that came back — a decline, a plan or a lone call.
  private async dispose(
    instruction: string,
    choice: Exclude<ToolChoice, { kind: "multiple" }>,
    context: CapturedContext,
    afterWrapperRetry: boolean,
  ): Promise<PlannerOutcome> {
    // 3. Registry check — declined or hallucinated tool → graceful refusal + log a miss.
    //    A TRUNCATED response is handled separately: the model never decided anything, so
    //    calling it "no tool for that" would be a lie about what happened.
    if (choice.kind === "incomplete") {
      return await this.refuseIncomplete(instruction, choice.reason);
    }
    // M36. The model answered in words, with no tool. Non-empty words are an ANSWER — a
    //     question about the screen, a fact, an explanation — shown and spoken as the result.
    //     Empty is still the fixed refusal: nothing was decided.
    if (choice.kind === "none") {
      // M43b, F7 (core/pageRequest.ts): the words asked about the page in front, and the model answered
      // from the picture of it (or said nothing). Read the page instead, with the user's words as the ask.
      // M43c: or about the selected file, and the window in front decides which reader.
      const reader =
        asksAboutThePage(instruction) || asksAboutAFile(instruction)
          ? readerInsteadOfAnswer(instruction, await this.frontKind(), this.registry)
          : null;
      if (reader !== null) {
        const ran = await this.runStep(instruction, reader, { ask: instruction }, context, SINGLE);
        return { ...ran, pageAsked: true };
      }
      // M45 F6: words, for an act on the page in front, or for a paste.
      const instead = this.tasks === undefined || !mayBeATask(instruction) ? null : taskInsteadOf(instruction, null, await this.frontKind());
      if (instead !== null) return await this.runInstead(instruction, instead, context);
      const text = choice.text?.trim() ?? "";
      return text.length > 0 ? await this.answer(instruction, text) : await this.refuse(instruction);
    }
    // 3a. A chained plan (M17). Its own branch, and everything below step 3 is shared with it:
    //     `runChain` calls the SAME `runStep` this path does, once per step, so a step inside a
    //     chain goes through memory resolution, validation, tier resolution and both gates in
    //     exactly the order a lone instruction does. There is deliberately no second
    //     implementation of the gate for chains to drift away from.
    if (choice.kind === "plan") {
      // "Send the reply", and nothing else: the reply that is there goes, and no step writes a new one over it first
      // (core/messageWords.ts). Its dialog shows the whole of it.
      const names = choice.steps.map((step) => canonicalToolName(step.tool, this.menuNames()));
      if (names.length > 1 && names.at(-1) === SEND_REPLY && names.slice(0, -1).every((name) => WRITES_REPLY.includes(name)) && onlySendsTheReply(instruction)) {
        return { ...(await this.dispose(instruction, { kind: "tool", name: SEND_REPLY, input: {} }, context, false)), onlySent: true };
      }
      // After a wrapper retry the model had packed several actions into one "step", and its new
      // plan may have quietly left one out to fit — so the preview says how many it planned.
      return await this.runChain(instruction, choice.steps, context, afterWrapperRetry);
    }
    // 3b. A task (M44b): the bounded loop, every step through `runStep` (`startTask`).
    if (choice.kind === "task") return await this.startTask(instruction, choice.goal, choice.mode, context);
    // The name is canonicalised first (M19, core/chain.ts): a model that wrote the provider's
    // own "functions." prefix in front of a real menu name meant that tool. The result is still
    // looked up by EXACT match, so anything that is not on this run's menu is refused as before
    // — and the refusal carries what the model actually sent, for the console.
    const chosen = canonicalToolName(choice.name, this.menuNames());
    const found = this.registry.find((t) => t.name === chosen);
    if (!found) {
      return { ...(await this.refuse(instruction)), proposed: { tool: choice.name } };
    }
    // M43a follow-up (F5, core/linkRequest.ts): the words asked for a link and the model chose to open
    // the site. Run giveLink instead, with the same arguments: it shows the link and opens nothing.
    // First, so every check below judges the tool that will actually run.
    const instead = linkInsteadOfOpen(instruction, found, this.registry);
    // The M45 rules that run a task in place of the model's pick (core/webRequest.ts). Before every check below, as the
    // link rule is.
    const front = await this.frontKindFor(found.name);
    const asTask = await this.taskInstead(instruction, found.name, front);
    if (asTask !== null) return await this.runInstead(instruction, asTask, context);
    // M43c (core/pageRequest.ts): a reader the model chose, swapped for the one the window in front needs.
    const swapped = isReader(found.name) ? readerForWindow(found.name, front, this.registry) : null;
    // M45 eval, R3: "summarize this page" planned as summarize (the clipboard), with a browser in front, reads the page.
    const pageReader = readerInsteadOfSummary(instruction, found.name, front, this.registry);
    const translated = pageReader === null ? this.translateInstead(instruction, found.name) : null;
    const tool = pageReader ?? swapped ?? instead ?? translated?.tool ?? found;
    const input = pageReader !== null ? { ask: instruction } : (translated?.input ?? this.putRight(tool, choice.input, instruction));
    const name = tool.name;
    // F6 (core/linkRequest.ts): a link to the user's own page is never given, whatever the model guessed.
    if (givesOwnLink(instruction, name)) return await this.refuseLone(instruction, choice.name, OWN_LINK_NOT_GIVEN);

    // A feature that is not set up (M35, core/chain.ts `checkNotSetUp`). First, before every other
    // check below and before anything is asked, prepared or run.
    const lone = [{ tool: name, arguments: input, describe: "" }];
    const setUp = checkNotSetUp(lone, this.registry);
    if (!setUp.ok) return await this.refuseLone(instruction, choice.name, setUp.reason, notSetUpLook(setUp));

    // A lone create carrying only a made-up title when the user pointed at something (core/
    // chain.ts, `checkUnreadContent`), or any lone call with a blank nothing fills
    // (`checkUnfilledBlanks`, M28). Before anything is asked or admitted — and after the
    // multi-call retry above, so they judge whichever answer came back.
    const blanks = checkUnfilledBlanks(instruction, context, lone);
    if (!blanks.ok) return await this.refuseLone(instruction, choice.name, blanks.reason);
    const unread = checkUnreadContent(instruction, context, lone, this.registry);
    if (!unread.ok) return await this.refuseLone(instruction, choice.name, unread.reason);
    // A lone create when the instruction also asked for a send (core/chain.ts, `checkDroppedSends`,
    // M31). Every drop on record came this way.
    const dropped = checkDroppedSends(instruction, lone, this.registry, channelKnowledge(this.memory));
    if (!dropped.ok) return await this.refuseLone(instruction, choice.name, dropped.reason);
    // A question about the screen planned as a clipboard rewrite (core/screenQuestion.ts, M36 fix).
    if (rewritesForAScreenQuestion(instruction, context, tool)) {
      return await this.refuseLone(instruction, choice.name, SCREEN_QUESTION_NOT_REWRITE);
    }

    const asked = await this.askBeforeLoneCall(instruction, tool, input);
    if (asked !== null) return asked;
    const stopped = await this.admit(instruction, [tool]);
    if (stopped !== null) return stopped;
    const ran = await this.runLone(instruction, tool, input, context, front);
    if (pageReader !== null) return { ...ran, summaryRead: true };
    if (swapped !== null) return { ...ran, readerSwapped: true };
    if (translated !== null) return { ...ran, translateAsked: true };
    return instead === null ? ran : { ...ran, linkAsked: true };
  }

  // The tool's own correction of its arguments (`Tool.putRight`), or the arguments as they are.
  private putRight(tool: Tool, input: ToolInput, instruction: string): ToolInput {
    return tool.putRight === undefined ? input : tool.putRight(input, { instruction, memory: { resolve: (reference) => this.memory.resolve(reference) } });
  }

  // "Translate what I copied into French" planned as a summary of it (core/translateRequest.ts): the tool that translates, in that language.
  private translateInstead(instruction: string, chosen: string): { tool: Tool; input: ToolInput } | null {
    if (chosen !== CLIPBOARD_SUMMARIZER) return null;
    const language = translatesInto(instruction);
    const tool = this.registry.find((candidate) => candidate.name === TRANSLATE_TOOL);
    return language === null || tool === undefined ? null : { tool, input: { tone: language } };
  }

  // The window in front, asked only for the tools a rule needs it for (a read of the window costs a round trip).
  private async frontKindFor(chosen: string): Promise<FrontKind> {
    const asked = [WEB_SEARCHER, CLIPBOARD_SUMMARIZER, ...(this.tasks === undefined ? [] : [OPENER, POINTER])];
    return isReader(chosen) || asked.includes(chosen) ? await this.frontKind() : "other";
  }

  // The M45 rules (core/webRequest.ts): which turns the model's pick into a task, if any. Only when a task can really run
  // here (`tasks`), never the not-set-up stub (`taskOff`): then the model's pick stands.
  private async taskInstead(instruction: string, chosen: string, front: FrontKind): Promise<{ why: TaskInstead; mode: "show" | "do" } | null> {
    const setup = this.tasks;
    if (setup === undefined) return null;
    const instead = taskInsteadOf(instruction, chosen, front);
    if (instead !== null || !needsSite(instruction, chosen, front)) return instead;
    // F14. A page that can't be looked at is searched for on the web, as before.
    const site = await setup.facts().then((facts) => facts.site, () => undefined);
    return searchStaysOn(instruction, site) ? { why: "site", mode: "do" } : null;
  }

  private async runInstead(instruction: string, instead: { why: TaskInstead; mode: "show" | "do" }, context: CapturedContext): Promise<PlannerOutcome> {
    return { ...(await this.startTask(instruction, instruction, instead.mode, context)), taskInstead: instead.why };
  }

  // A lone call. M45 F6: when it refuses and her words ask for an act on the page in front, a task tries it instead of the
  // refusal being shown. Nothing has happened by then: both of these tools refuse before they open or draw anything.
  private async runLone(instruction: string, tool: Tool, input: ToolInput, context: CapturedContext, front: FrontKind): Promise<PlannerOutcome> {
    if (this.tasks === undefined || !actsAfterRefusal(instruction, tool.name, front)) {
      return await this.runStep(instruction, tool, input, context, SINGLE);
    }
    const ran = await this.runStep(instruction, tool, input, context, { ...SINGLE, report: false });
    if (ran.status === "refused") return await this.runInstead(instruction, { why: "refused", mode: "do" }, context);
    if (ran.status === "error" && ran.result !== null) {
      this.shell.showResult(ran.result, lookForStatus("error"));
      await this.say(toSpokenResult(ran.result), ran.result);
    }
    return ran;
  }

  // M44e. What the planning model is offered: the registry's tools, and `task` when this app can run one or can say
  // why it can't (TaskOff). Never a plan step: `validatePlan` checks steps against the registry alone.
  private menu(): ToolSchema[] {
    const tools = toToolSchemas(this.registry);
    return this.tasks !== undefined || this.taskOff !== undefined ? [...tools, TASK_TOOL] : tools;
  }

  // M44b. A task: decide its mode in code, take the one-task lock, ask the job gate, then run the bounded loop
  // (core/task/engine.ts). Each step is `runStep`, as a chain's is: labelled "Step N: ", its result shown and not
  // spoken, a failure reported once at the end. Only the start, a confirm and the end are spoken (her answer).
  private async startTask(
    instruction: string,
    goal: string,
    requested: "show" | "do",
    context: CapturedContext,
  ): Promise<PlannerOutcome> {
    // M45 F12. Before anything is said or a browser's bar comes up.
    const words = wordsOf(instruction);
    if (asksForAKeyNeverPressed(words.slice(pastFillers(words)))) return await this.refuseLone(instruction, "task", KEY_NOT_PRESSED);
    const setup = this.tasks;
    if (setup === undefined) {
      const off = this.taskOff;
      if (off === undefined) return await this.refuseLone(instruction, "task", TASK_NOT_AVAILABLE);
      return await this.refuseLone(instruction, "task", off.sentence, notSetUpLook({ features: off.feature === undefined ? [] : [off.feature] }));
    }
    const facts = await setup.facts();
    const decided = decideMode(requested, instruction, facts);
    if (decided.kind === "refuse") {
      return decided.setUp
        ? await this.refuseLone(instruction, "task", decided.sentence, notSetUpLook({ features: ["pointing"] }))
        : await this.refuseLone(instruction, "task", decided.sentence);
    }
    if (!setup.lock.tryAcquire()) return await this.refuseLone(instruction, "task", ONE_TASK_AT_A_TIME);
    try {
      const admitted = await this.gate.admit({ tools: ["task"], statusOnly: false });
      if (admitted !== "go") return await this.gateStopped(instruction, null, null, admitted, true, CANCELLED_BEFORE_START);

      const started = startSentence(decided.mode, decided.note);
      await this.shell.executeAction({ kind: "notify", payload: started });
      await this.say(toSpokenNarration(started), started);

      // M44e. From here the task lives in the jobs notch (JobGate.holdForTask), and is released before its end is
      // shown, so the end comes back to the island.
      this.gate.holdForTask?.(true);
      let end: TaskEnd;
      try {
        end = await runTask({
        instruction,
        goal,
        mode: decided.mode,
        tab: facts.tab,
        setup,
        gate: this.gate,
        now: this.now,
        runStep: (tool, input, step) =>
          this.runStep(instruction, tool, input, context, {
            label: `Step ${step.index}: `,
            spokenLabel: "",
            speak: false,
            report: false,
            chained: true,
            index: step.index,
            total: (setup.limits ?? { steps: 15 }).steps,
            gate: step.gate,
            task: step.task,
          }),
        });
      } finally {
        this.gate.holdForTask?.(false);
      }
      return await this.endTask(instruction, decided.mode, end, setup);
    } finally {
      setup.lock.release();
    }
  }

  // The task's end, shown and spoken once, and one log row for the task as a whole (its steps have their own).
  private async endTask(instruction: string, mode: "show" | "do", end: TaskEnd, setup: TaskSetup): Promise<PlannerOutcome> {
    const result = endSentence(end, setup.limits);
    const status: ActionStatus =
      end.kind === "done" || (end.kind === "closed" && end.asked)
        ? "ok"
        : end.kind === "stopped" || end.kind === "declined"
          ? "cancelled"
          : end.kind === "expired" || end.kind === "no-press"
            ? "expired"
            : end.kind === "failed"
              ? "error"
              : "refused";
    this.log.logAction({
      ts: new Date().toISOString(),
      instruction,
      tool: "task",
      arguments: { mode, steps: end.steps },
      result,
      status,
    });
    this.shell.showResult(result, end.kind === "done" ? lookForStatus("answered") : lookForStatus(status));
    await this.say(toSpokenResult(result), result);
    return { status, tool: "task", result };
  }

  // M43c part 2. The file picked in the open-file dialog that readFile's "Choose a file…" button opened (main,
  // src/main/chooseFile.ts), answered against the words of the request that offered it. No model plans this:
  // readFile runs as a lone step through runStep, so the job gate, the log row and the result are a lone
  // call's. The path is judged by the same rules as a selection (`elements.fileAt`), from the disk.
  async readChosenFile(instruction: string, path: string, captured?: Captured): Promise<PlannerOutcome> {
    const reader = this.registry.find((tool) => tool.name === FILE_READER);
    if (reader === undefined) return await this.refuse(instruction);
    const lone = [{ tool: reader.name, arguments: { ask: instruction }, describe: "" }];
    const setUp = checkNotSetUp(lone, this.registry);
    if (!setUp.ok) return await this.refuseLone(instruction, reader.name, setUp.reason, notSetUpLook(setUp));
    const { context } = captured ?? (await captureContext(this.shell, this.gmail));
    const ran = await this.runStep(instruction, reader, { ask: instruction }, context, { ...SINGLE, chosenFile: path });
    return { ...ran, fileChosen: true };
  }

  // M43c. The kind of the window snapshotted at the hotkey; "other" when it cannot be read (no reader, a
  // host failure): the rule then leaves the model's choice alone.
  // M44 F8. Null when the reader has no window, fails or reports something that is not a plain name.
  private async frontAppName(): Promise<string | null> {
    try {
      return frontAppName(await this.elements.frontApp());
    } catch {
      return null;
    }
  }

  private async frontKind(): Promise<FrontKind> {
    try {
      return await this.elements.frontKind();
    } catch {
      return "other";
    }
  }

  // Two of the keeper's three functions, bound, so a `prepare` holds nothing that saves.
  private routineCheck(): Pick<PrepareDeps, "routines"> {
    const { routines } = this;
    if (routines === undefined) return {};
    return { routines: { now: () => routines.now(), noRoom: (...asked) => routines.noRoom(...asked), check: (what) => routines.check(what) } };
  }

  private menuNames(): string[] {
    return this.registry.map((tool) => tool.name);
  }

  // A LONE call naming a reference nobody has taught the app (M22 prompt 7). If the tool says this
  // reference is worth asking about on a lone call too (`askWhenAlone` — `sendMessage` in bot mode
  // only), it is settled exactly as a chain's would be: the same lookup, question, check before
  // anything is saved, "Saved:" line and budget — `settleReferences`, on a plan of one step.
  //
  // Returns null to carry on into `runStep`, which is also what happens when the question goes
  // unanswered: the tool then refuses in its own words, as it always did. Returns an outcome only
  // when settling REFUSED for a reason of its own (Slack could not be asked), shown as this tool's
  // refusal. A tool that does not opt in, and every lone call with nothing unknown, costs nothing.
  private async askBeforeLoneCall(
    instruction: string,
    tool: Tool,
    input: ToolInput,
  ): Promise<PlannerOutcome | null> {
    const questions = tool.askForReference;
    if (questions === undefined) return null;
    const steps: PlannedStep[] = [{ tool: tool.name, arguments: input, describe: "" }];
    const check = preflightReferences(steps, this.registry, this.memory);
    if (check.ok || check.unknown === undefined) return null;

    const deps: StepCheckDeps = {
      memory: this.memory,
      senderMode: this.sender.mode,
      ...(this.channelDirectory === undefined ? {} : { channelDirectory: this.channelDirectory }),
    };
    if (questions[check.unknown.key]?.askWhenAlone?.(deps) !== true) return null;

    const settled = await this.settleReferences(steps);
    if (settled.ok || settled.unknown !== undefined) return null;
    return await this.refuseUserFixable(instruction, tool.name, input, settled.reason);
  }

  // ONE step: everything from memory resolution to the recorded outcome. Extracted at M17 so a
  // chain runs the identical code a single instruction does — see `runChain`.
  //
  // `step` says where this call sits. `SINGLE` is the shape every milestone before M17 had, and
  // it must stay behaviourally identical: no prefix, the result is spoken, and a failure is
  // shown and said here. Inside a chain the reporting moves out to `runChain`, which has to
  // compose one message about the whole plan rather than emitting two about the same event.
  private async runStep(
    instruction: string,
    tool: Tool,
    proposed: ToolInput,
    context: CapturedContext,
    step: StepPosition,
  ): Promise<PlannerOutcome> {
    // M23. Tell the job gate where execution has got to — and, for a tool that needs the user
    // present (`background: "foreground-only"`), wait here if they have walked away. Before
    // anything else in the step, so a step that is not going to run reads nothing, formats
    // nothing and describes nothing. Declarative, like the tier: the planner reads a property
    // and never knows which tool it is holding back.
    const gate = step.gate ?? this.gate;
    const entered = await gate.enterStep({
      tool: tool.name,
      index: step.index,
      total: step.total,
      foregroundOnly: tool.background === "foreground-only",
      ...(step.task === undefined ? {} : { openEnded: true }),
    });
    if (entered !== "go") {
      // M39d. Before the tier is known (nothing is prepared yet), so only the tool's own label
      // can say it is a send or a create: a lone one says nothing went out.
      const wording = cancelledWording({ chained: step.chained, confirmLabel: tool.confirmLabel, confirmGated: false });
      return await this.gateStopped(instruction, tool.name, proposed, entered, step.report, wording);
    }
    if (tool.strangersWords === true) this.strangersWords = true;
    try {
      return await this.runEnteredStep(instruction, tool, proposed, context, step);
    } finally {
      // In the finally: a step that threw must not leave its job holding the foreground.
      gate.leaveStep();
    }
  }

  private async runEnteredStep(
    instruction: string,
    tool: Tool,
    proposed: ToolInput,
    context: CapturedContext,
    step: StepPosition,
  ): Promise<PlannerOutcome> {
    // 4. Resolve vague argument references via memory — unless the tool declares its args are
    //    literals to store rather than references to look up (memory-writing tools). Declarative,
    //    like the risk gates below: the planner reads a property, it never knows the tool.
    //    A tool that declares `referenceArgs` has only those resolved: resolution inspects
    //    values, and cannot otherwise tell a destination from the message being sent to it.
    const resolved: ToolInput =
      tool.resolvesReferences === false
        ? proposed
        : tool.referenceArgs === undefined
          ? await this.memory.resolveArgs(proposed)
          : { ...proposed, ...(await this.memory.resolveArgs(pick(proposed, tool.referenceArgs))) };

    // 5. Validate — required args present and concrete (generic; no tool-specific logic).
    const missing = missingRequired(tool, resolved);
    if (missing.length > 0) {
      return await this.fail(
        instruction,
        tool.name,
        resolved,
        `Missing required information: ${missing.join(", ")}.`,
        step.report,
      );
    }

    // The dependency bundle every gate and the handler share. Built HERE, before the gates,
    // because a GUI action's concrete facts — who this reply would actually go to, what is in
    // the box right now — live in the app being acted on, not in the arguments the model
    // proposed. A confirm dialog that could not read them would be describing a guess.
    // `tier: null` here is not a placeholder — it is the truth for the one caller that sees it.
    // A `RiskPolicy` resolver is what DECIDES the tier, so it necessarily runs before there is
    // one, and must not be able to read a stale answer while deciding.
    const classifying: ToolDeps = {
      context,
      instruction,
      llm: this.llm,
      shell: this.shell,
      memory: this.memory,
      sender: this.sender,
      gmail: this.gmail,
      notion: this.notion,
      draft: this.draft,
      calendar: this.calendar,
      inbox: this.inbox,
      speech: this.speech,
      screen: this.screen,
      elements: this.elements,
      chooser: this.chooser,
      webSearch: this.webSearch,
      documents: this.documents,
      sleep: this.sleep,
      tier: null,
      chained: step.chained,
      ...(step.chosenFile === undefined ? {} : { chosenFile: step.chosenFile }),
      ...(step.task === undefined ? {} : { task: step.task }),
      ...(this.channelDirectory === undefined ? {} : { channelDirectory: this.channelDirectory }),
      ...(this.jobs === undefined ? {} : { jobs: this.jobs }),
      ...(this.routines === undefined ? {} : { routines: this.routines }),
    };

    // 5a. Let the tool settle what this call will actually do (M21, `Tool.prepare`).
    //
    //     BEFORE the tier and both gates, and its answer REPLACES the arguments for everything
    //     after it. That is the point: the tier, the narration, the confirm dialog, the handler
    //     and the log row all see the same, final arguments — so a dialog cannot describe one
    //     thing and a handler do another. Found live: `sendMessage`'s dialog previewed the rough
    //     notes, and the formatter ran after Send was pressed and posted its own question.
    //
    //     Generic, like every other step here: the planner calls a property and never knows
    //     which tool it belongs to. A throw ends the call before any gate: a `UserFixableError`
    //     as a refusal in the tool's own words, anything else as an error.
    //
    //     NOTHING HAS BEEN APPROVED YET, so it is handed `PrepareDeps` and not the bundle above:
    //     the context, the model, and a memory that can only be read. Built here, key by key,
    //     rather than passed as a narrower VIEW of `classifying` — a type alone would let a tool
    //     reach the sender through a cast. With this object there is no sender to reach.
    // A lone call whose answer is spoken says a few words while it works, and starts saying its answer while it is being written (core/earlySpeech.ts).
    const aloud = step.speak && !step.chained;
    const { saysWhile } = tool;
    const working =
      !aloud || saysWhile === undefined
        ? undefined
        : async (): Promise<void> => {
            await this.shell.executeAction({ kind: "notify", payload: saysWhile });
            await this.say(toSpokenNarration(saysWhile), saysWhile);
          };
    const early =
      aloud && tool.spokenAsWritten === true && tool.speakResult === undefined
        ? new EarlySpeech((text, shown) => this.shell.executeAction({ kind: "speak", payload: text, shown }))
        : null;
    let spokeAt: number | null = null;

    let args: ToolInput = resolved;
    if (tool.prepare) {
      const preparing: PrepareDeps = {
        context,
        instruction,
        llm: this.llm,
        // Two reads and no write, built key by key so there is nothing else to reach (M34 added
        // `query`, for `remember`'s first-write check).
        memory: {
          resolve: (reference) => this.memory.resolve(reference),
          query: (subjectLike) => this.memory.query(subjectLike),
        },
        chained: step.chained,
        // A lookup and nothing more (see PrepareDeps). Absent outside bot mode, so this object's
        // keys are exactly what they were for every install without a bot token.
        ...(this.channelDirectory === undefined ? {} : { channelDirectory: this.channelDirectory }),
        // M33. The sender's mode, and only when it is "bot": absent, these keys are unchanged.
        ...(this.sender.mode === "bot" ? { senderMode: "bot" as const } : {}),
        ...this.routineCheck(),
        ...(working === undefined ? {} : { working }),
      };
      try {
        args = await tool.prepare(resolved, preparing);
      } catch (error) {
        return await this.failOrRefuse(instruction, tool.name, resolved, error, step.report);
      }
    }

    // 6. What does THIS call cost? Through M12 the answer was a constant the tool carried, and
    //    the two gates below each read it straight off `tool.risk`. M13 made the tier able to
    //    depend on the arguments (a calendar event with guests emails them; the same event
    //    without guests touches nobody), so it is worked out here instead — after memory
    //    resolution and validation, and with `deps`, because a resolver may have to READ the
    //    world to classify the action (moveEvent has to look up whether the event it would move
    //    has guests). Same rule as the two gates it feeds: SAFE work only.
    //
    //    Resolved ONCE and reused by both gates on purpose. Asking twice would let the two
    //    answers disagree — narrating an action and then not confirming it — which is a hole in
    //    the gate rather than a slow path. A resolver that fails escalates rather than
    //    de-escalates; see resolveRisk in core/risk.ts.
    let tier = await resolveRisk(tool.risk, args, classifying);

    // 6-bis. (M23) A call that needs a confirm asks the job gate first. With the user present
    //    it answers at once and nothing here changes. In a job they have walked away from, THIS
    //    is where it waits — possibly for half an hour — to be resumed from the pill, and it is
    //    deliberately BEFORE the confirm summary is built: a summary reads the world, and one
    //    built now would be shown as fact long after it stopped being one.
    //
    //    After a wait the tier is worked out AGAIN, and the stricter of the two answers stands.
    //    The world may have moved (a guest added to the event); it may not talk the planner out
    //    of a confirm the user has just been brought back to give.
    if (needsConfirm(tier)) {
      const permitted = await (step.gate ?? this.gate).beforeConfirm();
      if (permitted.answer !== "go") {
        // M39d. Cancelled while it waited for the user's OK (the jobs notch's ×): no handler has
        // started, so a lone send says "Nothing was sent." (core/jobs/messages.ts).
        const wording = cancelledWording({ chained: step.chained, confirmLabel: tool.confirmLabel, confirmGated: true });
        return await this.gateStopped(instruction, tool.name, args, permitted.answer, step.report, wording);
      }
      if (permitted.waited) {
        tier = highestTier([tier, await resolveRisk(tool.risk, args, classifying)]);
      }
    }

    // Everything downstream of the decision is told what it was. A handler whose tier was
    // decided by reading the world needs this to notice the world moving under it between the
    // classification and the act.
    const deps: ToolDeps = {
      ...classifying,
      tier,
      ...(working === undefined ? {} : { working }),
      ...(early === null
        ? {}
        : {
            onText: (soFar: string): void => {
              early.hear(soFar);
              if (early.started) spokeAt ??= this.now();
            },
          }),
    };

    // 6a. Narration gate — a `caution` tool runs on its own, but must SAY what it is about to
    //     do first (core/risk.ts). Before M10 nothing needed this, because nothing acted inside
    //     another app; opening someone's reply box has no undo, so the announcement is the
    //     protection. It goes out through the `notify` action the OSShell contract has always
    //     had, which is why narration needed no change to that contract.
    //
    //     M11 widened `narrate` to `(args, deps) => string | Promise<string>` — the same
    //     evolution `confirmSummary` underwent in M10, and for the identical reason: a GUI
    //     action's concrete facts (which Notion page this would write to) live in the app
    //     being acted on, not in the model's arguments. Same failure handling as the confirm
    //     gate below: if the tool cannot even say what it is about to do, nothing runs.
    if (needsNarration(tier) && tool.narrate) {
      let narration: string;
      try {
        narration = await tool.narrate(args, deps);
      } catch (error) {
        return await this.failOrRefuse(instruction, tool.name, args, error, step.report);
      }
      // Prefixed inside a chain ("Step 2 of 3: "). The status line is a single slot, so without
      // it the plan preview is replaced by a narration with no indication of where in the plan
      // it belongs — and a chain's whole premise is that the user can follow along.
      const announced = `${step.label}${narration}`;
      // M39i: a tool whose announcement is an icon (pointAt) is drawn, not shown in words or
      // spoken (types.ts `narrateAs`).
      if (tool.narrateAs === "pointing") {
        await this.shell.executeAction({ kind: "notify", payload: announced, icon: "pointing" });
      } else if (tool.narrateAs === "shown") {
        // M44b: a task step's narration is shown and not spoken. M44c: and it is the notch row's words.
        await this.shell.executeAction({ kind: "notify", payload: announced });
        (step.gate ?? this.gate).stepSays?.(announced);
      } else {
        await this.shell.executeAction({ kind: "notify", payload: announced });
        await this.say(toSpokenNarration(announced), announced);
      }
    }

    // 6b. Confirm gate — a call that resolved to `dangerous` must pass shell.confirm() first.
    //    The summary is built from the RESOLVED args (step 4 ran above) and may READ the world
    //    through deps, so the user always approves the concrete action ("Send to #design-team?",
    //    the actual text sitting in the reply box), never the vague one they typed. Generic: the
    //    planner asks the tool how to describe itself; it never knows which tool.
    if (needsConfirm(tier)) {
      let summary: string;
      // What is said aloud (M33): the tool's own spoken words when it has them, else the dialog's.
      let spokenSummary: string;
      try {
        summary = tool.confirmSummary
          ? await tool.confirmSummary(args, deps)
          : `Run ${tool.name}?`;
        spokenSummary = tool.speakConfirm ? await tool.speakConfirm(args, deps) : summary;
      } catch (error) {
        // If we cannot even describe what would happen, we certainly do not do it.
        return await this.failOrRefuse(instruction, tool.name, args, error, step.report);
      }
      // Prefixed inside a chain, like the narration above and for a sharper reason: a confirm
      // dialog that appears with no warning partway through a plan is the single most confusing
      // moment this feature can produce. The prefix goes in FRONT, which keeps the decisive
      // fact ("Send this reply to...") in the first paragraph that toSpokenConfirm speaks.
      const asked = `${step.label}${summary}`;
      // Before the dialog, deliberately. Once showMessageBox is up it owns the user's
      // attention, and a question asked after the thing it is about has appeared is not a
      // question. Only the first paragraph is spoken — never the draft body (core/speech.ts).
      await this.say(toSpokenConfirm(`${step.spokenLabel ?? step.label}${spokenSummary}`));

      // The approve button's word is the TOOL's — `confirmLabel`, a fixed string in its code —
      // and that property is the only thing ever placed in these options. Not `args`, not the
      // summary just built from them, not the step's `describe`: all of those can carry words
      // the model, an email or a server wrote, and a button is read as a command.
      // M39e: the tool's registered name rides along so the confirm window can show its
      // service's icon. It is the registry's name for the tool, never text from a model.
      const approved = await this.shell.confirm(
        asked,
        tool.confirmLabel === undefined
          ? { tool: tool.name }
          : { approveLabel: tool.confirmLabel, tool: tool.name },
      );
      if (!approved) {
        this.log.logAction({
          ts: new Date().toISOString(),
          instruction,
          tool: tool.name,
          arguments: args,
          result: null,
          status: "cancelled",
        });
        if (step.chained) {
          // A chain's stop says what had already run (`stopChain`, DECLINED): unchanged.
          return { status: "cancelled", tool: tool.name, result: null, tier };
        }
        // M39e. A LONE declined confirm says so in the notch: "Cancelled. Nothing was sent." (or
        // "…created."), chosen in core from the tool's own label, never by a model. Before M39e
        // it said nothing, because the bar was hidden for the dialog and came back with an
        // auto-hide; the island now stays up under the confirm, and without a result an unfocused
        // island had nothing to take it down. Shown, not spoken: the person has just pressed Cancel.
        // True here because no handler of this step has started.
        const wording = cancelledWording({ chained: false, confirmLabel: tool.confirmLabel, confirmGated: true });
        this.shell.showResult(wording, lookForStatus("cancelled"));
        return { status: "cancelled", tool: tool.name, result: wording };
      }
    }

    // 7. Execute the handler.
    try {
      // M23. Marked around the call and nowhere else, so a job cut off by the app closing can
      // say truthfully whether this step may have gone through (the marker was set) or never
      // ran (it was not). Set immediately before, cleared in a finally.
      let output: string | ToolResult;
      const gate = step.gate ?? this.gate;
      gate.handlerStarting();
      try {
        output = await tool.handler(args, deps);
      } finally {
        gate.handlerFinished();
      }
      // M43a. A tool may return the links it vouches for beside its text (core/types.ts ToolResult).
      // The text is what is logged, spoken, and handed to a later step; the sources only go to the
      // notch, as the answer's Sources line.
      const result = typeof output === "string" ? output : output.text;
      const finishedAt = this.now();
      const sources = typeof output === "string" ? [] : output.sources;
      // Worked out BEFORE the result is shown, so a tool whose speakResult throws fails the
      // run rather than leaving the screen and the voice disagreeing about what happened.
      const spoken = tool.speakResult
        ? await tool.speakResult(result, args, deps)
        : toSpokenResult(result);

      // 8. Record + show.
      this.log.logAction({
        ts: new Date().toISOString(),
        instruction,
        tool: tool.name,
        arguments: args,
        result,
        status: "ok",
      });
      // M39i pass 2 (P2): a send's result is drawn as the outcome over the quoted text it sent.
      this.shell.showResult(
        result,
        tool.resultShape === "sent" ? SENT : sources.length > 0 ? { kind: "answer", sources } : lookForStatus("ok"),
      );
      // SPOKEN ONLY WHEN IT IS THE ANSWER. Inside a chain the intermediate steps are shown but
      // not said: mid-chain the app is working rather than answering, and `toSpokenResult`'s
      // "want me to read the rest?" offer would be a lie when the hotkey that would answer it
      // is deliberately blocked for the duration of the chain.
      //
      // `spoken` is still COMPUTED above for every step, and that is not waste — it preserves
      // the invariant that a tool whose `speakResult` throws fails the step rather than leaving
      // the screen and the voice disagreeing. Skipping `say` also leaves the SpeechStore alone,
      // so an "and the rest?" after the chain refers to the chain's actual answer.
      // M37 finding 3: the caption shows the result as written; a tool's own spoken form has no
      // written twin, so its captions are the spoken sentences.
      if (step.speak) await this.say(early === null ? spoken : await early.rest(spoken), tool.speakResult ? undefined : result);
      return { status: "ok", tool: tool.name, result, tier, ...(spokeAt === null ? {} : { spokeEarlyMs: finishedAt - spokeAt }) };
    } catch (error) {
      return await this.failOrRefuse(instruction, tool.name, args, error, step.report);
    }
  }

  // A chained plan (M17): one planning call, a fixed sequence, deterministic execution.
  //
  // The model is NOT consulted again from here. Everything below is code deciding what may run
  // and what the user is told — which is the line between this milestone and the agent loop that
  // comes after it.
  private async runChain(
    instruction: string,
    proposed: readonly PlannedStep[],
    context: CapturedContext,
    afterWrapperRetry = false,
  ): Promise<PlannerOutcome> {
    // Each step's tool name is canonicalised before anything else looks at it (M19): the same
    // one rule the single-step path applies, so `functions.readEmail` in a plan means
    // `readEmail` exactly when `readEmail` is on this run's menu, and is otherwise left as the
    // model wrote it — to be refused, by name, by the validation below. `proposed` is kept
    // untouched for the record of what was actually sent.
    const menu = this.menuNames();
    const steps: readonly PlannedStep[] = proposed.map((step) => {
      const name = canonicalToolName(step.tool, menu);
      const tool = this.registry.find((candidate) => candidate.name === name);
      return { ...step, tool: name, ...(tool === undefined ? {} : { arguments: this.putRight(tool, step.arguments, instruction) }) };
    });

    // Everything structurally knowable is settled BEFORE the plan is narrated. Announcing a
    // plan and then dying on step 2 because step 2 named a tool that does not exist would have
    // told the user something untrue at the one moment they were counting on it.
    // M45, R1's plan shape and F10 (core/webRequest.ts): a plan that is only tasks, or opens something and is then only
    // tasks, is one task with her whole request ("task" is never a plan step). Canonical names of their own, with `task`.
    // "Show" if any of them says so: a walkthrough is never turned into doing.
    const tools = proposed.map((step) => canonicalToolName(step.tool, [...menu, TASK]));
    if (planIsOneTask(instruction, tools, this.tasks !== undefined)) {
      const mode = proposed.some((step) => step.arguments["mode"] === "show") ? "show" : "do";
      return await this.runInstead(instruction, { why: tools[0] === OPENER ? "open" : "several", mode }, context);
    }
    if (tools.includes(TASK)) return await this.refusePlan(instruction, proposed, TASK_IN_A_PLAN);
    const check = validatePlan(steps, toToolSchemas(this.registry));
    if (!check.ok) {
      return await this.refusePlan(instruction, proposed, check.reason);
    }

    // A feature that is not set up (M35, core/chain.ts `checkNotSetUp`). Right after validation
    // and before every other check: no step of this plan runs.
    const setUp = checkNotSetUp(steps, this.registry);
    if (!setUp.ok) {
      return await this.refusePlan(instruction, proposed, setUp.reason, notSetUpLook(setUp));
    }

    // M47 part 2: "what's on my calendar today, tell me that every morning at 9" comes back as two steps. The routine is kept
    // and nothing else runs, so no step can come before it, and its result says so. Two routines are refused below.
    const routines = steps.filter((step) => step.tool === CREATE_ROUTINE);
    const makesOne = this.registry.find((tool) => tool.name === CREATE_ROUTINE);
    if (routines.length === 1 && steps.length > 1 && makesOne !== undefined) {
      const stopped = await this.admit(instruction, [makesOne]);
      if (stopped !== null) return stopped;
      const input = { ...routines[0]!.arguments, [ALONE]: true };
      return { ...(await this.runStep(instruction, makesOne, input, context, SINGLE)), routineAlone: true };
    }

    // An email's words going anywhere but the answer or something she is asked about (core/chain.ts, M47 part 2).
    const carried = checkStrangersWords(steps, this.registry);
    if (!carried.ok) return await this.refusePlan(instruction, proposed, carried.reason);

    // A blank the model wrote that nothing will fill — "{selected_text}" (core/chain.ts,
    // `checkUnfilledBlanks`, M28). After validation, so a malformed `{stepN}` keeps its own
    // refusal, and before the one-step branch below, so a one-step plan is judged too.
    const blanks = checkUnfilledBlanks(instruction, context, steps);
    if (!blanks.ok) {
      return await this.refusePlan(instruction, proposed, blanks.reason);
    }

    // A create that would carry only a made-up title, when the user pointed at something nothing
    // in the plan reads (core/chain.ts, `checkUnreadContent`). Here, before the one-step branch
    // below — so a one-step plan is judged too — and before any question, admission, narration
    // or step. Refused as a plan: logged with the tool names, never through `logMiss`.
    const unread = checkUnreadContent(instruction, context, steps, this.registry);
    if (!unread.ok) {
      return await this.refusePlan(instruction, proposed, unread.reason);
    }

    // A summarize or rewrite step before a create that the instruction did not ask for (core/
    // chain.ts, `checkUnaskedSteps`, M30). The same place and the same refusal as the two above.
    // Only here: a lone call has no step before it.
    const unasked = checkUnaskedSteps(instruction, context, steps, this.registry);
    if (!unasked.ok) {
      return await this.refusePlan(instruction, proposed, unasked.reason);
    }

    // A create with no send step when the instruction asked for one (core/chain.ts,
    // `checkDroppedSends`, M31). Here, before the one-step branch, so a one-step plan is judged too.
    const dropped = checkDroppedSends(instruction, steps, this.registry, channelKnowledge(this.memory));
    if (!dropped.ok) {
      return await this.refusePlan(instruction, proposed, dropped.reason);
    }

    // A message without what was read for it (core/chain.ts, `losesWhatWasRead`). Asked once more by now, and still so.
    if (losesWhatWasRead(instruction, steps, this.registry)) return await this.refusePlan(instruction, proposed, READ_NOT_SENT);

    // M43a follow-up (F5, core/linkRequest.ts): a plan of several steps that opens a site when the
    // words asked for its link. Refused as a whole; a one-step plan is changed to giveLink below.
    if (steps.length > 1 && chainOpensAskedLink(instruction, steps)) {
      return await this.refusePlan(instruction, proposed, LINK_NOT_OPENED);
    }
    // F6: and one that gives a link to the user's own page.
    if (steps.length > 1 && steps.some((step) => givesOwnLink(instruction, step.tool))) {
      return await this.refusePlan(instruction, proposed, OWN_LINK_NOT_GIVEN);
    }

    // A one-step "plan". The prompt tells the model not to do this twice over, but if it does,
    // running it as an ordinary single call is better than narrating "One step:" at someone —
    // and it cannot carry a placeholder, because validation refuses a step referring to itself.
    const only = steps.length === 1 ? steps[0] : undefined;
    if (only !== undefined) {
      const found = this.registry.find((t) => t.name === only.tool);
      // Validation established this; the check is for the type system, not for the world.
      if (found === undefined) return await this.refuse(instruction);
      // The same link rule as a lone call (core/linkRequest.ts).
      const instead = linkInsteadOfOpen(instruction, found, this.registry);
      // And the same task rules (core/webRequest.ts, M45 eval R1 and R2).
      const front = await this.frontKindFor(found.name);
      const asTask = await this.taskInstead(instruction, found.name, front);
      if (asTask !== null) return await this.runInstead(instruction, asTask, context);
      // And the same reader rules (core/pageRequest.ts, M43c and the M45 eval's R3).
      const swapped = isReader(found.name) ? readerForWindow(found.name, front, this.registry) : null;
      const pageReader = readerInsteadOfSummary(instruction, found.name, front, this.registry);
      const translated = pageReader === null ? this.translateInstead(instruction, found.name) : null;
      const tool = pageReader ?? swapped ?? instead ?? translated?.tool ?? found;
      const input = pageReader !== null ? { ask: instruction } : (translated?.input ?? only.arguments);
      if (givesOwnLink(instruction, tool.name)) return await this.refusePlan(instruction, proposed, OWN_LINK_NOT_GIVEN);
      const asked = await this.askBeforeLoneCall(instruction, tool, input);
      if (asked !== null) return asked;
      const stopped = await this.admit(instruction, [tool]);
      if (stopped !== null) return stopped;
      const ran = await this.runLone(instruction, tool, input, context, front);
      if (pageReader !== null) return { ...ran, summaryRead: true };
      if (swapped !== null) return { ...ran, readerSwapped: true };
      if (translated !== null) return { ...ran, translateAsked: true };
      return instead === null ? ran : { ...ran, linkAsked: true };
    }

    // The other thing knowable before step 1: does every reference the plan names mean
    // something? A chain that creates an issue at step 2 and only then discovers, at step 3,
    // that it does not know "the bugs channel" has done something real and told nobody. Refused
    // here instead, as a whole — nothing narrated, nothing run, no dialog (core/chain.ts).
    // After the one-step case above on purpose: a lone call has no earlier step to protect, and
    // the tool refuses it in its own words.
    //
    // Some of those can be ASKED for instead (`settleReferences`). Either way it is settled
    // here: by the time anything below runs, every reference the plan names means something.
    const preflight = await this.settleReferences(steps);
    if (!preflight.ok) {
      return await this.refusePlan(instruction, proposed, preflight.reason);
    }

    // M23. The plan is settled; may it start? A plan is never a status question (that is one
    // tool, alone), so this is where a fourth concurrent job waits for a slot. BEFORE
    // `chain.begin` on purpose: a job that is only queued is not partway through anything.
    const planned = steps
      .map((step) => this.registry.find((t) => t.name === step.tool))
      .filter((tool): tool is Tool => tool !== undefined);
    const stopped = await this.admit(instruction, planned);
    if (stopped !== null) {
      return { ...stopped, chain: { completed: 0, total: steps.length } };
    }

    // Set before the first await, so "a chain is running" and "the hotkey guards know" can
    // never be observed in different states — WindowsShell.confirm()'s own rule for
    // `confirmPending`, applied to the flag that has to hold for very much longer.
    this.chain.begin(steps.length);
    // What the preview below shows, step by step, for the `[main]` line (M29). On every outcome
    // from here on, because every one of them comes after the preview was shown.
    const shown = planPhrases(steps, this.registry);
    const withPlan = (outcome: PlannerOutcome): PlannerOutcome => ({ ...outcome, plan: shown });
    // M39b. The steps list the notch is showing, once the preview has gone up.
    let stepsShown: StepsView | null = null;
    try {
      // Decision 2: the whole plan, up front, for transparency. NOT approval — the gates still
      // fire per step, on real arguments, when execution reaches them.
      //
      // After a wrapper retry, one more line, on screen and said on its own (so the plan's
      // length cap on speech can never cut it off): the only sign a dropped action would leave.
      const note = afterWrapperRetry ? plannedStepsNote(steps.length) : null;
      const previewShownAt = Date.now();
      const preview = previewPlan(steps, this.registry);
      await this.shell.executeAction({ kind: "notify", payload: note === null ? preview : `${preview}\n${note}` });
      // M39b. The same plan as a list the notch moves through (core/notch/steps.ts).
      stepsShown = stepsView(steps, this.registry);
      this.shell.showSteps?.(stepsShown);
      const plan = spokenPlan(steps, this.registry);
      await this.say(toSpokenNarration(plan), plan);
      if (note !== null) await this.say(toSpokenNarration(note), note);

      // LIVE-TESTING FIX: hold the preview on screen for a minimum read time before step 1 may
      // replace it. Without this, a chain whose steps all finish fast (no real waiting between
      // them) let step 1's own narration or result overwrite the preview in well under a
      // second — readable on a screen only if you already knew what it was going to say. The
      // wait is ADAPTIVE (core/chain.ts's `previewHoldRemaining`): it only makes up whatever is
      // left of MIN_PREVIEW_HOLD_MS, so a step 1 that is already slow for a real reason is never
      // delayed further. Speech is unaffected either way — see MIN_PREVIEW_HOLD_MS's own note
      // for why the spoken side never had this bug.
      const holdRemaining = previewHoldRemaining(previewShownAt, Date.now());
      if (holdRemaining > 0) await this.sleep(holdRemaining);

      // The results of the steps that have run, in order. A LOCAL, deliberately: nothing
      // outside this loop has any business reading them, and a store would let one chain's
      // output reach the next one (core/chainState.ts).
      const results: string[] = [];

      for (const [index, step] of steps.entries()) {
        this.chain.step(index + 1);
        if (stepsShown !== null) {
          stepsShown = stepStarted(stepsShown, index);
          this.shell.showSteps?.(stepsShown);
        }
        const tool = this.registry.find((t) => t.name === step.tool);
        if (tool === undefined) return withPlan(await this.refuse(instruction));

        // Substituted HERE — after the earlier steps have actually run, and before this step's
        // own gate. The confirm dialog therefore describes the real argument, never a
        // placeholder and never a guess at what an earlier step would produce.
        const resolved = resolveStepArgs(step.arguments, results);
        if (!resolved.ok) {
          // No step ran, so nothing has logged this: record it before reporting it.
          this.log.logAction({
            ts: new Date().toISOString(),
            instruction,
            tool: step.tool,
            arguments: step.arguments,
            result: resolved.reason,
            status: "refused",
          });
          return withPlan(
            await this.stopChain(steps, index, resolved.reason, "refused", step.tool),
          );
        }

        const position: StepPosition = {
          label: `Step ${index + 1} of ${steps.length}: `,
          speak: index === steps.length - 1,
          report: false,
          chained: true,
          index: index + 1,
          total: steps.length,
        };
        const outcome = await this.runStep(
          instruction,
          tool,
          resolved.args,
          context,
          position,
        );

        // STOP ON REFUSAL, never partial silent continuation (decision 5). Anything that is not
        // a clean success ends the chain where it stands — a tool's own refusal, a zero-match,
        // a cancelled confirm, a thrown error. The step has already logged itself.
        if (outcome.status !== "ok") {
          const reason = outcome.result ?? DECLINED;
          return withPlan(await this.stopChain(steps, index, reason, outcome.status, tool.name));
        }
        results.push(outcome.result ?? "");
        if (stepsShown !== null) {
          stepsShown = stepFinished(stepsShown, index);
          this.shell.showSteps?.(stepsShown);
        }
      }

      // The last step's result is already on screen and already spoken — it IS the answer, so
      // there is nothing further to announce. What the outcome adds is the accounting, for the
      // one line of ground truth in runInstruction.ts.
      const last = steps[steps.length - 1];
      return withPlan({
        status: "ok",
        tool: last?.tool ?? null,
        result: results[results.length - 1] ?? null,
        chain: { completed: steps.length, total: steps.length },
      });
    } finally {
      // In the `finally`, not after: a chain that THREW must not leave the hotkeys blocked
      // forever with nothing running. Same reasoning as confirm()'s own finally.
      this.chain.end();
      // M39b. The list goes; the chain's answer (or where it stopped) is what is left showing.
      if (stepsShown !== null) this.shell.showSteps?.(null);
    }
  }

  // The pre-flight, with one way out of a refusal: ASK.
  //
  // `preflightReferences` says a step names something memory cannot place. If the tool declared
  // how to ask for that argument (`askForReference`), the user is asked; a valid answer is saved
  // as a fact and the pre-flight is run again from the top. Otherwise — and whenever asking does
  // not produce an answer — the pre-flight's own refusal is returned unchanged, so a question
  // that goes unanswered leaves the user exactly where they would have been without it.
  //
  // WHAT THIS DOES NOT DO, each on purpose:
  //   - It never rewrites the plan. The step still says "the bugs channel"; what changed is
  //     that memory now knows it, so `runStep` resolves it the way it resolves anything.
  //   - It never takes an answer from anywhere but `shell.askUser`. Not the clipboard, not an
  //     email, not a step's result — placeholders are skipped by the pre-flight, and nothing
  //     here reads `context`.
  //   - It never consults the model. The question is the tool's wording, the check is the
  //     tool's rule, and the count is a constant.
  //
  // THE BUDGET is per chain, not per reference: MAX_QUESTIONS_PER_CHAIN in total, and for any
  // one reference a first asking and one retry. So a plan with two unknown channels gets one
  // question each, and a retry spent on the first leaves none for the second.
  //
  // `null` from the shell — Escape, the timeout, or a bar that was busy — ends it at once with
  // no retry: the user declined, or could not be asked, and asking again would be nagging.
  //
  // M22 ADDS THREE THINGS, all generic — the planner still never knows which tool it is asking:
  //   - A tool may settle a reference WITHOUT asking (`ReferenceQuestion.lookup`): "the help
  //     channel", unknown to memory, is Slack's #help. Settled for this run only, in `settled`,
  //     and never written to memory; memory is always asked first, so a saved fact wins.
  //   - An answer may be checked asynchronously (`accept` awaits), and can come back as "ask
  //     again, and say this" or "refuse the plan". Nothing is saved until it is accepted.
  //   - Once every reference is settled, each step's own `preflight` runs on the plan AS WRITTEN,
  //     where a `{stepN}` is still visible, and may refuse the whole plan before step 1.
  private async settleReferences(steps: readonly PlannedStep[]): Promise<PreflightCheck> {
    // References settled by a lookup this run. Read only through `view`, and only after memory.
    const settled = new Map<string, string>();
    const view: Pick<Memory, "resolve"> = {
      resolve: (reference) => {
        const remembered = this.memory.resolve(reference);
        if (remembered !== null) return remembered;
        const found = settled.get(normalizeReference(reference));
        return found === undefined ? null : { value: found, confidence: 1 };
      },
    };
    const deps: StepCheckDeps = {
      memory: view,
      senderMode: this.sender.mode,
      ...(this.channelDirectory === undefined ? {} : { channelDirectory: this.channelDirectory }),
    };

    let asked = 0;
    for (;;) {
      const check = preflightReferences(steps, this.registry, view);
      if (check.ok) {
        // Each step's own pre-flight, in order, on the arguments AS THE PLAN WROTE THEM. The first
        // refusal refuses the whole plan; a tool without a `preflight` is not consulted.
        for (const planned of steps) {
          const tool = this.registry.find((candidate) => candidate.name === planned.tool);
          if (tool?.preflight === undefined) continue;
          const refusal = await tool.preflight(planned.arguments, deps);
          if (refusal !== null) return { ok: false, reason: refusal };
        }
        return check;
      }
      if (check.unknown === undefined) return check;

      const { step, key, said } = check.unknown;
      const tool = this.registry.find((candidate) => candidate.name === steps[step]?.tool);
      const ask = tool?.askForReference?.[key];
      if (ask === undefined) return check;

      // Settled without asking? Once per reference: a lookup that "found" something the view
      // still cannot place must not be tried again, or this loop would never end.
      const subject = normalizeReference(said);
      if (ask.lookup !== undefined && !settled.has(subject)) {
        const looked = await ask.lookup(said, deps);
        if (looked.kind === "refused") return { ok: false, reason: looked.reason };
        if (looked.kind === "found") {
          settled.set(subject, looked.value);
          continue;
        }
      }

      let value: string | null = null;
      let wording = ask.question(said);
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (asked >= MAX_QUESTIONS_PER_CHAIN) break;
        asked += 1;
        const answer = await this.shell.askUser(wording);
        if (answer === null) return check;
        const verdict = await ask.accept(answer, said, deps);
        if (verdict.kind === "accepted") {
          value = verdict.value;
          break;
        }
        // Unanswerable (Slack unreachable): stop, and save nothing.
        if (verdict.kind === "refused") return { ok: false, reason: verdict.reason };
        wording = verdict.retry ?? ask.retry(said);
      }
      if (value === null) return check;

      // The same write `remember` makes, under the same key a reference resolves to and with
      // the same source — so a stale fact for this subject is superseded, never duplicated,
      // and the next run of this plan asks nothing.
      this.memory.write(normalizeReference(said), value, { source: userSource() });

      // Said, and then HELD: the plan preview that follows uses the same status line and would
      // otherwise replace this in the same instant (core/chain.ts, SAVED_HOLD_MS).
      await this.shell.executeAction({ kind: "notify", payload: `Saved: ${said} = ${value}` });
      await this.sleep(SAVED_HOLD_MS);
    }
  }

  // A LONE call refused by `checkUnreadContent` or `checkUnfilledBlanks` (core/chain.ts). The
  // same row a plan's refusal writes — `refused`, no tool, the tool name as the model sent it,
  // never `logMiss` — without `refusePlan`'s `chain`, which would report "0 of 1" for something
  // that was never a chain.
  private async refuseLone(
    instruction: string,
    sent: string,
    reason: string,
    // M39b. How the notch draws it: grey by default; a not-set-up refusal names its features.
    look: ResultLook = lookForStatus("refused"),
  ): Promise<PlannerOutcome> {
    this.log.logAction({
      ts: new Date().toISOString(),
      instruction,
      tool: null,
      arguments: { plan: [sent] },
      result: reason,
      status: "refused",
    });
    this.shell.showResult(reason, look);
    await this.say(toSpokenResult(reason), reason);
    return { status: "refused", tool: null, result: reason, proposed: { tool: sent } };
  }

  // The plan itself could not run — too many steps, a tool that isn't on the menu, a reference
  // pointing forwards, a name nothing is known by. Nothing has happened and nothing was announced.
  //
  // Logged as `refused` with no tool, and deliberately NOT through `logMiss`: spec §8 defines
  // the miss list as a ranked backlog of tools worth building, and "that was four steps" is not
  // a missing tool. Same status, same table, backlog uncorrupted — the precedent
  // `refuseIncomplete` set for exactly this reason.
  private async refusePlan(
    instruction: string,
    proposed: readonly PlannedStep[],
    reason: string,
    look: ResultLook = lookForStatus("refused"),
  ): Promise<PlannerOutcome> {
    this.log.logAction({
      ts: new Date().toISOString(),
      instruction,
      tool: null,
      // THE TOOL NAMES AS THE MODEL SENT THEM, in order (M19). The reason quotes one name; this
      // keeps the shape of the whole plan, which is what tells a stray prefix from a plan that
      // was wrong throughout. NAMES ONLY: a step's arguments can hold the user's own words, and
      // this row is the previous turn fed into the next planning prompt. The full plan goes to
      // the console instead, via `proposed` on the outcome.
      arguments: { plan: proposed.map((step) => step.tool) },
      result: reason,
      status: "refused",
    });
    this.shell.showResult(reason, look);
    await this.say(toSpokenResult(reason), reason);
    return {
      status: "refused",
      tool: null,
      result: reason,
      chain: { completed: 0, total: proposed.length },
      proposed: { plan: proposed },
    };
  }

  // A chain that stopped partway. ONE message, composed here rather than left to the step —
  // which is why a step inside a chain runs with `report: false`. The tool's own words lead;
  // the accounting of what did and didn't run follows in the same paragraph (core/chain.ts).
  private async stopChain(
    steps: readonly PlannedStep[],
    stoppedAt: number,
    reason: string,
    status: ActionStatus,
    tool: string,
  ): Promise<PlannerOutcome> {
    const message = stoppedMessage(steps, stoppedAt, reason);
    this.shell.showResult(message, lookForStatus(status));
    await this.say(toSpokenResult(message), message);
    return {
      status,
      tool,
      result: message,
      chain: { completed: stoppedAt, total: steps.length },
    };
  }

  // Say it, and remember anything held back so "read them out" has an answer (M14).
  //
  // Empty text is SILENCE, not an utterance: the real engine exits non-zero on it, so emitting
  // the action anyway would turn "there was nothing to say" into an error in the log. The
  // remainder is stored even when it will never be asked for — it costs one assignment, and the
  // alternative is the planner guessing at what the user is about to say next.
  //
  // An answer that holds nothing back no longer CLEARS what an earlier one held (M25): a short
  // "It's 2:51 PM." in the middle of a long summary would throw the summary's remainder away.
  // It is marked instead, so "read the rest" can say whose rest it is.
  //
  // `shown` (M37 finding 3) is the WRITTEN text `spoken` was derived from, passed on so the bar can
  // caption each sentence as written (core/speech.ts captionsFor). Undefined when there is none.
  private async say(spoken: SpokenText, shown?: string): Promise<void> {
    if (spoken.remainder !== null) this.speech.hold(spoken.remainder);
    else this.speech.passOver();

    if (spoken.text.trim().length === 0) return;
    await this.shell.executeAction(
      shown === undefined ? { kind: "speak", payload: spoken.text } : { kind: "speak", payload: spoken.text, shown },
    );
  }

  // Is this a malfunction, or a state of the world the user can change?
  //
  // "I don't know what you mean" and "I'm not connected to your calendar yet" are honest
  // refusals, not breakages: they get shown exactly as the tool worded them — no "Something
  // went wrong" wrapper — and logged as `refused`. Generic, and deliberately so: the planner
  // distinguishes the error TYPE (`UserFixableError`), never the tool that threw it.
  //
  // M10 did this for `UnresolvedReferenceError` alone, in one place — the handler's catch.
  // M13 widened it on both axes: any `UserFixableError`, from any of the three places a tool
  // can now fail. A calendar that isn't connected fails at NARRATION, before a handler is ever
  // reached, and telling someone "something went wrong" when the answer is "paste a token into
  // .env" would send them debugging the wrong thing.
  //
  // `report` is M17's one addition: false inside a chain, where the failure is not the whole
  // story and `runChain` composes a single message that leads with this same text. The
  // classification and the LOG ROW are unchanged either way — what a chain suppresses is the
  // duplicate announcement, never the record.
  private async failOrRefuse(
    instruction: string,
    tool: string,
    args: ToolInput,
    error: unknown,
    report = true,
  ): Promise<PlannerOutcome> {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof UserFixableError) {
      // M43c part 2: readFile found no file, and a lone run offers "Choose a file…" with the user's words.
      const look: ResultLook | undefined = error instanceof ChooseFileRefusal ? { kind: "chooseFile", words: instruction } : undefined;
      return await this.refuseUserFixable(instruction, tool, args, message, report, look);
    }
    // A tool that calls OpenAI itself (webSearch, summarize, rewrite) can find the account empty or the
    // key rejected after planning worked. That is the person's to fix, said in the app's fixed words,
    // and OpenAI's own message, which may quote the key, is neither shown nor logged (2026-12-16).
    const failed = error as { code?: unknown; type?: unknown } | null | undefined;
    const account = accountProblem(failed?.code, failed?.type);
    if (account !== null) return await this.refuseUserFixable(instruction, tool, args, account, report);
    return await this.fail(instruction, tool, args, message, report);
  }

  // The fixed refusal: the model chose no tool and said nothing. Since M36 a reply WITH words is
  // an answer (below), so this is reached only by an empty one, an unknown tool, or a step that
  // names none. `reply` says so on the `[main]` line.
  private async refuse(instruction: string): Promise<PlannerOutcome> {
    this.log.logMiss(instruction);
    this.shell.showResult(REFUSAL, lookForStatus("no_tool"));
    await this.say(toSpokenResult(REFUSAL), REFUSAL);
    return { status: "no_tool", tool: null, result: REFUSAL, reply: "fixed refusal" };
  }

  // M36. The model answered in words instead of choosing a tool. This REVERSES M32's "Nothing
  // ran. The model said:" lead, on purpose (spec §2, approved by Sejal 2026-12-04): asking about
  // the screen, or anything a sentence can answer, is now something the app does, not a refusal.
  //
  // What M21 and M32 guarded against still holds, differently:
  //   - The text is shown as a RESULT, and nothing in the app waits on it. A question in it
  //     ("which file do you mean?") is answered by pressing the hotkey again: the answer is the
  //     previous turn of the next instruction (core/llm/prompt.ts), so it now has somewhere to go.
  //   - Nothing ran, and CHOOSE_SYSTEM forbids the model claiming otherwise. Every action still
  //     goes through a tool, its risk tier and its confirm gate; text can do nothing by itself.
  //
  // Logged as `answered` with the answer as its result — not `logMiss`: the miss list is the
  // backlog of tools worth building, and an answered question is not a missing tool.
  //
  // M36 follow-up (core/jobs/answerLead.ts): while a job waits for the user and the question uses
  // approval or job words, the job template's own sentence goes FIRST — shown and spoken — so a
  // model answer about the clipboard can never be heard as "nothing needs you". The model's text
  // is kept whole, after it. The log records what was shown.
  private async answer(instruction: string, text: string): Promise<PlannerOutcome> {
    const lead = jobsLead(instruction, this.jobs?.list() ?? []);
    const shown = lead === null ? text : `${lead}\n\n${text}`;
    this.log.logAction({
      ts: new Date().toISOString(),
      instruction,
      tool: null,
      arguments: null,
      result: shown,
      status: "answered",
    });
    this.shell.showResult(shown, lookForStatus("answered"));
    await this.say(lead === null ? toSpokenResult(text) : toSpokenWithLead(`${lead} `, text), lead === null ? text : `${lead} ${text}`);
    return {
      status: "answered",
      tool: null,
      result: shown,
      reply: lead === null ? "model answer" : "model answer + jobs line",
    };
  }

  // The model answered with several tool calls at once, twice. Nothing was decided that this
  // app can run, so nothing runs.
  //
  // LOGGED WITH THE TOOL NAMES, as a plan refusal is, and for the same reason: without them
  // the row says only that something was refused, and which tools the model reached for was
  // unrecoverable after the first live failure. NAMES ONLY — this row is the previous turn fed
  // to the next planning prompt. And NOT through `logMiss`: spec §8's miss list is the backlog
  // of tools worth building, and every tool named here already exists.
  //
  // The bar also shows what was heard, as a second paragraph: the instruction is long by
  // nature when this happens, and the user needs to see it arrived whole. The SPOKEN line is
  // the refusal alone — reading someone's own sentence back to them is noise.
  private async refuseMultiple(
    instruction: string,
    tools: readonly string[],
    reason: string = MULTIPLE_TOOL_CALLS,
  ): Promise<PlannerOutcome> {
    this.log.logAction({
      ts: new Date().toISOString(),
      instruction,
      tool: null,
      arguments: { calls: [...tools] },
      result: reason,
      status: "refused",
    });
    // M39b: grey, as every refusal.
    const refusedLook = lookForStatus("refused");
    const shown = `${reason}\n\nWhat I heard: “${instruction.trim()}”`;
    this.shell.showResult(shown, refusedLook);
    await this.say(toSpokenResult(reason), reason);
    return { status: "refused", tool: null, result: shown, proposed: { calls: tools } };
  }

  // The model ran out of tokens before answering. Nothing was decided, so nothing runs —
  // but the user is told what actually happened rather than being handed the closed-world
  // refusal, which would send them looking for a capability that isn't the problem.
  //
  // Logged with status "no_tool" (the same row shape logMiss writes) but NOT via logMiss()
  // itself: spec §8 defines the miss list as a ranked backlog of tools worth building, and
  // a token-budget failure is not a missing tool. Same status, same table, reason recorded,
  // backlog uncorrupted.
  private async refuseIncomplete(
    instruction: string,
    reason: string,
  ): Promise<PlannerOutcome> {
    const shown = `${TRUNCATED} (${reason})`;
    this.log.logAction({
      ts: new Date().toISOString(),
      instruction,
      tool: null,
      arguments: null,
      result: shown,
      status: "no_tool",
    });
    this.shell.showResult(shown, lookForStatus("no_tool"));
    await this.say(toSpokenResult(shown), shown);
    return { status: "no_tool", tool: null, result: shown };
  }

  // The request was understood; something about the world stops it. The message is the tool's
  // own, because the tool is the only thing that knows what would fix it.
  private async refuseUserFixable(
    instruction: string,
    tool: string,
    args: ToolInput,
    message: string,
    report = true,
    look?: ResultLook,
  ): Promise<PlannerOutcome> {
    this.log.logAction({
      ts: new Date().toISOString(),
      instruction,
      tool,
      arguments: args,
      result: message,
      status: "refused",
    });
    if (report) {
      this.shell.showResult(message, look ?? lookForStatus("refused")); // verbatim — the tool already phrased it for a human
      await this.say(toSpokenResult(message), message);
    }
    return { status: "refused", tool, result: message };
  }

  private async fail(
    instruction: string,
    tool: string,
    args: ToolInput,
    message: string,
    report = true,
  ): Promise<PlannerOutcome> {
    this.log.logAction({
      ts: new Date().toISOString(),
      instruction,
      tool,
      arguments: args,
      result: message,
      status: "error",
    });
    const shown = `Something went wrong: ${message}`;
    if (report) {
      this.shell.showResult(shown, lookForStatus("error"));
      await this.say(toSpokenResult(shown), shown);
    }
    // The CHAIN gets the wrapped sentence too, not the bare message: `stoppedMessage` leads with
    // whatever it is handed, and "Something went wrong: ..." is what a person needs to see.
    return { status: "error", tool, result: report ? message : shown };
  }
}

// The named arguments that are actually present — never a key the model did not send, so a
// declared-but-absent argument stays absent for the required-argument check.
function pick(args: ToolInput, keys: readonly string[]): ToolInput {
  const out: ToolInput = {};
  for (const key of keys) {
    if (Object.hasOwn(args, key)) out[key] = args[key];
  }
  return out;
}

// Generic required-argument check driven by each tool's own inputSchema.
function missingRequired(tool: Tool, args: ToolInput): string[] {
  const required = tool.inputSchema.required ?? [];
  return required.filter(
    (key) => args[key] === undefined || args[key] === null,
  );
}
