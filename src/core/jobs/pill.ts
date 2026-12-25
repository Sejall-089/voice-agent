import type { JobState } from "../types.ts";
import type { JobView } from "./JobManager.ts";
import type {
  CompactTone,
  JobService,
  PillAction,
  PillCompact,
  PillItem,
  PillMode,
  PillView,
} from "./pillView.ts";
import { NOTCH_ROW, NOTCH_WIDTH_RANGE, windowSizeFor, type Size } from "../notch/shape.ts";
import { ANSWER, type ResultLook } from "../notch/look.ts";

export type { CompactTone, JobService, PillAction, PillCompact, PillItem, PillMode, PillView };

// What the jobs notch shows (M23's status pill; the jobs notch since M39d) — every decision
// about it, with no window in sight.
//
// The jobs notch is a small always-on-top window at the TOP CENTRE of the screen, drawn as a
// compact black notch, under the island when the island is up (docs/M39-plan.md, M39a change 4).
// Drawing it and placing it are electron's business (src/main/pill/); WHAT it says, which jobs it
// lists, what each row's buttons are and where its rectangle goes are all decided here, as pure
// functions of the job list and a clock, so every one of those can be wrong in a test instead of
// on a screen.
//
// THE COMPACT NOTCH (M39d) says one thing: the most urgent job's app icon and a coloured word,
// with "+N" for the others shown. Most urgent first:
//
//   needs-you   amber "Needs your OK" (or "Needs you", at the screen). It PULSES for a moment
//               when a job starts waiting, then holds steady.
//   didn't finish  red: "Didn't work", "Expired", "Interrupted", "Stopped partway". Stays until
//               each is seen, as before (`isShown`).
//   running     a spinner and a verb ("Sending", "Reading", "Working").
//   done        blue "Answer ready", or "Routine: " and her words after a routine's run (M47), until its list has been opened with it in it — then a
//               minute more (M26).
//   hidden      no window at all.
//
// The full label shows for LABEL_MS after it changes, then folds to the icon and a dot. A
// finished job's change to "Answer ready" is that same 4 s PEEK. The notch itself then stays, as
// a dot, until the job is seen: Sejal's design said a finished job "folds away", and M26's live
// run watched a summary's result vanish unread when a done job left on a timer, so the fold is
// the label's and the job keeps the notch up until it has been looked at (spec.md §9 M39d).
//
// The list opens on HOVER (M39d) or a click, and closes when the pointer has been off it for
// HOVER_CLOSE_MS, a press lands outside it, the island shows, or the user moves on.

export const PULSE_MS = 2_400;

// How long the full label shows after it changes, and a finished job peeks (M39d).
export const LABEL_MS = 4_000;

// How long the open list stays with the pointer off it. Short since M39d: hover opened it, so
// leaving is the closing gesture. (Was 10 s while only a click opened it.)
export const HOVER_CLOSE_MS = 1_000;

// How long a passing sentence (a cancel, a refused resume) stays.
export const NOTICE_MS = 4_000;

export interface PillState {
  jobs: readonly JobView[];
  now: number;
  // Is the list open? IN MEMORY ONLY. It becomes true by the pointer resting on the jobs notch
  // (M39d) or a click on it. It is not a preference: it is never written to settings, an app
  // that restarts starts collapsed, and everything that means "the user has moved on" sets it
  // back to false — see `reducePill`.
  expanded: boolean;
  muted: boolean;
  // Until when the notch pulses, or null.
  pulseUntil: number | null;
  // Is the pointer over the jobs notch's window? The window cannot take focus, so there is no
  // blur to close the list on; where the pointer is stands in for it.
  hovering: boolean;
  // When an open list closes by itself, or null while the pointer is on it (or it is closed).
  collapseAt: number | null;
  // How tall the window must be for the open list, as the page measured it, or null before it has.
  contentHeight: number | null;
  // What the full label last said, and until when it shows in full (M39d). Kept across a closed
  // list: it is about the label, not the list.
  labelKey: string | null;
  labelUntil: number | null;
  // A sentence shown for a moment, or null (M39d: moved here from the controller, so a notice
  // can keep the notch on screen after the last job left it).
  notice: { text: string; until: number } | null;
  // M39i. The island is on screen over the jobs notch. While it is, the jobs notch is its dot,
  // never the full label: the island's width now follows its content (core/notch/shape.ts), and
  // its narrowest state (listening, about 200) is narrower than the full label (280), which
  // would show beside it. The dot always fits under it (`jobsNotchFitsUnderIsland`). Optional:
  // a state written before M39i has the island down.
  islandUp?: boolean;
}

export type PillEvent =
  | { type: "jobs"; jobs: readonly JobView[]; now: number }
  | { type: "tick"; now: number }
  // A click on the jobs notch itself: open, or close.
  | { type: "expand"; expanded: boolean; now: number }
  // Anything that means the user has moved on: the hotkey, a new instruction, the island
  // showing (M39d), Review… or Resume. NOT Dismiss or Cancel since M27: those leave the list
  // open while anything is still listed, and it closes when the last row goes.
  | { type: "collapse" }
  // The pointer entered or left the jobs notch's window. Entering OPENS the list (M39d).
  | { type: "hover"; inside: boolean; now: number }
  // The page measured the open list.
  | { type: "measured"; height: number }
  // A sentence for a moment.
  | { type: "notice"; text: string; now: number }
  | { type: "mute"; muted: boolean }
  // M39i. The island showed (true) or hid (false).
  | { type: "island"; up: boolean };

export function initialPillState(muted: boolean, now: number): PillState {
  return {
    jobs: [],
    now,
    expanded: false,
    muted,
    pulseUntil: null,
    hovering: false,
    collapseAt: null,
    contentHeight: null,
    labelKey: null,
    labelUntil: null,
    notice: null,
  };
}

const closed = (state: PillState): PillState => ({
  ...state,
  expanded: false,
  collapseAt: null,
  contentHeight: null,
});

const open = (state: PillState, now: number): PillState => ({
  ...state,
  expanded: true,
  contentHeight: null,
  // The pointer is on it: the countdown starts when it leaves. If it is somehow known to be
  // elsewhere (a click reported with no hover), the countdown starts now.
  collapseAt: state.hovering ? null : now + HOVER_CLOSE_MS,
});

export function reducePill(state: PillState, event: PillEvent): PillState {
  return relabel(reduceEvent(state, event));
}

function reduceEvent(state: PillState, event: PillEvent): PillState {
  switch (event.type) {
    case "jobs": {
      // A pulse starts when a job is waiting that was not waiting a moment ago — never
      // because the list was merely re-sent while it waits.
      const wasWaiting = new Set(
        state.jobs.filter((job) => job.state === "needs-you").map((job) => job.id),
      );
      const newlyWaiting = event.jobs.some(
        (job) => job.state === "needs-you" && !wasWaiting.has(job.id),
      );
      // NOTE WHAT IS NOT HERE: nothing about a job — a new one, one that starts waiting, one
      // that fails — ever opens the list. Attention is asked for by the label, the pulse and
      // the chime.
      const next: PillState = {
        ...state,
        jobs: event.jobs,
        now: event.now,
        pulseUntil: newlyWaiting ? event.now + PULSE_MS : state.pulseUntil,
      };
      // And when there is no job left to list, an open list is closed for good — so it does not
      // come back already open for the next job.
      return next.expanded && !event.jobs.some((job) => isShown(job, event.now)) ? closed(next) : next;
    }
    case "tick": {
      const notice = state.notice !== null && event.now >= state.notice.until ? null : state.notice;
      const next: PillState = { ...state, now: event.now, notice };
      if (!next.expanded) return next;
      // The pointer has been off it long enough.
      if (next.collapseAt !== null && event.now >= next.collapseAt) return closed(next);
      // Or everything in it has faded away.
      return next.jobs.some((job) => isShown(job, event.now)) ? next : closed(next);
    }
    case "expand":
      if (!event.expanded) return closed({ ...state, now: event.now });
      // Nothing listed: nothing to open (a notice alone has no rows).
      if (!state.jobs.some((job) => isShown(job, event.now))) return state;
      return open({ ...state, now: event.now }, event.now);
    case "collapse":
      return state.expanded ? closed(state) : state;
    case "island":
      return { ...state, islandUp: event.up };
    case "hover": {
      const next: PillState = {
        ...state,
        now: event.now,
        hovering: event.inside,
        // Back on the list: the countdown is cancelled outright, not paused. Off it: a fresh
        // countdown from now.
        collapseAt: !state.expanded || event.inside ? null : event.now + HOVER_CLOSE_MS,
      };
      // M39d: resting the pointer on the jobs notch opens its list, when there is a list.
      if (event.inside && !state.expanded && state.jobs.some((job) => isShown(job, event.now))) {
        return open(next, event.now);
      }
      return next;
    }
    case "measured":
      // Only while open, and only a real height. The window is sized from this (`jobsNotchSize`).
      if (!state.expanded || !Number.isFinite(event.height) || event.height <= 0) return state;
      return { ...state, contentHeight: Math.ceil(event.height) };
    case "notice":
      return { ...state, now: event.now, notice: { text: event.text, until: event.now + NOTICE_MS } };
    case "mute":
      return { ...state, muted: event.muted };
  }
}

// The full label shows for LABEL_MS after what it says changes. "What it says" is the top job,
// its word and the count: a job moving from running to done, a second job arriving, a notice.
function relabel(state: PillState): PillState {
  const label = compactLabel(state);
  const key = label === null ? null : `${label.id}|${label.word}|${label.more}`;
  if (key === state.labelKey) return state;
  return { ...state, labelKey: key, labelUntil: key === null ? null : state.now + LABEL_MS };
}

const TITLE_CHARS = 64;
// Long enough for every sentence this app writes about a job (the longest, the interrupted
// and stopped-chain messages, are under 300), so those are shown whole and WRAPPED. Only
// something longer — a tool's own result — is cut, and then at a word.
const DETAIL_CHARS = 420;

// One line of text, at most `max` characters. Cut BETWEEN WORDS and ended with an ellipsis,
// never mid-word: a message that stops at "Check before try" reads as broken, and one that
// stops at "Check before…" reads as shortened. A single word longer than the limit has no
// boundary to cut at and is cut where it must be.
export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const head = flat.slice(0, max - 1);
  // Whole words only: if the cut landed inside a word, back up to the space before it.
  const cutInsideWord = flat.charAt(max - 1) !== " ";
  const lastSpace = head.lastIndexOf(" ");
  const kept = cutInsideWord && lastSpace > 0 ? head.slice(0, lastSpace) : head;
  return `${kept.replace(/[\s,;:.\-—]+$/, "")}…`;
}

// How long a failed or expired job stays in the pill AFTER the user has seen it.
export const SEEN_CLEAR_MS = 60 * 60 * 1000;

// How long a DONE job stays in the pill after the user has seen it (M26). Short, because a done
// job asked nothing of the user: the minute is for finishing reading its result in the open list,
// not for being reminded of it. Tunable; the rule is "until seen", this is only the tail after.
export const DONE_SEEN_CLEAR_MS = 60 * 1000;
// How many jobs the open list shows. Older ones are not listed; nothing is deleted.
export const LIST_CAP = 10;

// How long each kind of job stays in the pill. THE PILL ONLY — leaving it deletes nothing:
// the job's record and its action-log rows are untouched (core/jobs/JobStore.ts).
//
//   running, queued, needs-you   while they are.
//   done                         UNTIL THE USER HAS SEEN IT, then DONE_SEEN_CLEAR_MS (M26). It
//                                used to fade after 8 s — safe while only the hotkey detached
//                                jobs, which left sends and creates behind. M25's outside click
//                                sends THINKING jobs here, often a summary whose result is the
//                                point, and live testing watched that result vanish unread.
//   cancelled                    BEFORE ANY STEP RAN: not at all. The user did that, and nothing
//                                happened; there is nothing to tell them. AFTER A STEP RAN (M27):
//                                like done — until seen, then DONE_SEEN_CLEAR_MS — with its own
//                                message, because something did happen.
//   failed, expired              UNTIL THE USER HAS SEEN IT, however long that takes — the
//                                pill stays red for a week if nobody opens it. "Seen" is the
//                                list being open with the job in it (`seenAt`, saved with the
//                                job). One hour after that it goes on its own.
//   interrupted                  until it is dismissed, and only then. It may say "may or may
//                                not have gone through", and that must not expire quietly.
//
// A dismissed job is gone at once, whatever it was.
//
// M38c: exported, and typed on only the fields it reads, because Clear history keeps exactly the
// jobs this shows (core/memory/clearHistory.ts). One rule, so the two cannot disagree: live
// finding F1 was a second, broader rule ("never dismissed") keeping weeks-old jobs.
export type PillFields = Pick<JobView, "kind" | "background" | "acknowledged" | "state" | "seenAt" | "stepsRun">;

export function isShown(job: PillFields, now: number): boolean {
  if (job.kind !== "work" || !job.background || job.acknowledged) return false;
  switch (job.state) {
    case "done":
      return job.seenAt === null || now - job.seenAt < DONE_SEEN_CLEAR_MS;
    case "cancelled":
      // Before any step ran: the user stopped it and nothing happened, so there is nothing to
      // tell them — not shown (M23). AFTER a step ran (M27): something did happen, and its own
      // message says what ("I'd already done step 1 of 2, but step 2 didn't run."), so it is
      // shown like a done job — until seen, then the same minute.
      return job.stepsRun > 0 && (job.seenAt === null || now - job.seenAt < DONE_SEEN_CLEAR_MS);
    case "failed":
    case "expired":
      return job.seenAt === null || now - job.seenAt < SEEN_CLEAR_MS;
    default:
      return true;
  }
}

// "Didn't finish": in the label's group and listed with it. A cancelled job reaches here only
// when it is shown — cancelled after a step ran (M27) — and it did not finish: it stopped partway.
const STOPPED: readonly JobState[] = ["failed", "interrupted", "expired", "cancelled"];

// M47c. What its routine's run adds ("Late: this was for 9:00 AM."), in front of what the row says.
function detailOf(job: JobView): string {
  const said = stateDetail(job);
  return job.note == null ? said : clip(`${job.note} ${said}`, DETAIL_CHARS);
}

function stateDetail(job: JobView): string {
  const where = job.total > 1 && job.step > 0 ? `Step ${job.step} of ${job.total}` : "";
  const tool = job.tool ?? "";
  // M44c. A task's step: what it is showing ("Step 3: Click View to open its menu."), or "Step 3 · pointTo" before
  // its narration. A task has no fixed length (total 0), so never "of 15".
  const taskStep = job.total === 0 && job.step > 0;
  const at = taskStep
    ? (job.says ?? `Step ${job.step} · ${tool}`)
    : [where, tool].filter((part) => part.length > 0).join(" · ");
  switch (job.state) {
    case "needs-you":
      if (job.waitingFor === "start") return "Ready. Press Start when you're at the screen.";
      return job.waitingFor === "foreground-only"
        ? `Needs you at the screen${at ? ` — ${at}` : ""}`
        : `Needs your OK${at ? ` — ${at}` : ""}`;
    case "queued":
      return "Queued — starts when a running job finishes";
    case "running":
      // CANCELLING (M27): cancel was pressed, but a step in flight finishes first (§5c). Until
      // M27 the row went on saying "Running" and offered Cancel again, so a press seemed to do
      // nothing. A job still planning has no step yet: it stops before its first one.
      if (job.cancelRequested) {
        return job.step > 0
          ? `Cancelling — finishing step ${job.step}${taskStep ? "" : ` of ${job.total}`}`
          : "Cancelling — stops before its first step";
      }
      return at.length > 0 ? `Running — ${at}` : "Working…";
    default: {
      const said = job.result ?? job.lines[job.lines.length - 1] ?? "";
      // TOO LATE (M27): Cancel was pressed during its last step, which finished; there was no
      // later step to stop. Done is the truth — the row says why the Cancel did not stop it.
      // In memory only: after a restart the same row reads as plain done, which is still true.
      if (job.state === "done" && job.cancelRequested) {
        return clip(`Finished before it could be cancelled — ${said}`, DETAIL_CHARS);
      }
      return clip(said, DETAIL_CHARS);
    }
  }
}

// What each row offers (M39d). The page draws the first as the row's button (Review…, Resume,
// Open) and the cancel or dismiss as the × it reveals; a row with no button has only the ×.
//
//   waiting        review (or resume, at the screen; or start, a routine's run), and × CANCELS it — the job is still live,
//                  so taking it out of the list means stopping it. "Cancelled. Nothing was sent."
//   running        × cancels it (none once cancelling: there is nothing more it could do).
//   ended          open shows its result in the island; × dismisses the row.
function actionsOf(job: JobView): PillAction[] {
  if (job.state === "needs-you") {
    return [job.waitingFor === "start" ? "start" : job.waitingFor === "foreground-only" ? "resume" : "review", "cancel"];
  }
  // No second cancel on a job already cancelling (M27): there is nothing more it could do.
  if (job.state === "running" || job.state === "queued") return job.cancelRequested ? [] : ["cancel"];
  return ["open", "dismiss"];
}

// What "Clear all" (M27's "Dismiss all") acts on: the rows LISTED right now that have ended and
// asked nothing — done, failed, expired. Never a running, queued or waiting job: it would have
// to be cancelled, and Clear all cancels nothing. Never an INTERRUPTED one: it may say "may or
// may not have gone through", which is why it stays until dismissed on its own (§5c), and a bulk
// button would let it go unread. Never a job past the list's cap: it is not on screen.
// A shown cancelled job (one cancelled after a step ran, M27) has ended and asked nothing: it is
// an ended row like done.
const DISMISS_ALL_STATES: readonly string[] = ["done", "failed", "expired", "cancelled"];

export function dismissAllTargets(items: readonly PillItem[]): string[] {
  return items
    .filter((item) => DISMISS_ALL_STATES.includes(item.state) && item.actions.includes("dismiss"))
    .map((item) => item.id);
}

// --- The compact notch (M39d) ---

// Which app a tool is about, for its icon. Fixed here from the registry's names, never from
// anything a job produced. A connector's tools are "<connector>__<tool>" (core/mcp/adapter.ts).
const SERVICE_OF: Readonly<Record<string, JobService>> = {
  sendMessage: "slack",
  sendReply: "gmail",
  readEmail: "gmail",
  readInbox: "gmail",
  draftReply: "gmail",
  createEvent: "calendar",
  moveEvent: "calendar",
  readSchedule: "calendar",
  addToPage: "notion",
  pointAt: "pointing",
};

export function serviceOfTool(tool: string | null): JobService {
  if (tool === null) return "app";
  if (tool.startsWith("linear__")) return "linear";
  if (tool.startsWith("github__")) return "github";
  return SERVICE_OF[tool] ?? "app";
}

// The verb beside a running job's spinner. Fixed words, by tool.
const VERB_OF: Readonly<Record<string, string>> = {
  sendMessage: "Sending",
  sendReply: "Sending",
  readEmail: "Reading",
  readInbox: "Reading",
  readSchedule: "Reading",
  recall: "Reading",
  summarize: "Summarizing",
  rewrite: "Writing",
  elaborate: "Writing",
  reviseDraft: "Writing",
  draftReply: "Drafting",
  addToPage: "Writing",
  createEvent: "Creating",
  moveEvent: "Moving",
};

function verbOf(tool: string | null): string {
  if (tool === null) return "Working";
  if (/__(?:create|save)_/.test(tool)) return "Creating";
  if (/__(?:list|search|get)_/.test(tool)) return "Reading";
  return VERB_OF[tool] ?? "Working";
}

function wordOf(job: JobView): { word: string; tone: CompactTone; spinner: boolean } {
  switch (job.state) {
    case "needs-you":
      // Named, as a routine's result is: nobody has just asked for it.
      if (job.waitingFor === "start") return { word: `Ready: ${clip(job.instruction, TITLE_CHARS)}`, tone: "amber", spinner: false };
      return {
        word: job.waitingFor === "foreground-only" ? "Needs you" : "Needs your OK",
        tone: "amber",
        spinner: false,
      };
    case "queued":
      return { word: "Queued", tone: "working", spinner: false };
    case "running":
      return job.cancelRequested
        ? { word: "Cancelling", tone: "working", spinner: true }
        : { word: verbOf(job.tool), tone: "working", spinner: true };
    case "done":
      // A routine's run names the routine (M47 F1): nobody has just asked, so "Answer ready" answers nothing. Cut short by the
      // page's own ellipsis.
      return { word: job.routineId == null ? "Answer ready" : `Routine: ${clip(job.instruction, TITLE_CHARS)}`, tone: "blue", spinner: false };
    case "failed":
      return { word: "Didn't work", tone: "red", spinner: false };
    case "expired":
      return { word: "Expired", tone: "red", spinner: false };
    case "interrupted":
      return { word: "Interrupted", tone: "red", spinner: false };
    case "cancelled":
      return { word: "Stopped partway", tone: "red", spinner: false };
  }
}

// Most urgent first: waiting, then what did not finish, then running, then done.
function urgency(job: JobView): number {
  if (job.state === "needs-you") return 0;
  if (STOPPED.includes(job.state)) return 1;
  if (job.state === "running" || job.state === "queued") return 2;
  return 3;
}

function modeOf(job: JobView): Exclude<PillMode, "hidden" | "notice"> {
  const rank = urgency(job);
  return rank === 0 ? "needs-you" : rank === 1 ? "failed" : rank === 2 ? "running" : "done";
}

// The most urgent shown job, the most recently changed of equals.
function topJob(state: PillState): { job: JobView; others: number } | null {
  const shown = state.jobs.filter((job) => isShown(job, state.now));
  const [top] = [...shown].sort((a, b) => urgency(a) - urgency(b) || b.updatedAt - a.updatedAt);
  return top === undefined ? null : { job: top, others: shown.length - 1 };
}

const noticeNow = (state: PillState): string | null =>
  state.notice !== null && state.now < state.notice.until ? state.notice.text : null;

// What the compact notch says, without `full` (which depends on when it last changed). A
// NOTICE, while the list is closed, takes the word: it is the latest thing that happened.
function compactLabel(state: PillState): (Omit<PillCompact, "full"> & { id: string }) | null {
  const notice = noticeNow(state);
  const top = topJob(state);
  if (notice !== null && (!state.expanded || top === null)) {
    return { id: "notice", service: null, word: notice, tone: "grey", spinner: false, more: top === null ? 0 : top.others + 1 };
  }
  if (top === null) return null;
  return { id: top.job.id, service: serviceOfTool(top.job.tool), ...wordOf(top.job), more: top.others };
}

export function pillView(state: PillState): PillView {
  const shown = state.jobs.filter((job) => isShown(job, state.now));
  const label = compactLabel(state);
  const top = topJob(state);
  const mode: PillMode = label === null ? "hidden" : top === null ? "notice" : modeOf(top.job);
  const compact: PillCompact | null =
    label === null
      ? null
      : {
          service: label.service,
          word: label.word,
          tone: label.tone,
          spinner: label.spinner,
          more: label.more,
          full: state.islandUp !== true && state.labelUntil !== null && state.now < state.labelUntil,
        };

  // Waiting first, then what did not finish, then the rest — the order someone opening the
  // list needs them in.
  const rank = (job: JobView): number =>
    job.state === "needs-you" ? 0 : STOPPED.includes(job.state) ? 1 : 2;
  // THE LIST IS CAPPED (`LIST_CAP`): the ten most recent. A job that is waiting for the user
  // is never the one left off — it is listed ahead of any job that has merely ended, however
  // old it is, because the list is the only place it can be answered from. A job past the cap
  // is still counted in "+N", still in the store, and is listed again as the ones in front of
  // it clear; it is not "seen" until then.
  const listed = [...shown]
    .sort((a, b) => Math.min(rank(a), 1) - Math.min(rank(b), 1) || b.updatedAt - a.updatedAt)
    .slice(0, LIST_CAP);
  const items = listed
    .sort((a, b) => rank(a) - rank(b) || a.updatedAt - b.updatedAt)
    .map((job) => ({
      id: job.id,
      title: clip(job.instruction, TITLE_CHARS),
      state: job.state,
      detail: detailOf(job),
      actions: actionsOf(job),
      service: serviceOfTool(job.tool),
    }));
  const expanded = state.expanded && shown.length > 0;

  return {
    mode,
    compact,
    // Only ever while something is actually waiting: a pulse outliving the wait would be
    // pointing at nothing.
    pulse: mode === "needs-you" && state.pulseUntil !== null && state.now < state.pulseUntil,
    expanded,
    muted: state.muted,
    items,
    ...(expanded && dismissAllTargets(items).length > 0 ? { dismissAll: true } : {}),
    notice: noticeNow(state),
    ...(expanded && state.contentHeight !== null ? { contentHeight: state.contentHeight } : {}),
  };
}

// What "Open" shows in the island for a row that has ended (M39d): the job's own result, as the
// run left it, with the look its ending calls for. Null when there is nothing to show.
export function openedResult(job: Pick<JobView, "state" | "result" | "lines" | "note">): { text: string; look: ResultLook } | null {
  const said = job.result ?? job.lines[job.lines.length - 1] ?? null;
  if (said === null || said.trim().length === 0) return null;
  const text = job.note == null ? said : `${job.note}\n\n${said}`;
  switch (job.state) {
    case "done":
      return { text, look: ANSWER };
    case "failed":
    case "interrupted":
      return { text, look: { kind: "error" } };
    case "expired":
    case "cancelled":
      return { text, look: { kind: "cantDo" } };
    default:
      return null;
  }
}

// --- Where it goes ---

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

// Is this screen point inside this rectangle? (The pointer, and the jobs notch's window.) Edges
// on the left and top are inside; on the right and bottom, outside — the usual half-open box.
export function isPointInRect(point: { x: number; y: number }, rect: Rect): boolean {
  return (
    point.x >= rect.x &&
    point.x < rect.x + rect.width &&
    point.y >= rect.y &&
    point.y < rect.y + rect.height
  );
}

// The compact notch's body (M39d): shorter than the island's one row, and (M39i: folded to its dot
// while the island is up) narrower than its narrowest state, so the island always covers it
// (`jobsNotchFitsUnderIsland`, M39a change 4).
export const JOBS_NOTCH_HEIGHT = 34;
// With the full label, and folded to the icon and a dot.
export const JOBS_NOTCH_FULL_WIDTH = 280;
export const JOBS_NOTCH_DOT_WIDTH = 96;
// The open list under it, and the gap between them.
export const JOBS_LIST_WIDTH = 360;
export const JOBS_LIST_GAP = 6;
const JOBS_ROW_HEIGHT = 72;
const JOBS_LIST_CHROME = 48;
const JOBS_MAX_HEIGHT = 440;

// The window before anything has been drawn: the compact notch with its full label.
export const JOBS_NOTCH_START: Size = windowSizeFor({ width: JOBS_NOTCH_FULL_WIDTH, height: JOBS_NOTCH_HEIGHT });
// What the jobs notch is while the island is up (M39i): the icon and a dot.
export const JOBS_NOTCH_UNDER_ISLAND: Size = windowSizeFor({ width: JOBS_NOTCH_DOT_WIDTH, height: JOBS_NOTCH_HEIGHT });

// The island's smallest shape: its narrowest state's floor at one row (core/notch/shape.ts).
export function smallestIslandWindow(): Size {
  const narrowest = Math.min(...Object.values(NOTCH_WIDTH_RANGE).map((range) => range.min));
  return windowSizeFor({ width: narrowest, height: NOTCH_ROW });
}

// THE ISLAND'S SMALLEST SHAPE CONTAINS THE JOBS NOTCH UNDER IT (M39a change 4): both are centred at
// the top of the same work area, so the island covers the jobs notch exactly when it is at least
// as wide and as tall. If it ever were not, the jobs notch would show beside the island. M39i:
// under the island the jobs notch is its dot (`islandUp`), so it is the dot that must fit.
export function jobsNotchFitsUnderIsland(): boolean {
  const island = smallestIslandWindow();
  return JOBS_NOTCH_UNDER_ISLAND.width <= island.width && JOBS_NOTCH_UNDER_ISLAND.height <= island.height;
}

// How big the jobs notch is drawn: exactly the shape (M39a change 2). Closed: the compact
// notch, wide for the full label or narrow for the dot. Open: the list under it, AS TALL AS ITS
// CONTENT up to a ceiling — the page measures it and reports the window height it needs
// (`contentHeight`); before it has, an estimate from the row count stands in.
export function jobsNotchSize(
  view: Pick<PillView, "expanded" | "items" | "contentHeight" | "compact">,
): Size {
  const full = view.expanded || view.compact?.full === true;
  const notch = windowSizeFor({ width: full ? JOBS_NOTCH_FULL_WIDTH : JOBS_NOTCH_DOT_WIDTH, height: JOBS_NOTCH_HEIGHT });
  if (!view.expanded) return notch;
  const estimated =
    JOBS_NOTCH_HEIGHT + JOBS_LIST_GAP + JOBS_LIST_CHROME + Math.max(1, view.items.length) * JOBS_ROW_HEIGHT;
  const wanted = typeof view.contentHeight === "number" ? view.contentHeight : estimated;
  const height = Math.max(notch.height, Math.min(JOBS_MAX_HEIGHT, Math.ceil(wanted)));
  return { width: Math.max(JOBS_LIST_WIDTH, notch.width), height };
}

// M41 F2. The jobs notch's window: as wide as it can ever be (the open list), as tall as what is
// drawn, so its left edge never moves. What is drawn and takes clicks is an outline inside it, as
// the island's is (core/island.ts, M41 F1). Centred windows that changed width showed the old
// picture up to 118 DIP off centre for a frame, 10 of 42 changes (scripts/jobs-notch-show-recon.cjs).
export function jobsNotchWindow(workArea: Rect, size: Size): Rect {
  return jobsNotchBounds(workArea, { width: Math.max(JOBS_LIST_WIDTH, JOBS_NOTCH_START.width), height: size.height });
}

// A rectangle at the jobs notch's place: the TOP CENTRE of a display's WORK AREA, against its top edge,
// exactly where the island goes (core/island.ts islandBounds, the same centring) so the island
// covers it.
//
// Everything here is in DIP, which is the space electron reports a work area in and the space
// it places a window in. THERE IS NO SCALE FACTOR IN THIS FUNCTION, and that is deliberate
// (core/types.ts, `DisplayBounds`): at 100%, 150% and 200% the same work area in DIP gives the
// same answer. The work area's own origin is carried through, because a second monitor's does
// not start at (0, 0) — it may be negative. A window larger than the work area is shrunk to fit.
export function jobsNotchBounds(workArea: Rect, size: { width: number; height: number }): Rect {
  const width = Math.max(1, Math.min(Math.round(size.width), workArea.width));
  const height = Math.max(1, Math.min(Math.round(size.height), workArea.height));
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.round(workArea.y),
    width,
    height,
  };
}
