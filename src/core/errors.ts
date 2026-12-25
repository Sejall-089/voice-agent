// Failures the USER can do something about, as opposed to something breaking.
//
// The planner shows these verbatim and logs them as `refused` rather than wrapping them in
// "Something went wrong" — because they are not malfunctions, they are states of the world the
// user can change. It distinguishes them by TYPE, so it never has to know which tool threw.
export class UserFixableError extends Error {}

// A tool was asked to act on a reference memory could not resolve ("my dashboard", "the team").
// This is NOT a failure — it's an honest "I don't know that yet".
//
// Tools throw this instead of a bare Error so the planner can distinguish "I don't understand"
// from "something broke" WITHOUT knowing anything about the tool that threw it.
export class UnresolvedReferenceError extends UserFixableError {
  constructor(message: string) {
    super(message);
    this.name = "UnresolvedReferenceError";
  }
}

// The three ways Google Calendar can be un-callable through no fault of the code (M13).
//
// Named, not generic, on purpose: "I'm not connected to your calendar yet" and "Google revoked
// this app's access" are different facts with different fixes, and both are different again
// from a real API failure. Collapsing them into `Error` would hand the user "Something went
// wrong" for a problem they could fix in thirty seconds — the same reasoning that made a
// truncated `chooseTool` response its own outcome in M9 instead of a fake refusal.
// `insufficient-scope` was added after the first live run, and it is the one that was learned
// rather than designed. A 403 was originally read as a revocation, which sent the user to
// reconnect — and reconnecting requests the SAME permissions, so it could never have helped.
// "Connected, but not permitted to do this" is a genuinely different state with a genuinely
// different fix, and collapsing it into "revoked" produced a loop instead of an answer.
export type CalendarAuthReason =
  | "not-connected"
  | "expired"
  | "revoked"
  | "insufficient-scope";

export class CalendarAuthError extends UserFixableError {
  constructor(
    public readonly reason: CalendarAuthReason,
    message: string,
  ) {
    super(message);
    this.name = "CalendarAuthError";
  }
}

// The one place these are worded, so the app says the same thing wherever the failure surfaces.
// None of them ever contain a token, a refresh token, or the client secret (spec §10).
//
// All three end in the same instruction, and that is honest rather than lazy: the REMEDY is the
// same (reconnect), and what differs is the EXPLANATION — "I was never connected", "it aged
// out", "Google cut it off" are three different facts about the world, and a user who is told
// which one it is knows whether to expect it to happen again. The reconnect finishes with a
// paste into `.env`, so it needs a restart to take effect — saying "try again" alone would send
// someone round a loop that cannot work.
const RECONNECT = "run `npm run calendar:connect`, paste the token into .env, and restart me";

export function calendarAuthError(reason: CalendarAuthReason): CalendarAuthError {
  switch (reason) {
    case "not-connected":
      return new CalendarAuthError(
        reason,
        `I'm not connected to your Google Calendar yet — ${RECONNECT}.`,
      );
    case "expired":
      return new CalendarAuthError(
        reason,
        `My Google Calendar access expired and couldn't be renewed — ${RECONNECT}.`,
      );
    case "revoked":
      return new CalendarAuthError(
        reason,
        `Google revoked this app's access to your calendar — ${RECONNECT}.`,
      );
    case "insufficient-scope":
      // Deliberately does NOT say "reconnect and it'll work". The grant is missing a
      // permission this build asks for, and if the connect script requests the same scopes it
      // did last time, reconnecting changes nothing — so it says what is actually true and
      // points at the one thing that would.
      return new CalendarAuthError(
        reason,
        "I'm connected to your Google Calendar but not allowed to do that — the permission " +
          "granted doesn't cover it. If you connected before this app last changed what it " +
          `asks for, ${RECONNECT}.`,
      );
  }
}

// Why the app declined to point at something (M15).
//
// Not a malfunction and not a missing tool — the request was understood, vision ran, and the
// answer was one we will not act on. Kept apart for the reason every other enum in this file
// is: these are different FACTS, and telling them apart is what lets the message tell the user
// something they can actually act on, rather than one generic "no".
//
// `untrustworthy` is what a model hedging — boxing an entire window, or answering in some other
// coordinate space — comes out as. Turning that into a refusal instead of a marker is the single
// safety property M15 shipped with. Pointing confidently at the wrong control is worse than
// admitting we cannot tell, because the user clicks what we point at.
//
// M16 ADDED THREE AND REMOVED `imprecise`. All three are facts M15 could not
// establish, and that is the point of the milestone — vision could only ever be TRUSTED about
// what it saw, whereas an enumeration can be CHECKED.
//
// `unreadable`: the window's controls could not be read at all — the surface threw, or the
// window is gone. Distinct from `not-found`, which now means something much stronger than it did
// under vision: we read the controls, we can name them, and none of them is the one you asked
// for. That is a verifiable claim rather than a model's say-so.
//
// `unsettled`: the control list was still CHANGING when the settle budget ran out
// (core/screen/settle.ts). Recon measured VS Code reporting 13 elements on the first touch and
// 613 a second later — answering during that window would mean matching the user's words against
// an incomplete list and returning something confident and wrong, which is precisely the failure
// class M15 was retired for, relocated from coordinate space into enumeration timing. So a tree
// in motion is refused, never answered against.
export type PointingRefusal =
  | "not-found"
  | "ambiguous"
  | "untrustworthy"
  | "unreadable"
  | "unsettled"
  // The user switched away between the question and the answer (M16.9). Its own refusal because
  // it is its own fact and it has its own fix — ask again, and the app will look at whatever is
  // in front NOW. See core/tools/pointAt.ts for why this is detected rather than ignored.
  | "stale"
  // The control is right there and cannot be used (M16.11). Its own refusal because it is its
  // own fact: `not-found` says the thing is not in this window, and saying that about a button
  // the user can SEE, greyed out, in front of them is simply false. Found live — asked for a
  // disabled "New" button in File Explorer, the app said it could not find it among the 70
  // controls it could see.
  | "disabled";

// M43c part 2. A refusal that offers the "Choose a file…" button: readFile found no file to read (nothing
// selected, or a window that is neither Explorer nor the desktop). The planner gives it the chooseFile look
// (core/notch/look.ts) on a lone run only; in a chain it is an ordinary refusal, as the rest of the plan could
// not go on from a file picked later.
export class ChooseFileRefusal extends UserFixableError {
  constructor(message: string) {
    super(message);
    this.name = "ChooseFileRefusal";
  }
}

export class ElementNotFoundError extends UserFixableError {
  constructor(
    public readonly refusal: PointingRefusal,
    message: string,
  ) {
    super(message);
    this.name = "ElementNotFoundError";
  }
}

// The ways ASKING which control was meant can fail (M16).
//
// A separate family from `ElementNotFoundError` on purpose, and the line between them is worth
// stating because it is easy to blur: `ElementNotFoundError` means WE COULD ASK AND THE ANSWER
// MEANS WE SHOULD NOT POINT — the model said none of these, or two candidates are
// indistinguishable. Those are answers, and the user can act on them. `ChooserError` means the
// question could not be put or the reply was not an answer at all. Different facts, different
// fixes, and collapsing them would tell someone to rephrase when the real problem was an
// unreachable API.
//
// `unparseable` is the one that matters here and it is deliberately NOT the same outcome as the
// model saying "none of these". A model that correctly declines is the design working; a model
// that replies with prose is a contract violation. See core/screen/prompt.ts.
export type ChooserReason =
  | "unparseable" // it answered, but not in a form the contract allows
  | "empty" // it answered with nothing at all
  | "unreachable" // network, timeout, 5xx
  | "denied" // the key was rejected or is not permitted
  | "rate-limited";

export class ChooserError extends UserFixableError {
  constructor(
    public readonly reason: ChooserReason,
    message: string,
  ) {
    super(message);
    this.name = "ChooserError";
  }
}

export function chooserError(reason: ChooserReason, detail = ""): ChooserError {
  switch (reason) {
    case "unparseable":
      // Deliberately does NOT quote the model's reply. This message reaches the screen, and the
      // reply is about the contents of the user's window — the same restraint M15's
      // M15's parseLocateResponse (deleted at M16.10) applied for the same reason.
      return new ChooserError(
        reason,
        "I read the controls on screen but couldn't make sense of the answer about which one " +
          "you meant. Try naming it a little differently.",
      );
    case "empty":
      return new ChooserError(
        reason,
        "I read the controls on screen but got no answer about which one you meant.",
      );
    case "denied":
      return new ChooserError(
        reason,
        `I couldn't ask which control you meant — the API key was rejected${suffix(detail)}`,
      );
    case "rate-limited":
      return new ChooserError(
        reason,
        "I couldn't ask which control you meant — the model is rate-limited right now. Try again in a moment.",
      );
    case "unreachable":
      return new ChooserError(
        reason,
        `I couldn't reach the model to ask which control you meant${suffix(detail)}`,
      );
  }
}

function suffix(detail: string): string {
  return detail.trim().length > 0 ? `: ${detail.trim()}` : ".";
}

// The ways looking at the screen can fail (M15).
//
// Split into two families on purpose, because they have two different fixes: `ScreenCaptureError`
// is "I could not get a picture of your screen" (an OS-level problem), and `VisionError` is
// "I got the picture but could not ask about it" (a configuration or service problem). Telling
// someone to check their API key when the real problem was a locked session is M13's 403-means-
// revoked mistake in a new costume.
// TRIMMED AT M16.10. `no-display` and `failed` described a CAPTURE that could not be taken, and
// nothing captures any more. What is left is the one state that still exists: this build has no
// screen surface wired up, so there is nothing to draw a marker with.
export type ScreenCaptureReason = "unavailable";

export class ScreenCaptureError extends UserFixableError {
  constructor(
    public readonly reason: ScreenCaptureReason,
    message: string,
  ) {
    super(message);
    this.name = "ScreenCaptureError";
  }
}

export function screenCaptureError(reason: ScreenCaptureReason): ScreenCaptureError {
  return new ScreenCaptureError(
    reason,
    "I can't draw on your screen — turn on Pointing in Settings (POINTING_ENABLED=1 in .env from source) and restart me.",
  );
}

// The four ways the speech engine can fail (M14).
//
// Named rather than generic, for M13's reason: "I can't find the engine" and "the engine ran
// and produced nothing" are different facts with different fixes, and both differ again from a
// real crash. What is deliberately NOT here is a reason derived from parsing the engine's
// stderr. M13's lesson was that error CLASSIFICATION is ordinary logic and must be tested — but
// testing it means having real captured output to test against, and hand-authoring stderr
// strings from an engine nobody has run yet would repeat M10's mistake of writing a fixture
// from an assumption. So every reason below is decided by something certain (a spawn failure,
// an exit code, a timer, the bytes actually on disk), and the engine's own words are surfaced
// verbatim instead of being interpreted. scripts/tts-recon.mjs now captures real stderr for the
// common failures; when that lands, this can get more specific with evidence behind it.
export type SpeechEngineReason =
  | "missing-binary" // the exe path is wrong — by far the most likely setup mistake
  | "failed" // it ran and exited non-zero; its own stderr is the explanation
  | "timeout"
  | "no-audio"; // exited 0 and produced nothing usable — see M11 on trusting success

export class SpeechEngineError extends UserFixableError {
  constructor(
    public readonly reason: SpeechEngineReason,
    message: string,
  ) {
    super(message);
    this.name = "SpeechEngineError";
  }
}

export function speechEngineError(
  reason: SpeechEngineReason,
  detail: string,
): SpeechEngineError {
  switch (reason) {
    case "missing-binary":
      return new SpeechEngineError(
        reason,
        `I couldn't run the speech engine at ${detail} — check PIPER_EXE_PATH in .env.`,
      );
    case "failed":
      // The engine's own words, verbatim, plus the one thing worth checking. Not a diagnosis:
      // we do not yet know what its stderr looks like, and guessing would send someone to fix
      // the wrong thing (exactly what M13's blanket "403 means revoked" did).
      return new SpeechEngineError(
        reason,
        `The speech engine failed: ${detail}. Check PIPER_MODEL_PATH points at a .onnx voice.`,
      );
    case "timeout":
      return new SpeechEngineError(
        reason,
        `The speech engine didn't finish within ${detail} and was stopped.`,
      );
    case "no-audio":
      // M11's rule, in a new place: an operation that reports success is not proof it did
      // anything. Notion could save nothing and say it worked; a synthesizer can exit 0 and
      // leave an empty file, and playing silence would look exactly like the app ignoring you.
      return new SpeechEngineError(
        reason,
        `The speech engine reported success but produced no audio (${detail}).`,
      );
  }
}

// The ways a connector — an app reached over MCP rather than a hand-built surface — can decline
// or fail (M19).
//
// One family for every connector, because the planner is told the connector's NAME rather than
// knowing its type: "Linear rejected the key" and "Jira rejected the key" are the same fact
// about two apps. The reasons are split for the reason every enum in this file is — each has a
// different fix, and M13's 403-means-revoked loop is what collapsing them costs.
//
// `tool-failed` is the one recon made necessary. Linear reports every failure as an ordinary
// RESULT with `isError: true` — an unknown team, a missing issue, a rejected argument — and
// throws nothing. A wrapper that only caught exceptions would have reported a failed create as
// done (M11's rule: an operation reporting success is not proof it did anything).
//
// `drift` and `bad-result` are the two that mean the SERVER changed under a schema or a result
// shape this build pinned. Neither is fixable from the keyboard, and both say so, rather than
// surfacing as a confusing argument error from the far side.
export type ConnectorReason =
  | "not-configured" // no connection was ever built for it
  | "denied" // the key was rejected
  | "unreachable" // network, DNS, a dropped connection
  // M21. It failed while CONNECTING — opening the link or reading the tool list — so no tool
  // call had been sent. Its own reason, not a flavour of `timeout`, because the one thing a
  // person needs to know differs: nothing happened on the far side, and trying again is safe.
  | "connect-failed"
  | "timeout" // a tool call that WAS sent and never answered
  | "invalid-arguments" // refused HERE, against our own pinned schema, before any call
  | "drift" // the server no longer offers or accepts what this build pinned
  | "tool-failed" // the server ran the tool and said no
  | "bad-result"; // it claimed success and returned something we cannot read

export class ConnectorError extends UserFixableError {
  constructor(
    public readonly reason: ConnectorReason,
    message: string,
  ) {
    super(message);
    this.name = "ConnectorError";
  }
}

// The one place these are worded. `app` is the connector's display name ("Linear"); `keyName`
// is the NAME of the .env variable, never its value — no message here can contain a secret
// because none is ever passed in (spec §10).
export function connectorError(
  reason: ConnectorReason,
  app: string,
  detail = "",
  keyName = "",
): ConnectorError {
  const said = detail.trim();
  switch (reason) {
    case "not-configured":
      return new ConnectorError(reason, `I'm not connected to ${app}.`);
    case "denied":
      return new ConnectorError(
        reason,
        `${app} rejected my access` +
          (keyName ? ` — check the ${app} key in Settings (${keyName} in .env from source), then restart me.` : "."),
      );
    case "unreachable":
      return new ConnectorError(reason, `I couldn't reach ${app}${said ? `: ${said}` : "."}`);
    case "connect-failed":
      // Found live (M21): the first GitHub use of a session timed out while connecting, and the
      // user was told the create "may or may not have gone through". It had never been sent.
      // "Nothing was sent" and "safe to try again" are the two facts that message got wrong.
      // With no detail it is a timeout — the server said nothing; with one, something answered
      // or broke, and the detail is our own description of it, bounded where it was read.
      return new ConnectorError(
        reason,
        said.length === 0
          ? `${app} didn't answer while I was connecting, so nothing was sent. It is safe to try again.`
          : `I couldn't reach ${app} while I was connecting (${said}), so nothing was sent. ` +
            `It is safe to try again.`,
      );
    case "timeout":
      // "May or may not" is the honest part. A request that timed out was SENT; whether the
      // far side acted on it is unknown, and for a create that matters more than the delay.
      // ONLY for a tool call: a timeout before one is `connect-failed`, above.
      return new ConnectorError(
        reason,
        `${app} didn't answer in time, so I stopped waiting. If I was changing something, ` +
          `check ${app} before trying again — it may or may not have gone through.`,
      );
    case "invalid-arguments":
      return new ConnectorError(
        reason,
        `I worked out the wrong details for ${app}${said ? ` (${said})` : ""}, so I didn't send anything.`,
      );
    case "drift":
      return new ConnectorError(
        reason,
        `${app} has changed since this app was built${said ? ` (${said})` : ""}, so I didn't ` +
          `send anything. Its connector needs updating before this will work.`,
      );
    case "tool-failed":
      return new ConnectorError(reason, `${app} said no${said ? `: ${said}` : "."}`);
    case "bad-result":
      return new ConnectorError(
        reason,
        `${app} reported success but I couldn't read what it sent back${said ? ` (${said})` : ""}. ` +
          `Check ${app} before trying again.`,
      );
  }
}

// M42c. The two failures that are about the person's OpenAI account and not about this request: no credit,
// the likeliest first failure for a new person (the setup's key check can't see it: listing models is
// free), and a key that has stopped working. Read from the error's short code only, as OpenAI's SDK, a
// failed reply and Realtime all carry it. Null for everything else.
export const NO_CREDIT = "Your OpenAI account has no credit left. Add some on OpenAI's billing page, then try again.";
export const KEY_REJECTED = "OpenAI rejected your key. Check it in Settings, under Accounts.";

// Out of credit. M42c took `insufficient_quota` from the docs as the code. What OpenAI really sends
// (captured on a real empty account, 2026-12-16, scripts/websearch-speed-recon.ts) is code
// `credit_balance_exhausted` with TYPE `insufficient_quota`: a RateLimitError (429) on a plain request,
// an APIError with no status on a streamed one. Either code, or that type, means no credit.
const NO_CREDIT_CODES: ReadonlySet<string> = new Set(["insufficient_quota", "credit_balance_exhausted"]);

export function isNoCredit(code: unknown, type?: unknown): boolean {
  return (typeof code === "string" && NO_CREDIT_CODES.has(code)) || type === "insufficient_quota";
}

// `type` is the API error's `type` field, when the caller has one.
export function accountProblem(code: unknown, type?: unknown): string | null {
  if (isNoCredit(code, type)) return NO_CREDIT;
  if (code === "invalid_api_key") return KEY_REJECTED;
  return null;
}

// OpenAI Realtime failed (M37b). Its own class, not a `UserFixableError`: nothing the user typed
// is wrong. A planning failure reaches `createRunInstruction`'s catch and the fixed RUN_FAILED;
// a connect or transcription failure is caught by the voice path, which falls back to the
// computer's own whisper and says so.
//
// WHERE it failed is the field that matters (M21: the wording a person gets depends on whether
// anything was sent):
//   connect     the socket or `session.update` — nothing of the user's had been sent;
//   transcribe  after the recording was sent, before a transcript came back;
//   plan        after the request was sent, before a usable response came back.
//
// `code` is a short token from the API (`invalid_api_key`, `timeout`, `closed`), checked to be
// one. The API's own MESSAGE is never kept: recon (M37a) found a wrong key's error quoting the
// key, masked. `type` repeats the phase so the console's `describeFailure` prints it.
// A system's codes for a request that never got anywhere.
export const NO_CONNECTION_CODES: ReadonlySet<string> = new Set([
  "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT",
]);

// M47 F2: just signed in to Windows, with the Wi-Fi not up yet, she was told "OpenAI Realtime failed while connecting (unavailable)."
export const CANT_REACH_OPENAI = "I can't reach OpenAI. Check your internet connection, then try again.";

// `timeout` is a missing connection only while connecting: later on, something was already sent.
const cantReach = (phase: RealtimePhase, code: string): boolean =>
  phase === "connect" && (NO_CONNECTION_CODES.has(code) || code === "timeout" || code === "unreachable");

export type RealtimePhase = "connect" | "transcribe" | "plan";

export class RealtimeError extends Error {
  public readonly type: RealtimePhase;
  public readonly code: string;

  constructor(
    public readonly phase: RealtimePhase,
    code: string,
  ) {
    const safe = /^[a-z0-9_.-]{1,64}$/i.test(code) ? code : "error";
    super(
      accountProblem(safe) ??
        (cantReach(phase, safe)
          ? CANT_REACH_OPENAI
          : `OpenAI Realtime failed while ${phase === "connect" ? "connecting" : phase === "transcribe" ? "transcribing" : "planning"} (${safe}).`),
    );
    this.name = "RealtimeError";
    this.type = phase;
    this.code = safe;
  }
}
