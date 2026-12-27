// Shared contracts for the core brain. Everything the planner, registry, tools, LLM,
// memory, and action log agree on lives here so there are no import cycles.
//
// /core is OS-agnostic: it imports the OSShell contract TYPE-ONLY (OSShell.ts has no
// electron import), which keeps /core free of electron per spec.md §10.
import type { RoutineKeeper } from "./routines/draft.ts";
import type { ResultSource } from "./resultLinks.ts";
import type { SearchAnswer } from "./llm/searchResponse.ts";
import type {
  CapturedContext,
  LocalAction,
  OSShell,
} from "../main/shell/OSShell.ts";
import type { DraftStore } from "./draft.ts";
import type { Screenshot } from "./screen/screenshot.ts";
import type { FrontAppFacts } from "./screen/frontApp.ts";
import type { LLMPurpose } from "./llm/usage.ts";
import type { SpokenText } from "./speech.ts";
import type { SpeechStore } from "./speechStore.ts";
import type { TaskInstead } from "./webRequest.ts";
import type { Risk, ToolRisk } from "./risk.ts";
import type { Feature } from "./setup.ts";
import type { TaskStepDeps } from "./task/engine.ts";

export type { CapturedContext, LocalAction };
// Re-exported so a tool can name its own tier without reaching past this file for one type.
export type { Risk };

// --- Tool schemas (what the LLM sees) ---

// A minimal JSON Schema for a tool's input object. Kept typed (no `any`).
export interface JSONSchema {
  type: "object";
  properties: Record<string, unknown>;
  required?: string[];
  // M19. Set to false by connector tools (core/mcp/), whose arguments are validated against the
  // schema in code: an argument that is not listed must not reach someone else's server.
  additionalProperties?: boolean;
}

// The public description of a tool, shown to the LLM for tool-calling.
export interface ToolSchema {
  name: string;
  description: string;
  inputSchema: JSONSchema;
}

// Arguments the LLM proposes for a tool call.
export type ToolInput = Record<string, unknown>;

// --- The LLM behind an interface (real: Anthropic; test: a fake) ---

// One step of a chained plan (M17) — a tool the model has already committed to, in a fixed
// position, with the arguments it proposed for that position.
//
// `arguments` is NOT the final input. A string argument may carry a `{stepN}` placeholder,
// substituted with step N's real result by `core/chain.ts` at the moment execution reaches this
// step — after the steps before it have actually run, and before this step's own gate fires.
// That ordering is the whole safety property: the user is never asked to approve an argument
// that was guessed, and the model is never consulted again once the plan is fixed.
export interface PlannedStep {
  tool: string;
  arguments: ToolInput;
  // A short phrase for the plan preview ("add it to your Notion page"). Model-authored TEXT,
  // never a model-authored action — it is displayed and spoken, and nothing reads it back.
  // Deliberately allowed to be vaguer than the eventual real action, because a later step's
  // real argument is not known yet when the plan is narrated.
  describe: string;
}

export type ToolChoice =
  | { kind: "tool"; name: string; input: ToolInput }
  // Several tools, in a fixed order, from ONE planning call (M17). Not an agent loop: the model
  // decides the whole sequence here and is never asked again, so the step count is known before
  // anything runs and every step is gated by the same per-tool machinery a single call is.
  //
  // A separate variant rather than a one-element-or-many `tool`, because the single-step path is
  // the overwhelmingly common one and must stay exactly what it was — a chain narrates itself
  // up front and can stop half-finished, and neither of those should be reachable by an
  // instruction that only ever meant one action.
  | { kind: "plan"; steps: PlannedStep[] }
  // M44b. A task of several steps (core/task/meta.ts): the goal, as the model put it, and the mode it asked for.
  // The planner runs it through the bounded task loop (core/task/engine.ts), and code may only turn "do" into
  // "show" (core/task/mode.ts).
  | { kind: "task"; goal: string; mode: "show" | "do" }
  | { kind: "none"; text: string | null }
  // The model answered with SEVERAL separate tool calls instead of one tool or one `plan`
  // (a native "parallel" batch). Not a decision this app can run: the calls carry no order and
  // no way to pass one's result to the next. Its own variant, not a `none` with a sentence in
  // it, because the planner does two things with it that it must not do for a decline: ask
  // once more for a plan, and record WHICH tools were named. Names only — never arguments.
  | { kind: "multiple"; tools: string[] }
  // The model never reached an answer — it hit its token ceiling first. Distinct from
  // "none" on purpose: "I decline" and "I ran out of room" are different facts, and
  // collapsing them makes a budget failure look like a missing capability. Reasoning
  // models spend from the same budget the tool call has to fit in, so this is reachable.
  | { kind: "incomplete"; reason: string };

export interface LLMClient {
  // Pick one tool from the menu (or decline). `previousTurn` is the single most recent
  // logged action (or null) — the one piece of state the planner carries between
  // instructions, so a bare correction ("no, I meant...") has something to resolve against.
  chooseTool(
    instruction: string,
    context: CapturedContext,
    tools: ToolSchema[],
    previousTurn: ActionLogEntry | null,
    // What this call is for, for the usage log ONLY (core/llm/usage.ts) — it is never sent to
    // the model and changes nothing about the request. Absent means "planning".
    purpose?: LLMPurpose,
    // M36. Up to two turns BEFORE `previousTurn`, oldest first (core/recentTurns.ts), so a
    // follow-up question has the conversation it follows. Absent or empty: exactly as before.
    earlierTurns?: readonly ActionLogEntry[],
  ): Promise<ToolChoice>;
  // Free-form generation used inside tool handlers (e.g. summarize). `purpose` is the same
  // usage-log label; absent means an unlabelled "complete".
  //
  // M36. `image`: a screenshot to send with the request (the pointing chooser's look at the
  // screen). Absent or null sends text only, exactly as before.
  //
  // `onText` hears the text while it is being written, from its beginning each time (core/earlySpeech.ts). It changes nothing about the
  // request's words or the answer returned, and a client may ignore it: then the answer is spoken when it is whole.
  complete(system: string, user: string, purpose?: LLMPurpose, image?: Screenshot | null, onText?: (soFar: string) => void): Promise<string>;
}

// --- The one external connector (spec §2), behind an interface like LLMClient ---

export interface SendResult {
  ok: boolean;
  error?: string;
  // When `ok` is false: did anything reach the channel? (M22.) A failure BEFORE the post — the
  // channel was not found, Slack refused the request outright — is `not_sent`, and trying again
  // is safe. A post that went out and was never confirmed (a timeout, a 5xx, an unreadable
  // reply) is `maybe_sent`, and trying again may post it twice. Absent: the sender does not say
  // (the webhook sender, as it always has).
  outcome?: "not_sent" | "maybe_sent";
}

export interface MessageSender {
  send(channel: string, text: string): Promise<SendResult>;
  // The channel this sender ACTUALLY posts to, when that is fixed and known — or null/absent
  // when it is not known.
  //
  // It exists because of what a Slack app webhook is: a URL bound to the one channel it was
  // created for, which ignores the `channel` passed to `send`. So "where did this go?" cannot
  // be answered from the channel the user asked for; only the sender can say, and only if it
  // has been told (SLACK_WEBHOOK_CHANNEL). Every text that names a destination reads this,
  // never the asked channel (core/tools/sendMessage.ts).
  readonly postsTo?: string | null;
  // How this sender decides where a message goes (M22). "webhook": the webhook's own channel,
  // whatever is asked for. "bot": the channel asked for, looked up in Slack's own list. Absent is
  // read as "webhook" — the only kind there was before.
  readonly mode?: "webhook" | "bot";
}

// --- Which Slack channels exist (M22), behind an interface like MessageSender ---

// A Slack conversation ID ("C0123456789"), as Slack's own channel list reported it.
//
// BRANDED, for the reason `ScreenRect` is (below): a channel NAME and a channel ID are both
// strings, and the expected bug of this milestone is passing one where the other belongs — a
// name the model wrote reaching the send call as if it were an ID. The phantom field cannot be
// produced by a literal, so the only way to hold a `ChannelId` is to have been handed one by a
// `ChannelDirectory`, which takes it from the list and never from its input.
declare const CHANNEL_ID_BRAND: unique symbol;

export type ChannelId = string & { readonly [CHANNEL_ID_BRAND]: "ChannelId" };

export interface ChannelInfo {
  id: ChannelId;
  // Slack's own name for it, without the "#": what the user is shown.
  name: string;
  isPrivate: boolean;
}

// Why the directory could not answer. A FIXED SET OF CODES, never free text: a failure here is
// worded by whoever shows it, and nothing an HTTP client or Slack wrote can ride along — an
// error message is allowed to quote the request it failed to send, token included.
export type DirectoryFailure =
  | "no_token" // no bot token configured; nothing was asked
  | "auth" // Slack rejected the token
  | "network" // the request did not get an answer: DNS, connection, TLS
  | "timeout" // a request, or the whole refresh, ran out of time
  | "rate_limited"
  | "slack_error" // Slack answered with a failure this code does not single out
  | "bad_response" // an answer that could not be read, or a list that never ended
  | "ambiguous"; // two channels share the name asked for; neither is picked

export type ChannelLookup =
  | { ok: true; channel: ChannelInfo }
  // Slack answered and has no channel by that name. `suggestions` are NAMES, at most three,
  // never IDs.
  | { ok: false; reason: "not_found"; suggestions: string[] }
  // The question could not be answered. Never "not found": not knowing is not the same fact.
  | { ok: false; reason: "unavailable"; failure: DirectoryFailure };

export interface ChannelDirectory {
  // The channel this name means, exactly — "#help", "help" and "HELP" are one name. NEVER
  // REJECTS: every failure is a returned `unavailable`, so a caller cannot mistake an exception
  // for an answer or let one escape with a message nobody vetted.
  resolve(input: string): Promise<ChannelLookup>;
}

// --- Speech to text, behind an interface like LLMClient / MessageSender (M7) ---

// A captured recording, already in the one format the transcriber wants: 16 kHz mono
// 16-bit PCM WAV. Normalizing at the capture site (the renderer) keeps every Transcriber
// implementation free of resampling concerns.
export interface AudioClip {
  wav: Uint8Array;
  durationMs: number;
}

export interface Transcriber {
  // Speech → text. Throws (never returns a sentinel) when transcription fails; returns
  // an empty string when the audio held no speech.
  transcribe(clip: AudioClip): Promise<string>;
}

// --- Text to speech, behind an interface like Transcriber (M14) ---

export interface SpeechSynthesizer {
  // Text → one utterance as WAV bytes, header included. Throws (never returns a sentinel) when
  // synthesis fails — including on empty input, which the real engine exits non-zero on rather
  // than treating as silence.
  //
  // Deliberately NOT an AudioClip. That type's contract is "16 kHz mono, the one format the
  // transcriber wants", and Piper's medium voices are 22.05 kHz; reusing it would be a lie
  // about the shape of the thing. The WAV header carries the rate, so the player can just read
  // it, and a future ElevenLabs implementation returns whatever IT produces without either side
  // pretending to be the microphone path.
  synthesize(text: string): Promise<Uint8Array>;
}

// --- The browser surface (M10), behind an interface like MessageSender / Transcriber ---

// One email as the app sees it. Deliberately flat and app-neutral: nothing here says "Gmail",
// so the writing side (core/compose.ts) never learns which client the message came out of.
export interface EmailMessage {
  subject: string | null;
  from: string | null;
  fromName: string | null;
  to: string | null;
  body: string;
}

// Acting inside a live Gmail tab, split by what each operation costs if it goes wrong — the
// tiers in core/risk.ts. Implementations must fail loudly rather than guess: every method here
// either does exactly the named thing or throws with a human-readable reason.
export interface GmailSurface {
  readOpenEmail(): Promise<EmailMessage>; // SAFE — read-only
  // SAFE. Is there exactly one message open that `readOpenEmail` could read right now? (M19)
  //
  // The one method here that NEVER THROWS, and that is its contract: it exists to give the
  // planner a hint before it plans, on every instruction, including the ones that have nothing
  // to do with email. No Chrome, no Gmail tab, nothing open, two tabs that both match — every
  // one of those is simply "false". It returns a boolean and nothing else: no subject, no
  // sender. What an email says is its author's text, and it does not belong in the prompt that
  // decides what the app does (spec §5b, "tool results are data").
  hasOpenEmail(): Promise<boolean>;
  openReplyBox(): Promise<void>; // CAUTION — no undo, low stakes
  readComposeText(): Promise<string | null>; // SAFE — null when no compose box is open
  // SAFE. Read from the COMPOSE box, not from the original email: the confirm dialog must name
  // who the reply will actually reach, which is not always who wrote to you.
  readComposeRecipients(): Promise<string | null>;
  setComposeText(text: string): Promise<void>; // CAUTION
  // DANGEROUS. The planner's confirm gate is the only thing that may lead here — no handler
  // calls this without having passed it.
  clickSend(): Promise<void>;
}

// --- The Notion surface (M11), behind an interface like GmailSurface ---

// One Notion page as the app sees it. Deliberately flat, like EmailMessage: nothing here says
// "Chrome" or "CDP", so the writing side (core/composeNote.ts) never learns which browser
// layer the page came out of.
export interface NotionPage {
  title: string | null;
  url: string;
  body: string;
}

// Acting inside a live Notion tab. Two methods, not six — the narrowness IS M11's finding:
// Notion has no staging area and no send action, so there is nothing corresponding to
// GmailSurface's openReplyBox/readComposeText/readComposeRecipients/clickSend. Appending is
// the only mutation this app gets a safe, honest shape for (core/risk.ts's `caution` tier;
// core/notion/notionScript.ts's append-only invariant).
export interface NotionSurface {
  readOpenPage(): Promise<NotionPage>; // SAFE — read-only
  // CAUTION. Appends only — MUST NEVER replace, delete, or reorder anything already on the
  // page. That is the one rule notionScript.ts exists to enforce.
  appendToPage(text: string): Promise<void>;
}

// --- The calendar surface (M13), behind an interface like GmailSurface / NotionSurface ---

// One calendar event as the app sees it. Flat and vendor-neutral, like EmailMessage and
// NotionPage: nothing here says "Google", so the tools never learn whose API it came out of.
//
// This is also the first surface that is an API rather than a browser. That is not a change of
// principle — it is the same reasoning that made Slack an API: there is no live, editable draft
// box to put words in, only structured data, so there is nothing a DOM would buy.
export interface CalendarEvent {
  id: string;
  title: string;
  // ISO instant with offset for a timed event; YYYY-MM-DD when `allDay`.
  start: string;
  // For an all-day event this is the INCLUSIVE last day. Google's wire format makes it
  // exclusive (a one-day event on the 26th ends on the 27th); that is normalized away at the
  // mapping boundary so this field means one thing everywhere above it.
  end: string;
  allDay: boolean;
  // OTHER people's email addresses — never the user's own. This is what decides the risk tier
  // of createEvent/moveEvent, so it has to mean "who would be emailed about this", not "who is
  // listed on it". Google includes the organizer in its own attendee list, so a naive mapping
  // would make every solo event look like it had a guest and quietly gate everything.
  attendees: string[];
  // An instance of a recurring series. M13 REFUSES to move one — instance-vs-series is a real
  // choice with a real wrong answer, and guessing it is worse than declining.
  recurring: boolean;
}

// What createEvent asks for. No `allDay`: M13 writes timed events only, so `start`/`end` are
// always ISO instants here. Reading handles all-day events; writing declines them (spec §6c).
export interface EventDraft {
  title: string;
  start: string;
  end: string;
  attendees: string[];
}

// Acting on the user's primary calendar. Every method either does exactly the named thing or
// throws with a human-readable reason — same contract as GmailSurface and NotionSurface.
//
// The tiers on the two writing methods are NOT fixed: they depend on whether that particular
// event has guests (core/risk.ts's RiskPolicy). Both read methods exist partly to answer that
// question before anything is gated.
export interface CalendarSurface {
  // SAFE. The calendar's OWN timezone, used to display times the way the user sees them in
  // Google Calendar. Not the same thing as the user's local zone, which is what the planner
  // prompt carries (spec §5) — usually identical, never assumed to be.
  calendarTimeZone(): Promise<string>;
  listUpcoming(from: string, to: string, limit: number): Promise<CalendarEvent[]>; // SAFE
  // SAFE. Zero or many matches is not an answer — the caller REFUSES rather than picking one,
  // the same default-deny rule gmailScript.ts applies to buttons.
  findEvent(query: string, from: string, to: string): Promise<CalendarEvent[]>;
  getEvent(id: string): Promise<CalendarEvent>; // SAFE
  // CAUTION with no attendees, DANGEROUS with them — there is no separate "send" step to gate,
  // because guests are emailed the moment this returns.
  createEvent(draft: EventDraft): Promise<CalendarEvent>;
  // Same split, decided by the guests on the event BEING MOVED.
  moveEvent(id: string, start: string, end: string): Promise<CalendarEvent>;
}

// --- The screen (M15), behind an interface like GmailSurface / CalendarSurface ---

// One display, in DIP (device-independent pixels) — the coordinate space the OS positions
// windows in, and therefore the space a pointer overlay has to be placed in.
//
// NOTE WHAT IS STILL DELIBERATELY ABSENT: `scaleFactor`. Recon measured this machine at
// 1280x720 DIP with a scaleFactor of 1.5, on a 1920x1080 native panel. A `scaleFactor` field
// sitting in this type would be an invitation to write `x / scaleFactor` — and M15 measured
// exactly why that is a trap: it is correct at native resolution and quietly wrong the moment
// anything is rescaled. It is left out so that bug cannot be spelled.
//
// M16 ADDS THE NATIVE PIXEL SIZE, WHICH IS NOT THE SAME CONCESSION. UI Automation reports
// `BoundingRectangle` in NATIVE PIXELS (measured — see scripts/uia-recon.ps1), and the overlay
// places windows in DIP, so a real mapping is needed between them. Carrying the two SIZES
// rather than the RATIO between them keeps the existing discipline intact: every mapping in
// this codebase is derived from the two spaces it actually spans, at the moment it is needed —
//
//     native px → DIP :  display.width / display.nativeWidth
//
// — which is the same shape as the mapping the vision path derived (`display.width /
// shot.width`). One idiom, no stored ratio to go stale, and still no way to spell the bug.
export interface DisplayBounds {
  id: number;
  // Position and size in DIP — where the overlay has to be placed.
  x: number;
  y: number;
  width: number;
  height: number;
  // The same display's true ORIGIN and SIZE in physical pixels — the space UIA answers in (M16).
  //
  // THE ORIGIN IS NOT `x * scaleFactor`, AND THAT IS THIS MILESTONE'S VERSION OF M15's TRAP.
  // On the machine everything here was measured on there is one display at DIP (0,0), so
  // `0 * 1.5 === 0` and the wrong formula passes every test that exists. It breaks on a second
  // monitor, where each display has its own scale factor and the physical origin of the one on
  // the right is NOT its DIP origin times its own scale. Same shape as M15's `x / scaleFactor`:
  // correct in the configuration it was written against, silently wrong elsewhere, and it fails
  // by putting a confident marker on the wrong screen rather than by throwing.
  //
  // So these come from the OS (`screen.dipToScreenPoint`), never from arithmetic. See
  // src/main/screen/WindowsScreen.ts.
  nativeX: number;
  nativeY: number;
  nativeWidth: number;
  nativeHeight: number;
}

// A rectangle in SCREEN DIP, as the overlay needs it.
//
// BRANDED, AND THAT IS THE POINT (M16.6). M15 gave this a separate name from `ElementBox` (deleted at M16.10) and
// argued "two names make that visible at the call site" — but a name is documentation, not
// enforcement. TypeScript is structural: `ElementBox`, `NativeRect` and this were all
// `{x,y,width,height}`, so passing any one where another belonged compiled silently. That is
// precisely the milestone's #1 expected bug, and it produced no error at all.
//
// The phantom `__dip` field cannot be forged by a literal, so the ONLY way to obtain a
// `ScreenRect` is through `core/screen/geometry.ts`'s `toScreenRect`. Handing UIA's native
// pixels straight to the overlay — the exact 1.5x mistake — is now a compile error rather than
// a marker in the wrong place. Nothing reads the field at runtime; it does not exist there.
declare const DIP_BRAND: unique symbol;

export interface ScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
  readonly [DIP_BRAND]: never;
}

export interface PointerTarget {
  rect: ScreenRect;
  // What the app believes it is pointing at, shown beside the marker. The user's own check on
  // the model's answer: if the label says "Send" and the marker is on "Discard", they can see
  // that before clicking anything.
  label: string;
  // M39f. A button on the taskbar, drawn the taskbar's way (core/screen/flight.ts): the cursor's
  // tip on the box's right edge and the tag above. Absent for a window's control.
  surface?: "taskbar";
  // M44c. A walkthrough step's box ("Show me"): drawn at once, with no voice to wait for (a step is shown, not
  // spoken), and held until the step takes it away (`clearPointer`), with no 15 s dismiss: her press ends it.
  hold?: true;
}

// Drawing on the screen, and knowing which display a rectangle falls on. Implemented in `/main`
// (it needs electron) but DECLARED here, because it is a dependency a tool reaches through
// `ToolDeps` — the GmailSurface/NotionSurface/CalendarSurface shape.
//
// IT NO LONGER CAPTURES ANYTHING (M16.10). `capture()` existed for one caller — the vision
// grounding this milestone replaced — and went with it. What is left is the overlay and the
// display lookup that feeds the coordinate conversion. `setContentProtection` stays on the
// overlay window regardless: it is what stops one marker appearing in a screenshot some OTHER
// application takes, which was never a vision-specific concern.
export interface ScreenSurface {
  // REVERSIBLE. Draw the marker. It NEVER clicks, never moves the real cursor, and never
  // takes focus — the whole premise of this milestone is that the human is the one who clicks.
  point(target: PointerTarget): Promise<void>;
  // Take it away. Safe to call when nothing is showing, and safe to call twice.
  clearPointer(): void;
  // SAFE. Which display does this NATIVE-pixel rectangle fall on, and what are its two
  // coordinate spaces? (M16)
  //
  // The lookup lives behind the surface because it needs the OS, but the CONVERSION it feeds
  // stays in `/core` where it is testable — the opposite of the tempting arrangement, which
  // would be to hand the surface a native rect and let `/main` do the arithmetic somewhere no
  // test can reach it.
  //
  // It takes a native rect rather than returning "the current display" because on a
  // multi-monitor desktop those are different questions: the window being read may not be on
  // the display the cursor is on, and picking the wrong one puts the marker on the wrong screen.
  displayForNative(rect: NativeRect): Promise<DisplayBounds>;
}

// --- The window's controls (M16), behind an interface like GmailSurface / CalendarSurface ---
//
// THE INVERSION THIS MILESTONE EXISTS FOR. M15 asked a vision model both WHICH control the user
// meant and WHERE it is, and live testing found it answering the second question wrong in a
// specific, dangerous way: not imprecise, but the wrong control entirely — one tab over on a tab
// label, ~208px onto a neighbouring icon on a toolbar. That is the one place in this codebase
// where "the LLM proposes, the planner disposes" was broken, and no amount of prompt or
// threshold tuning closes it (published 2026 benchmarks put the strongest models near 31% strict
// point-in-box accuracy against ~97% human, worst on exactly the small, dense targets a desktop
// is made of).
//
// So coordinates stop coming from the model. UI Automation enumerates the window's controls with
// EXACT rects; code filters and numbers them; the model's entire output surface is one integer.
// An integer cannot be off by 208 pixels. It can be the WRONG integer — a semantic error, which
// is the error class models are actually good at, and one the user can see in the label drawn
// beside the marker.

// A rectangle in NATIVE SCREEN PIXELS, as UI Automation reports `BoundingRectangle`.
//
// A third rect type, and deliberately its own name rather than a reuse of `ScreenRect`
// (DIP, what the overlay wants) or the deleted `ElementBox` (image pixels, the vision path's).
// M15 made this call first and it was the right one: the entire expected class of bug here is
// one rect type being passed where another belongs, and separate names make that visible at the
// call site instead of at the moment a marker lands 1.5x away from the button.
export interface NativeRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

// One control, exactly as UIA describes it — transcribed, not interpreted.
//
// `offscreen` is carried even though it is also used as a filter, because it is NOT sufficient
// on its own: recon measured a MINIMIZED Notepad reporting `IsOffscreen = false` on all 39 of
// its elements, with rects around (-31991, -31890). Anything reading this field needs the
// window rect too. See core/screen/elements.ts.
export interface UiElement {
  // UIA's `Name`. The property the model does its matching against; empty for a great many
  // elements, which is why the filter drops them rather than trying to invent one.
  name: string;
  // `ControlType.ProgrammaticName` with the "ControlType." prefix stripped: "Button",
  // "MenuItem", "TabItem", "Group"... Reported to the model as context, never used to exclude —
  // recon found VS Code's activity-bar icons are `Group`, not `Button`, so a control-type
  // allowlist drops real targets.
  controlType: string;
  rect: NativeRect;
  enabled: boolean;
  offscreen: boolean;
  focusable: boolean;
  // UIA's `AutomationId` — stable across locales where `Name` is not. Carried for diagnostics
  // and for future disambiguation; not currently shown to the model.
  automationId: string;
}

// One enumeration of one window, at one moment.
//
// Scoped to a SINGLE window rather than the desktop, which is what keeps the candidate list at
// the 26-97 entries recon measured, and what keeps names unambiguous — "New" is a Notepad tab
// AND an Explorer button, but within one window it is neither.
export interface WindowElements {
  windowTitle: string;
  // Win32 class name. Load-bearing, not diagnostic: it is trigger A of the settle check
  // (core/screen/settle.ts) — `Chrome_WidgetWin_1` marks the Chromium/Electron windows recon
  // measured populating their accessibility tree lazily.
  windowClass: string;
  // The window's own bounds, in native pixels. The filter intersects every element against
  // this, because `offscreen` does not catch a minimized window (see UiElement above).
  windowRect: NativeRect;
  elements: UiElement[];
}

// The cheap half of the surface: how many controls are there right now, and what kind of window
// is this? Measured at 46-80ms against full enumeration's 200-850ms, which is what makes the
// settle check in core/screen/settle.ts affordable to run inside a live "point at X" turn.
export interface WindowProbe {
  count: number;
  windowClass: string;
}

// A filtered, de-duplicated, numbered control — what the model actually sees.
export interface Candidate {
  // 1-based, and the ONLY thing the model ever answers with.
  number: number;
  name: string;
  controlType: string;
  // A coarse position phrase ("the top left"), COMPUTED BY CODE from `rect` and handed to the
  // model as context. This is what lets someone say "the button next to the address bar" and be
  // understood — the model READS position and never REPORTS it, which is the whole inversion in
  // one field.
  position: string;
  // Whether the control can actually be used right now (M16.11).
  //
  // Disabled controls are KEPT as candidates rather than filtered out, and that is a change of
  // mind with a live finding behind it. They used to be dropped, which meant asking for a
  // greyed-out button produced "I couldn't find it among the 70 controls I can see" — a sentence
  // that says the thing is not there, when it is there and simply cannot be clicked. Two
  // different facts deserve two different answers; the model needs to see the control to tell
  // them apart, and the gate refuses on this flag afterwards.
  enabled: boolean;
  // Never shown to the model. Resolved by code once a number comes back.
  rect: NativeRect;
  // Taskbar pointing (after M37). Set on the Windows taskbar's buttons, which are listed after
  // the window's own controls in the same numbered list; absent on the window's. It decides which
  // checks run before drawing (the taskbar stays put when the user switches apps) and how the
  // result names the place. Shown to the model as the list's second block.
  surface?: "taskbar";
}

// Which candidate did they mean? Three outcomes for the same reason M15's `LocateResult` had three and
// `ToolChoice` has three: "that one", "none of these", and "several of these" are different
// facts, and collapsing them loses the one thing the user needs to hear.
//
// Note what is NOT here: any coordinate. The type makes the safety property structural rather
// than something a validator has to enforce after the fact.
export type ChoiceResult =
  // M36 fix: `say` is what to tell the user about the picked control, written by the chooser,
  // which has seen the real list (and the screenshot). Display text only; never a position.
  | { kind: "picked"; number: number; say?: string }
  | { kind: "none" }
  | { kind: "ambiguous"; numbers: number[] };

// Reading the controls of the window the user was looking at. Implemented in `/main` (it needs
// PowerShell and UI Automation) but DECLARED here, exactly like `ScreenSurface` — it is a
// dependency a tool reaches through `ToolDeps`, so it is a surface, not a shell.
//
// Neither method takes a window: the implementation resolves the target itself, from the
// foreground-window snapshot taken BEFORE the command bar stole focus. Same shape as
// `ScreenSurface.capture()` picking its own display, and it keeps `/core` free of HWNDs.
// Is the window we read still the one the user is looking at? (M16.9)
export interface TargetCheck {
  // False when the user has switched to a THIRD application — not the target, and not this app's
  // own bar, which necessarily holds focus for the whole call.
  stillCurrent: boolean;
  // The target window's bounds re-read now. A window that has been dragged or resized since the
  // enumerate invalidates every rect that came out of it.
  rect: NativeRect;
}

export interface ElementSurface {
  // SAFE. The cheap count-only read, for the settle check.
  probe(): Promise<WindowProbe>;
  // SAFE. Re-read just enough to know whether the answer is still about the right window.
  verifyTarget(): Promise<TargetCheck>;
  // SAFE. Everything pointable in the target window. Reads only; never invokes a control.
  enumerate(): Promise<WindowElements>;
  // SAFE. The Windows taskbar's controls (Shell_TrayWnd), read the same way; null when there is
  // no taskbar to read. Taskbar pointing reverses M16's "foreground window only" line for the
  // taskbar alone: it is always on screen, whatever window is in front.
  readTaskbar(): Promise<WindowElements | null>;
  // SAFE. M39i (live finding F6): the parts INSIDE one control of the target window, its text and
  // its images, as one rectangle in native pixels, or null when it has none. The enumerate asks
  // UIA for control elements only, and the word "View" in Notepad's View menu is not one: it is a
  // TextBlock of 45x28 inside a 75x48 item (scripts/hug-recon.ps1). Read for the chosen control
  // alone, after the choice, so the box can hug the word (core/screen/hug.ts). Reads only.
  readInner(control: InnerQuery): Promise<NativeRect | null>;
  // SAFE. M43b. The text of the web page in the target window (the hotkey's snapshot), read through
  // UI Automation's TextPattern, at most `cap` characters, with the address bar's value. Nothing is
  // fetched. Chromium browsers only (Brave, Chrome, Edge; scripts/page-text-recon.ps1). Reads only.
  readPage(cap: number): Promise<PageRead>;
  // SAFE. M43c. The one file selected in the target window, when that window is File Explorer (the tab in
  // front) or the desktop (scripts/explorer-selection-recon.ps1). Reads which item is selected and its size
  // and attributes from the disk; never opens the file. A cloud-only OneDrive file is refused here, before
  // anything could fetch it.
  selectedFile(): Promise<FileSelection>;
  // SAFE. M43c. What kind of window the target is, so the planner can pick the reader that fits it
  // (core/pageRequest.ts): a Chromium browser, File Explorer, the desktop, or anything else.
  frontKind(): Promise<FrontKind>;
  // SAFE. M44 F8. What the target's program says about itself (its process name, file description and product
  // name), and the same for the app inside a Store app's frame. Never the window's title. core/screen/frontApp.ts
  // turns it into the name the planner is told. Null with no target window.
  frontApp(): Promise<FrontAppFacts | null>;
  // SAFE. M43c part 2. The same facts for a file the user picked in the open-file dialog that readFile's
  // "Choose a file…" button opened: a regular file on disk, its size, not cloud-only (core/files/selection.ts).
  // Needs no window. Reads the attributes only; never opens the file.
  fileAt(path: string): Promise<FileSelection>;
}

// What `selectedFile` found (M43c). `how` says which way the window was read, for the log: "tab-top" (the
// Explorer tab whose own window is first in the stacking order, the recon's method), "single-tab" (a window
// with one tab) or "desktop". `none`: "not-explorer" (the target is neither), "nothing" (no item selected; a
// focused item does not count), M43c part 2's "chosen" (picked in the open-file dialog), "several", "not-a-file" (a folder, or an item that is not a regular file on
// disk, such as a file inside a zip), "cloud-only" (OneDrive "files on demand": reading it would download it).
export type FileSelection =
  | { kind: "file"; path: string; bytes: number; how: "tab-top" | "single-tab" | "desktop" | "chosen" }
  | { kind: "none"; why: "not-explorer" | "nothing" | "several" | "not-a-file" | "cloud-only" };

export type FrontKind = "browser" | "explorer" | "desktop" | "other";

// M43c. Reading a file's text, implemented in `/main` (src/main/files/readDocument.ts: Node's fs, pdfjs-dist,
// mammoth), so `/core` never imports a file library. At most `cap` characters. Reads only.
export interface DocumentReader {
  read(path: string, cap: number): Promise<DocumentRead>;
}

// `none`:
//   - "unsupported": not a text, code, .pdf or .docx file;
//   - "too-big": over the file-size cap, refused before reading;
//   - "no-text": nothing readable came out (a scanned PDF has no text layer; an empty file);
//   - "binary": a text-named file that holds NUL bytes;
//   - "password": a password-protected PDF;
//   - "damaged": the PDF or .docx could not be parsed;
//   - "unreadable": the disk refused (gone, locked, no permission).
export type DocumentRead =
  | { kind: "text"; text: string; truncated: boolean; format: "text" | "pdf" | "docx"; pages?: number }
  | { kind: "none"; why: "unsupported" | "too-big" | "no-text" | "binary" | "password" | "damaged" | "unreadable" };

// What `readPage` found (M43b). `none`: "no-page" when the window has no web page to read (not a
// Chromium browser, or no tab content), "not-ready" when the page was there but never became
// readable within the host's bound (covered, minimized or still building its tree). `waitedMs` is
// how long the host polled for a cold page (recon: Chrome and Edge, read for the first time, were
// empty at once and full by 1 s).
export type PageRead =
  | { kind: "page"; text: string; address: string; truncated: boolean; waitedMs: number }
  | { kind: "none"; why: "no-page" | "not-ready"; waitedMs: number };

// Which control `readInner` reads inside: the chosen candidate's own name, type and rect, as the
// enumerate reported them, so the reader finds the same element again.
export interface InnerQuery {
  name: string;
  controlType: string;
  rect: NativeRect;
}

// Which of these did they mean? Its own interface rather than a widening of `LLMClient`, for the
// reason that kept M15's `VisionLocator` separate: that interface is about language in general, and
// this is one bounded question with its own return type and its own failure modes.
//
// The implementation never decides an ACTION and never produces a coordinate — it picks from a
// list it was handed, and core/screen/ validates the answer is even in range before anything is
// drawn.
export interface ElementChooser {
  // `windowTitle` is context for the model, not decoration: "the new button" means something
  // different in File Explorer than in a mail client. It is already on screen in front of the
  // user, so it discloses nothing the request does not already imply.
  //
  // M36. `screen`: the instruction's screenshot, when there is one, so an icon with no name or
  // two similar entries can be told apart by looking. The answer is still one entry's NUMBER —
  // the marker's position comes from the list, never from the picture.
  choose(
    candidates: readonly Candidate[],
    target: string,
    windowTitle: string,
    screen?: Screenshot | null,
    // M36 fix: the user's own words. `target` is the planner's paraphrase, and a paraphrase
    // written before the window was read can name a control that is not there ("the Format
    // menu" in a Notepad that has none).
    asked?: string | null,
    // Taskbar finding 3.2: the taskbar was there but read empty (Windows empties its tree for
    // a while after Start or Search opens, and its content window read empty too), so the list has no taskbar block for that reason.
    taskbarUnreadable?: boolean,
  ): Promise<ChoiceResult>;
}

// --- Memory resolve seam (M1 no-op; M3 becomes SQLite-backed) ---

export interface MemoryResolver {
  // Replace vague argument references with concrete values. M1: returns input unchanged.
  resolveArgs(input: ToolInput): Promise<ToolInput>;
}

// A stored fact with its epistemic metadata (spec.md §7).
export interface Fact {
  id: number;
  subject: string;
  value: string;
  confidence: number;
  source: string | null;
  version: number;
  active: number; // 0 when superseded
  created_at: string;
  updated_at: string;
}

export interface ResolvedFact {
  value: string;
  confidence: number;
}

export interface WriteOptions {
  confidence?: number;
  source?: string;
}

// The full memory engine (spec.md §7). It IS a MemoryResolver, so it drops straight into
// the planner's existing seam — the planner never learns memory got smarter.
export interface Memory extends MemoryResolver {
  resolve(reference: string): ResolvedFact | null;
  write(subject: string, value: string, opts?: WriteOptions): void;
  query(subjectLike: string): Fact[];
}

// --- Tools ---

export type BackgroundTag = "ok" | "foreground-only";

// One job as a status answer needs to see it (M23) — a read-only projection, declared here so a
// tool can name it without importing the job machinery. `core/jobs/` produces it.
export type JobState =
  | "queued"
  | "running"
  | "needs-you"
  | "done"
  | "failed"
  | "cancelled"
  | "expired"
  | "interrupted";

export interface JobSummary {
  id: string;
  instruction: string;
  state: JobState;
  // What a job in `needs-you` is waiting for, or null.
  waitingFor: "confirm" | "foreground-only" | "start" | null;
  // The tool it is on, or stopped at. A NAME from the registry, never text a model wrote.
  tool: string | null;
}

export interface JobsReader {
  // The jobs worth telling someone about: background work, never the status questions
  // themselves and never something the user watched finish in the bar.
  list(): readonly JobSummary[];
}

// One email of her inbox, as the app reads it (core/gmail/inboxMap.ts). Somebody else wrote it.
export interface InboxEmail {
  from: string;
  subject: string;
  // Milliseconds, or null when Gmail didn't say.
  received: number | null;
  body: string;
  // The end of a long one is left out.
  cut: boolean;
}
export interface InboxRead {
  // Newest first.
  emails: InboxEmail[];
  // There were more than are here.
  more: boolean;
}
export interface InboxSurface {
  read(query: { unread: boolean; since: number | null; from: string | null }): Promise<InboxRead>; // SAFE
}

// Dependencies handed to every tool handler (injected, never global — spec §10).
export interface ToolDeps {
  context: CapturedContext;
  // Says this tool's `saysWhile` line. Called by the tool at the moment it knows there is something to wait for, so that a quick refusal is not
  // announced as work. Present only for a lone call whose result is spoken; in a plan and on a task's step it is absent, and nothing is said.
  working?: () => Promise<void>;
  // Hands on the answer as it is written, for `spokenAsWritten`. Present on the same calls.
  onText?: (soFar: string) => void;
  // M36 fix. The instruction as the user gave it, for a tool that must see their own words rather
  // than the model's paraphrase of them (pointAt's chooser). Optional: absent in tests that build
  // deps by hand.
  instruction?: string;
  llm: LLMClient;
  shell: OSShell;
  memory: Memory;
  sender: MessageSender;
  // M10 / M11. Both have "unavailable"/empty defaults at the planner, so a tool can never
  // reach a browser the app was not configured to drive.
  gmail: GmailSurface;
  notion: NotionSurface;
  draft: DraftStore;
  // M13. Same idea again — an unconnected default, so a tool can never reach a calendar the
  // app was not configured to use.
  calendar: CalendarSurface;
  // M47 part 2. Her inbox, read only. The same unavailable default.
  inbox: InboxSurface;
  // M14. What the app held back the last time it spoke a summary instead of the whole thing.
  // Scratch state owned by the planner (one per app run), handed down like `draft` — see
  // core/speechStore.ts for why it deliberately never reaches SQLite.
  speech: SpeechStore;
  // M15/M16. Drawing on the screen. Same "unavailable default" rule as every surface above.
  screen: ScreenSurface;
  // M16. The controls of the window the user was looking at, with exact rects. Same
  // "unavailable default" rule as every surface above: a tool can never reach a window the app
  // was not configured to read.
  elements: ElementSurface;
  // M16. Which of those controls did they mean? Separate from `elements` because reading a
  // window and asking a model about it are different capabilities that fail differently — the
  // same split `screen` and `vision` already have.
  chooser: ElementChooser;
  // M16. Injected so the settle loop's delays are a dependency rather than a wall-clock fact —
  // tests advance it instantly, and `core/screen/settle.ts` stays a pure decision with the
  // waiting done out here. Same reasoning as every other seam in this bundle: the thing that
  // would otherwise be untestable is the thing that gets injected.
  sleep: (ms: number) => Promise<void>;
  // What tier THIS call resolved to (core/risk.ts). `null` only inside a `RiskPolicy.resolve`,
  // which is the thing that decides it and therefore runs before it exists; by the time
  // `narrate`, `confirmSummary` or the handler sees it, it is always set.
  //
  // A handler needs this for one specific job: a tier decided by reading the world can go stale
  // between the reading and the acting. `moveEvent` classifies an event as guest-free, and a
  // second later someone else adds a guest to it — without this, the handler would email a
  // person the user was never asked about. Knowing the tier lets it refuse instead.
  tier: Risk | null;
  // M19. True when this call is a step of a chained plan (spec §5b), false for a lone
  // instruction. Set by the PLANNER from where the call sits — never by the model, and not
  // something an argument can claim.
  //
  // Two tools read it:
  //   - `sendMessage` rewrites the notes it is given through a model before sending them, which
  //     is right for rough notes someone selected and wrong for text a previous step produced.
  //     Inside a chain the text is sent VERBATIM and shown in full at the confirm gate, so what
  //     was approved is what goes — and a ticket link is not something a rewrite gets to drop.
  //   - `rewrite` (M29) leaves the clipboard alone and returns only the rewritten text: in a
  //     chain its result goes to a later step through `{stepN}`, and a clipboard write there
  //     replaced what the user had copied, with no copy kept.
  chained: boolean;
  // M47d. Her routines. Absent in a run of one, and in every planner built without them.
  routines?: RoutineKeeper;
  // M22. Which Slack channels exist, asked of Slack itself — present ONLY in bot mode (main.ts
  // passes it when SLACK_BOT_TOKEN is set). Read-only: it can look a name up and nothing else.
  // `sendMessage` uses it to refuse a channel Slack does not have before any dialog.
  channelDirectory?: ChannelDirectory;
  // M23. The app's own job records, read-only — present only when the planner was built with
  // them. One tool reads it (`jobStatus`); it can list and nothing else.
  jobs?: JobsReader;
  // M43a. Web search. Same "unavailable default" rule as every surface above.
  webSearch: WebSearchSurface;
  // M43c. Reading the text of a file the user selected (readFile). Same "unavailable default" rule as every
  // surface above: a planner built without it reads no file.
  documents: DocumentReader;
  // M43c part 2. The file the user picked in the open-file dialog, set only by the planner's readChosenFile
  // (never by a model): readFile then reads it (`elements.fileAt`) in place of the selection in Explorer.
  chosenFile?: string;
  // M44b. Set only on a step of a task, by the task engine (core/task/engine.ts): the control the model named,
  // resolved by code from this round's list, the window it was read from, the mode, and the task's clock. Absent
  // on every other call.
  task?: TaskStepDeps;
}

// A handler returns the text to display; it throws on failure (planner catches).
// Side effects (clipboard, open URL, Slack) are performed via deps.shell.executeAction.
//
// M43a. Or the text with the links its tool vouches for: pages a search cited, taken from structured
// data and never from the text (core/llm/searchResponse.ts). The planner shows them as the result's
// Sources line, and main opens only those (core/resultLinks.ts `isVouchedLink`). Every tool before
// M43 returns a bare string, which means no sources.
export interface ToolResult {
  text: string;
  sources: readonly ResultSource[];
}
export type ToolHandler = (input: ToolInput, deps: ToolDeps) => Promise<string | ToolResult>;

// M43a. OpenAI's own web search (core/llm/openaiSearch.ts), behind an interface like every surface:
// the default (`UnavailableWebSearch`) refuses, so no tool can reach a search this install was not
// configured for.
export interface WebSearchSurface {
  // Search for this query and answer it. Throws with a reason a person can read. `care`: the label
  // the planning model gave the question; which model it means is the surface's code, never a model's.
  search(query: string, care: SearchCare): Promise<SearchAnswer>;
}

// Sejal, 2026-12-16: "best answer in short time". A quick question (weather, news, a score) is searched
// on the small fast model; a careful one (a place's hours, health, law, a fare) on the task model, which
// in the speed recon never claimed what its sources didn't show. Anything not "quick" is careful.
export type SearchCare = "quick" | "careful";

// Everything a `Tool.prepare` is allowed to touch — and the planner builds exactly this object,
// so the list is enforced at run time as well as by the type.
//
//   context      what was captured when the instruction was given (read-only by nature)
//   instruction  the user's own words, exactly as typed or transcribed (added 2026-10-11). Text
//                to READ: it lets a tool tell a message the user dictated from the model
//                having copied the whole instruction into an argument. Not a channel to the
//                user, and nothing a prepare can act with.
//   llm       the model — the one outside call a prepare may make
//   memory    lookups only: no `write`, so nothing can be remembered before it is approved.
//             `resolve` answers a reference; `query` (M34) lists active facts, so `remember` can
//             tell a FIRST write from a replacement by the exact subject, as its tier does.
//   chained   where this call sits, which decides whether there is anything to prepare
//   channelDirectory  (M22, bot mode only; absent otherwise) a LOOKUP of Slack's channel list.
//             The second outside call a prepare may make, and like the model it can only answer:
//             it holds no way to post. It lets a send to a channel Slack does not have be refused
//             before the formatter is paid for and before any dialog.
//   senderMode   (M33; present, as "bot", only when the sender says it is a bot) the sender's
//             mode and nothing else of it. `remember` checks a channel fact in Slack only in bot
//             mode, exactly as its handler did before M33 moved that check here; the directory's
//             presence alone is not that signal (a test hands one in next to a webhook sender).
//
// Deliberately absent: the shell (no dialogs, no actions, no clipboard writes), the sender, and
// every app surface. A tool that needs one of those to decide what it will do is describing an
// action, and actions happen in the handler, after the gates.
export interface PrepareDeps {
  context: CapturedContext;
  instruction: string;
  llm: LLMClient;
  memory: Pick<Memory, "resolve" | "query">;
  chained: boolean;
  channelDirectory?: ChannelDirectory;
  senderMode?: "bot";
  // M47d. Checks a routine's words, and saves nothing: `save` is the handler's, after her yes.
  routines?: Pick<RoutineKeeper, "now" | "noRoom" | "check">;
  // As in ToolDeps, for a tool whose slow part is here. Present only when the tool has a `saysWhile`.
  working?: () => Promise<void>;
}

// What a chain's pre-flight hands a tool's own checks (M22): the plan's steps as WRITTEN — before
// any `{stepN}` is filled in — are judged with these, before step 1 runs.
//
//   memory            lookups only, as in PrepareDeps. Inside the pre-flight it also answers for
//                     references settled this run without being saved (see `ReferenceLookup`).
//   senderMode        how this install posts to Slack (`MessageSender.mode`); undefined = webhook
//   channelDirectory  Slack's channel list, when the planner was given one (bot mode only)
//
// Nothing here can send, save or show anything.
export interface StepCheckDeps {
  memory: Pick<Memory, "resolve">;
  senderMode: MessageSender["mode"];
  channelDirectory?: ChannelDirectory;
}

// What a typed answer to a reference question turned out to be (M22).
export type AnswerCheck =
  // Save this value for the reference.
  | { kind: "accepted"; value: string }
  // Not an answer the tool can use: ask again — with `retry` when the tool has something
  // specific to say (a channel Slack does not have, and what it does have), else its usual retry.
  | { kind: "rejected"; retry?: string }
  // The answer cannot be checked at all (Slack unreachable): refuse the plan, save nothing.
  | { kind: "refused"; reason: string };

// What a tool could settle about a reference WITHOUT asking (M22): "the help channel", unknown to
// memory, is the Slack channel #help. Settled for this run only — never written to memory.
export type ReferenceLookup =
  | { kind: "found"; value: string }
  | { kind: "unknown" }
  | { kind: "refused"; reason: string };

// One askable reference (see `Tool.askForReference`). The TOOL owns the wording and what counts
// as an answer; the planner owns when to ask, how many times, and what happens to the answer.
export interface ReferenceQuestion {
  // What to ask. `reference` is the phrase as the plan wrote it ("the bugs channel").
  question(reference: string): string;
  // What to ask the second time, after an answer that was not accepted.
  retry(reference: string): string;
  // Is this answer something to save for `reference`? Judged from what the user typed — never
  // completed from anything else — and, in bot mode (M22), checked against Slack's channel list
  // BEFORE the planner saves anything. Async for that reason.
  accept(answer: string, reference: string, deps: StepCheckDeps): AnswerCheck | Promise<AnswerCheck>;
  // Optional (M22): try to settle the reference without asking. Called once, before the question.
  lookup?(reference: string, deps: StepCheckDeps): Promise<ReferenceLookup>;
  // Optional (M22 prompt 7): ask about this reference on a LONE call too, not only in a chain.
  // Read-only and decided by the tool — `sendMessage` says yes in bot mode only, so a lone send in
  // webhook mode is refused in its own words exactly as it always was.
  askWhenAlone?(deps: StepCheckDeps): boolean;
}

export interface Tool extends ToolSchema {
  // What this tool costs if it goes wrong (M10, core/risk.ts). Replaced the earlier
  // `irreversible: boolean` — see that file for why a boolean stopped being enough once tools
  // could act inside another app's GUI. The planner reads it generically: it never knows which
  // tool it is gating.
  //
  // Usually a plain tier, exactly as it has been since M10. M13 widened it to allow a
  // `RiskPolicy` — a tool whose cost depends on the ARGUMENTS of the particular call rather
  // than on the tool itself (a calendar event with guests emails them; the same event without
  // guests touches nobody). See core/risk.ts for why calendar needed this and Gmail did not.
  risk: ToolRisk<ToolInput, ToolDeps>;
  // May this tool run while nobody is at the command bar? (M23.)
  //
  //   "ok"               pure, or an API call working from what was captured at submission.
  //   "foreground-only"  acts on whatever is open or focused AT THAT MOMENT (the open email, the
  //                      Notion page, the media session), takes focus, overwrites the clipboard
  //                      or speaks. A detached job PAUSES before one of these and waits for the
  //                      user; it never runs one on its own.
  //
  // REQUIRED, WITH NO DEFAULT, on purpose. An optional field would make a new tool one or the
  // other by omission, and "runs unattended" is not a property a tool should acquire because
  // someone forgot a line. Independent of `risk`: a `safe` read of "the open email" is still
  // about a moment, and a `dangerous` Slack post is still fine to prepare in the background —
  // the confirm gate is what stops it, not this.
  background: BackgroundTag;
  // What a plan's preview calls a step of this tool, on screen and aloud (M29): "reword the text
  // you copied". A lowercase imperative; the screen capitalises it, speech puts it after "First,"
  // or "Then,".
  //
  // Written HERE, in the tool's code, because until M29 the preview line was the model's own
  // `describe` for the step, and M28's live run showed it saying "Capture the selected text
  // unchanged" over a step that reworded the text. The model's describe is still parsed (the
  // planning prompt is unchanged) and is no longer shown, spoken or logged.
  //
  // Never sent to the model: it is not part of `ToolSchema`, and `toToolSchemas` drops it.
  // REQUIRED, WITH NO DEFAULT, like `background`, so a new tool cannot reach a preview without
  // one. `tests/planPhrase.test.ts` holds every phrase in the registry to the same rules: at
  // most 40 characters, printable ASCII (it is spoken, and M14 found Piper garbles dashes),
  // lowercase start, no trailing punctuation, no identifier, and no two tools sharing one.
  planPhrase: string;
  // Answers from the app's own records and does nothing else (M23): never queued behind running
  // jobs, never listed as a job, never counted in its own answer. `jobStatus` is the one.
  statusOnly?: boolean;
  handler: ToolHandler;
  // M35. Set when this tool's feature is not configured: the one fixed sentence that says what to
  // set up. The tool stays on the menu as itself (core/setup.ts), and the planner refuses any plan
  // naming it with this sentence before anything else happens (core/chain.ts, `checkNotSetUp`).
  // Absent on every configured tool.
  notSetUp?: string;
  // M39b. Which feature `notSetUp` is about, so the notch can show its logo and a button that
  // opens the right card (core/notch/look.ts). Set with `notSetUp` (core/setup.ts notSetUpTool).
  notSetUpFeature?: Feature;
  // Whether the planner should run this tool's args through memory's reference resolution.
  // Defaults to true. Memory-WRITING tools set this false: their args are literals to store
  // ("the team" is the subject to write, not a reference to look up), so resolving them would
  // silently replace the subject with the fact's current value.
  resolvesReferences?: boolean;
  // The word on the confirm dialog's APPROVE button for this tool: "Create issue", "Send reply".
  // Omitted → the shell's default, "Send" — what every confirm said before M21, when the button
  // that approved creating an issue still read "Send".
  //
  // A PLAIN STRING, NOT A FUNCTION, ON PURPOSE. `confirmSummary` is a function because it
  // describes this particular call and has to read the arguments and the world. The label is
  // the opposite: it is the one piece of the dialog that reads as a command, so it is fixed in
  // the tool's code and has no way to see an argument, a model's words, an email or a server's
  // description. The planner passes it through untouched and passes nothing else.
  confirmLabel?: string;
  // Settle what this call will ACTUALLY do, once, before anyone is asked about it.
  //
  // The planner runs it after memory resolution and validation and BEFORE the risk tier and
  // both gates, and from then on uses the arguments it returns: the tier is decided from them,
  // the narration and the confirm dialog describe them, the handler receives them, and the log
  // records them. So a tool whose real action is not in the model's arguments — `sendMessage`
  // posts a formatted message, not the rough notes it was handed — can make the dialog show the
  // thing that will happen rather than a preview of its input.
  //
  // NOTHING HERE HAS BEEN APPROVED, so it may read, compute and call the model — and nothing
  // else. That is not left to good behaviour: it is handed `PrepareDeps`, which has no shell,
  // no sender, no surfaces and a memory that can only look things up. A `prepare` cannot send,
  // save or act because it is not holding anything to do it with.
  //
  // Throwing means the call cannot be done: a `UserFixableError` is a refusal in the tool's own
  // words, anything else an error, and either way no gate fires and no handler runs.
  //
  // Before this, nothing connected a tool's confirm summary to its handler — each was handed
  // the model's arguments separately, which is exactly how a dialog and a send came to
  // disagree.
  prepare?: (args: ToolInput, deps: PrepareDeps) => ToolInput | Promise<ToolInput>;
  // WHICH arguments are references. When declared, the planner resolves these and no others;
  // when absent, every top-level string is a candidate, as it always was. Resolution inspects
  // values, so without this it cannot tell a tool's destination from its message — a body that
  // read "the team" was swapped for the fact it named. Ignored when `resolvesReferences` is
  // false.
  //
  // DECLARING IT ALSO OPTS THE TOOL INTO A CHAIN'S PRE-FLIGHT (core/chain.ts,
  // `preflightReferences`), which reads the list as ALTERNATIVES: a step is refused before the
  // plan starts only when none of them names something real. So list only arguments this tool
  // cannot act without at least one of.
  referenceArgs?: readonly string[];
  // How to ASK for a reference argument nobody has taught the app yet, keyed by argument name.
  // Read only by a chain's pre-flight (the planner's `runChain`): when a declared argument is
  // an unresolved reference and has an entry here, the user is asked instead of the plan being
  // refused, and a valid answer is saved as a fact. An argument with no entry is refused as
  // before. Declarative, like `risk` — the planner never knows which tool it is asking for.
  askForReference?: Readonly<Record<string, ReferenceQuestion>>;
  // Puts right the arguments a model gets wrong the same way every time: a key by another name, a channel with "on Slack" after it (the
  // 50-task test). Called once for each call and each step of a plan, before any check, and its answer replaces the arguments for everything after,
  // so the dialog shows what will be done. Her words and memory's look-up, and nothing else: it can't ask, read or do anything.
  putRight?: (args: ToolInput, deps: { instruction: string; memory: Pick<Memory, "resolve"> }) => ToolInput;
  // A few fixed words, shown and spoken while this tool works ("Searching the web…"), so that a slow answer is not 6 to 10 s of silence. Written
  // here and never by a model. The tool says when, through `working`.
  saysWhile?: string;
  // Its answer is a model's text, returned as it was written, so it can start being spoken before it is finished (core/earlySpeech.ts).
  spokenAsWritten?: true;
  // A chain's own check of this step, run by the pre-flight AFTER every reference is settled and
  // BEFORE step 1 (M22). It sees the arguments as the plan wrote them — a `{stepN}` is still a
  // placeholder here, which it is nowhere later — and returns a refusal in the tool's words, or
  // null. A refusal stops the whole plan: nothing runs and nothing is asked. Read-only.
  preflight?: (args: ToolInput, deps: StepCheckDeps) => Promise<string | null>;
  // This tool CREATES something whose content matters, and these are the arguments that hold its
  // title and its body (a connector's `create_issue`). Read by `checkUnreadContent`
  // (core/chain.ts) to refuse a create that would carry only a made-up title when the user pointed
  // at something nothing in the plan read. Declarative: the planner never knows which tool it is.
  contentArg?: { readonly title: string; readonly body: string };
  // Whether a step of this tool READS WHAT THE USER IS POINTING AT — the open email, the
  // clipboard or selection, the schedule — so a plan containing it has used that content
  // (`checkUnreadContent`). A function when it depends on the call: `sendMessage` reads the
  // clipboard itself only when it was given no `notes`. Absent means it does not.
  //
  // Deliberately absent on tools that read something ELSE: a tracker search or memory lookup is
  // not "this email", and must not excuse a create that invented its content.
  readsContext?: boolean | ((args: ToolInput) => boolean);
  // What this tool gives back has somebody else's words in it, taken from her email (M47 part 2). In a plan it may go only
  // into a step that always asks her first (core/chain.ts, `checkStrangersWords`). It is not shown to the model again with
  // a later request (core/recentTurns.ts), and the log file has its length alone.
  strangersWords?: true;
  // Set on a tool whose confirm has been taken out for a check that acts on nothing (routineKeeper.ts): the real one always asks.
  wouldAsk?: true;
  // The words that mean the user ASKED for this tool's step (M30): "summarize", "boil down" for
  // `summarize`. Read by `checkUnaskedSteps` (core/chain.ts), which refuses a plan with a step of
  // this tool BEFORE a create (`contentArg`) unless the instruction says one of THESE words. Each
  // tool lists its own and the lists are never pooled: "polish this and file it" asks for a
  // rewrite, not a summary. Absent means the check never looks at this tool.
  askedForBy?: readonly string[];
  // The words that mean the user asked for THIS tool's action as well as a create (M31): "send",
  // "tell", "let ... know" for `sendMessage`. Read by `checkDroppedSends` (core/chain.ts), which
  // refuses a plan or lone call that holds a create (`contentArg`) and no step of this tool, when
  // the instruction says one of these words with a destination the app knows. "..." in an entry
  // marks where the destination stands ("let ... know"). Never sent to the model.
  //
  // Its own field, not `askedForBy`: `checkUnaskedSteps` judges every tool declaring that one when
  // its step comes before a create, and would then refuse a send step there with the
  // summarize/reword wording.
  askedWithCreateBy?: readonly string[];
  // How to describe this action to the user at the confirm gate. The planner calls this with the
  // RESOLVED args, so the user always approves the concrete action ("Send to #design-team?"),
  // never the vague one they typed ("send to the team"). `dangerous` tools should define it.
  //
  // It also gets `deps`, and may be async, so a GUI action can describe what is ACTUALLY there
  // — the real recipient chips, the real text in the reply box — instead of the arguments the
  // model guessed. Read-only (SAFE, core/risk.ts) work only: this runs BEFORE the user has
  // agreed to anything, so it must never change the world it is describing. If it throws, the
  // planner treats that as "we can't say what would happen" and nothing runs.
  confirmSummary?: (
    args: ToolInput,
    deps: ToolDeps,
  ) => string | Promise<string>;
  // What to SAY in place of `confirmSummary`'s text, when the dialog's words would not survive
  // being spoken (M33). The planner still adds the step prefix and runs it through
  // `toSpokenConfirm`, so cleaning and the length cap stay in one place; only the words handed
  // in differ. The dialog on screen is `confirmSummary`'s, unchanged. Absent — every tool but
  // `remember` — the dialog's own text is spoken, as before. `remember` needs it because the
  // cleaner drops "#" (a channel reads better as "design team"), and then `#social` → `help`
  // loses the one mark that tells a channel from a word.
  speakConfirm?: (args: ToolInput, deps: ToolDeps) => string | Promise<string>;
  // What to tell the user BEFORE a `caution` tool acts. Same shape and same reasoning as
  // confirmSummary — built from the resolved args — but it announces rather than asks, because
  // a caution action runs on its own. Narration is what stands in for the undo that doesn't exist.
  //
  // Widened in M11, the same way confirmSummary widened in M10 and for the identical reason:
  // a GUI action's concrete facts — which Notion page this would write to, say — live in the
  // app being acted on, not in the arguments the model proposed, so narration that could not
  // read them would be announcing a guess. It may do SAFE work only: it runs before the tool
  // acts, so it must never change the world it is describing. If it throws, the planner treats
  // that as "we can't say what we're about to do" and nothing runs — same as confirmSummary.
  narrate?: (args: ToolInput, deps: ToolDeps) => string | Promise<string>;
  // M39i (live finding F4, Sejal's call). How the narration reaches the user: absent, in words,
  // shown and spoken; "pointing", as the pointer icon in the notch's first row, neither shown as
  // words nor spoken. Only `pointAt` declares it: its narration ("Checking the controls on
  // screen…") said nothing the violet bars did not, and reading a window changes nothing. The
  // narration is still produced and still sent (`notify` carries the words, for a background
  // job's record), so the gate is unchanged: the planner reads this from the tool, never from a
  // model.
  //
  // M44b: "shown" is a task step's narration ("Step 2: Turning on Word wrap"), shown in the notch and not
  // spoken (her answer: only a task's start, a confirm and its end are spoken).
  narrateAs?: "pointing" | "shown";
  // M44d. The arguments as the action log keeps them, where they hold text from her that must not be stored (a
  // task's typed or set text: its length only). Absent: the arguments as they are, every tool before M44d. Applied
  // to every row the planner writes for the tool (core/loggedArgs.ts), never to what the handler is given.
  loggedArgs?: (args: ToolInput) => ToolInput;
  // M39i pass 2 (live finding P2, Sejal's call). "sent": this tool's result is the outcome, a blank
  // line, then the exact text it sent ("Sent to #social.", a blank line, the message). The notch draws the
  // outcome as a status line and the text as a quote under it (core/notch/look.ts SENT). Declared
  // in the tool's code, read by the planner; never inferred from a result's text.
  resultShape?: "sent";
  // How to SAY this tool's result (M14). The fourth optional hook, and the same shape and
  // reasoning as `narrate` and `confirmSummary`: the planner asks the tool how to describe
  // itself and never learns which tool it is asking.
  //
  // Optional because the default is good: `core/speech.ts` derives a spoken line from the
  // displayed result generically, and most tools return one short sentence that needs nothing
  // else. A tool defines this only when the generic derivation would say something a person
  // would not — `readSchedule`'s formatted list is the case that justified the hook, because
  // the generic head-of-list reads attendees' email addresses out loud, character by
  // character, and there is no fixing that from outside the tool that knows they are addresses.
  //
  // Takes the result the handler already produced rather than re-deriving from the world: the
  // spoken and displayed versions must describe the same answer, and a second read of a
  // calendar could legitimately return something different.
  speakResult?: (
    result: string,
    args: ToolInput,
    deps: ToolDeps,
  ) => SpokenText | Promise<SpokenText>;
}

// --- Action log seam (M1 in-memory; M3 becomes SQLite action_log) ---

// "expired" (M23): a detached job waited for the user past its limit, so the step was NOT run.
// Its own status rather than "cancelled", because nobody said no — nobody answered.
// "answered" (M36): the model replied in words and no tool ran — shown and spoken as the result.
export type ActionStatus = "ok" | "answered" | "refused" | "no_tool" | "error" | "cancelled" | "expired";

export interface ActionLogEntry {
  ts: string;
  instruction: string;
  tool: string | null; // null when no tool matched
  arguments: ToolInput | null;
  result: string | null;
  status: ActionStatus;
  // M23. Which job wrote this row, and whether that job was DETACHED (running without the
  // command bar) when it did. Both absent on every row written before M23 and by any caller
  // that is not a job. `getLast()` skips detached rows: a background step must never become
  // the "previous turn" the next spoken instruction is resolved against.
  jobId?: string;
  detached?: boolean;
}

export interface ActionLog {
  logAction(entry: ActionLogEntry): void;
  // Records a "no_tool" miss. M38b: `stamp` says which job's it is (JobLog passes it), so the
  // row carries the job's id like every other row a job writes.
  logMiss(instruction: string, stamp?: { jobId: string; detached: boolean }): void;
  // The single most recently logged entry, or null on a fresh session — the planner's
  // one turn of state, fed back into the next chooseTool call. Rows a DETACHED job wrote are
  // skipped (M23): the previous turn is what the user last did in front of the bar.
  getLast(): ActionLogEntry | null;
  // M36. The last `limit` rows, oldest first, detached rows skipped exactly as getLast skips
  // them: the earlier turns a follow-up question ("and the other one?") can refer to.
  getRecent(limit: number): ActionLogEntry[];
}

// --- Planner result ---

export interface PlannerOutcome {
  status: ActionStatus;
  tool: string | null;
  result: string | null;
  // M44b. The tier the step resolved to, where it got that far: the task loop's `[task]` line reports it.
  tier?: Risk;
  // Present only for a chained run (M17), and the one fact about a chain that a caller outside
  // the planner can act on: how much of it actually happened. `runInstruction.ts` puts it on the
  // `[main]` ground-truth line, because "refused" alone cannot distinguish a plan that died on
  // step 1 from one that died on step 3 — and live testing has to be able to tell those apart.
  //
  // `completed` counts steps that ran to `ok`, so a chain that stopped at step 2 of 3 reports
  // `{ completed: 1, total: 3 }`.
  chain?: { completed: number; total: number };
  // M37a. How long this run waited on the planning model, and over how many calls (the first ask
  // and the 2a retry). Set by `Planner.run` on every outcome; `runInstruction.ts` puts it on the
  // `[main]` line when its call site is timed (core/timing.ts).
  timing?: { planMs: number; planCalls: number };
  // M47 part 2. A tool of this run declares `strangersWords`: the result is not written to the log file.
  strangersWords?: true;
  // The plan as its preview showed it (M29): each step's tool and the phrase that stood for it,
  // in order. Present exactly when a preview was shown. `runInstruction.ts` puts it on the
  // `[main]` line, so which tool stood behind which preview line can be read off the console
  // rather than out of the action log (M28's lesson).
  plan?: readonly { tool: string; phrase: string }[];
  // For each create the answer held with a description, where that description came from (M30,
  // core/chain.ts `createDescriptions`): the clipboard as it is, something else, or an earlier
  // step. Absent when there was no such create. For the `[main]` line only; no text in it.
  descriptions?: readonly ("equals clipboard" | "differs from clipboard" | "from an earlier step")[];
  // M32. For a `no_tool` answer: whether what was shown was the model's own prose (after the
  // fixed lead) or the app's fixed refusal. For the `[main]` line only — the log row holds no text.
  // M36: a reply with words is now an answer ("model answer", status `answered`); "model prose"
  // is no longer produced and stays only so older log lines read the same. "model answer + jobs
  // line": the same answer led by the job template's sentence, because a job was waiting and the
  // question was about approvals (core/jobs/answerLead.ts).
  reply?: "model prose" | "model answer" | "model answer + jobs line" | "fixed refusal";
  // M43a follow-up (F5). Present only when the model chose to open a site and the words asked for its
  // link, so giveLink ran instead (core/linkRequest.ts). The `[main]` line says "[link asked for]".
  linkAsked?: true;
  // M43b, F7. Present only when the model answered in words (or not at all) and the instruction asked about
  // the page in front, so readPage ran instead (core/pageRequest.ts). The `[main]` line says "[page asked for]".
  pageAsked?: true;
  // M43c. Present only when the model chose readPage or readFile and the window in front needed the other, so
  // that one ran instead (core/pageRequest.ts). The `[main]` line says "[reader for the window in front]".
  readerSwapped?: true;
  // M47 part 2. A plan's one `createRoutine` was run alone, and its other steps were not.
  routineAlone?: true;
  // M47 part 2, F3. She named a later time first and the model would have done it now, so it was asked once more.
  askedForLater?: true;
  // The model was asked once more, and why (core/askedAct.ts). For the `[main]` line only.
  askedAgain?: string;
  // "Send the reply" was planned with a step that writes one first, and only the send ran (core/messageWords.ts).
  onlySent?: true;
  // A summary was planned for a request to translate, and `rewrite` ran in its place (core/translateRequest.ts).
  translateAsked?: true;
  // Code picked the tool from her words, with no planning call, and why (core/planner.ts, `pick`).
  picked?: string;
  // How long before the answer was finished its first words went to the voice, in ms (core/earlySpeech.ts).
  spokeEarlyMs?: number;
  // M45 eval, R3. Present only when the model chose summarize (the clipboard) for the page in a browser, so readPage
  // ran instead (core/pageRequest.ts, readerInsteadOfSummary). The `[main]` line says "[page reader for summarize]".
  summaryRead?: true;
  // M45 eval, R1 and R2. Present only when the model chose openTarget for "go to <site> and <act>" ("open") or
  // webSearch for "search this site" in a browser ("search"), so the task ran instead (core/webRequest.ts). The
  // `[main]` line says "[task for open then act]" or "[task for a site search]".
  // M45's live pass: and "several" (a plan of tasks), "site" (a plain search on a site with its own), "act" (words or a
  // read for an act on the page), "shown" (a walkthrough for "show me how"), "refused" (after a refusal).
  taskInstead?: TaskInstead;
  // M43c part 2. Present only for a run of the file picked in the open-file dialog (Planner.readChosenFile).
  // The `[main]` line says "[file chosen]".
  fileChosen?: true;
  // What the model actually sent, when what it sent was REFUSED before anything ran (M19) — a
  // plan that failed validation, or a single call naming a tool that is not on the menu.
  //
  // For the console only (`runInstruction.ts`), and it exists because of a debugging session:
  // "My plan used a tool I don't have" quotes one name, and whether the rest of that plan was
  // sound — or what other name forms a model produces — was unrecoverable afterwards. It is
  // deliberately NOT written to the action log in full: arguments can hold the user's words,
  // and the last log row is fed into the next planning prompt. The log row gets the tool names.
  //
  // `calls`: the tool NAMES of a multi-call answer that was refused, in the order returned.
  proposed?: { tool?: string; plan?: readonly PlannedStep[]; calls?: readonly string[] };
  // What the planner told the model about the world on this run (M19), for the `[main]` line.
  // Whether the "An email is open in Gmail." hint was in the prompt, how long the Gmail check
  // behind it took, and how much clipboard text was sent. A flag and two numbers — the
  // clipboard's CONTENT is never put here. `emailHint: false` with a check time at the
  // deadline (core/contextHints.ts) is what a timed-out check looks like.
  planning?: {
    emailHint: boolean;
    emailCheckMs: number;
    clipboardChars: number;
    screenBytes: number;
    // M36 fix (H5). Present only when the screen setting was off: the console then says
    // "screen: off" rather than "none", which also covers a capture that failed.
    screenOff?: true;
    // M36 fix (H5c). Present only when the clipboard was withheld from this request: a question
    // about the screen with the screen setting off (core/screenQuestion.ts). `clipboardChars` is
    // then 0, and the console says so.
    clipboardWithheld?: true;
    // M37b fix. Present only when the model was told the clipboard is the text the previous request
    // had (CLIPBOARD_LABEL_UNCHANGED). The console says so: main.ts's wiring of the shared memory
    // has no test that could fail, and this is how a person sees it work.
    clipboardUnchanged?: true;
    // M44 F8. Whether the planner was told the name of the app in front (core/screen/frontApp.ts). The console
    // says "app: named" or "app: none", never the name. False with no window reader (Pointing off) too.
    appNamed?: boolean;
  };
}
