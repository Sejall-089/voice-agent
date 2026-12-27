import { content } from "../core/logRedact.ts";
import { planForLog } from "../core/task/log.ts";
import { formatTiming } from "../core/timing.ts";
import type { Clock } from "../core/timing.ts";
import type { ActionLog, PlannerOutcome } from "../core/types.ts";
import { accountProblem } from "../core/errors.ts";
import { FIRST_RUN_TEXT, type ResultLook } from "../core/notch/look.ts";

// THE planner call site, extracted so it is one named thing rather than a closure inside
// app.whenReady(). Typed text and dictated text both arrive here, which is what lets voice
// exist without /core knowing about it — and now it is also directly testable, since
// importing main.ts would boot electron.

export interface ThinkingShell {
  // Turns the bar's "Thinking…" indicator on and off.
  showThinking(on: boolean): void;
  // Where a run that broke before it could report anything says so (M22 prompt 11).
  showResult(text: string, look?: ResultLook): void;
}

// Said when the planner itself threw — the model could not be reached, say — so nothing was
// decided and nothing reported. Fixed text: an error's own message is never shown or logged here,
// because an HTTP client may quote the request it failed to send.
export const RUN_FAILED =
  "I couldn't finish that: something went wrong before anything was done. Check your connection and try again.";

// What a person is told when a run threw: fixed words, chosen by the error's short code at most.
export function failureText(error: unknown, noKey: boolean): string {
  if (noKey) return FIRST_RUN_TEXT;
  const failed = error as { code?: unknown; type?: unknown } | null | undefined;
  return accountProblem(failed?.code, failed?.type) ?? RUN_FAILED;
}

// The error's class, for the console: "APIConnectionError", "TypeError". Never its message.
function errorClass(error: unknown): string {
  if (error instanceof Error) return error.constructor.name || error.name || "Error";
  return typeof error;
}

// A short identifier from an error's own fields, or null. Only word-ish characters, so nothing
// with spaces, quotes or a URL in it is ever printed.
function token(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return null;
  return /^[\w.[\]:-]{1,80}$/.test(value) ? value : null;
}

// Where it was thrown: the first stack frame outside node_modules and Node's internals, as
// `function (file:line)` with the file's BASE NAME only (no folders: they hold the user's name).
function thrownAt(error: Error): string | null {
  for (const line of (error.stack ?? "").split("\n").slice(1)) {
    const match = /^\s*at (?:async )?(?:(\S+) \()?(.+?):(\d+):\d+\)?\s*$/.exec(line);
    if (match === null) continue;
    const path = match[2]!;
    if (/node_modules|^node:|^internal\//.test(path)) continue;
    const file = path.split(/[\\/]/).pop() ?? "";
    const fn = token(match[1]);
    return `${fn === null ? "" : `${fn} `}(${token(file) ?? "?"}:${match[3]})`;
  }
  return null;
}

// The failure, for the console, without its message (M35, H3 live finding: a run failed three
// times in ~50 ms and nothing recorded why — the class name alone, on a console a relaunch had
// closed). The MESSAGE is still never printed: the real SDK's 401 quotes part of the key
// ("Incorrect API key provided: sk-proj-****abcd"), and a parse error quotes the text it choked
// on. What IS printed is structured and short:
//   - the class;
//   - an API error's status, code, type and param (the real OpenAI SDK sets these from the
//     server's error body: `400, context_length_exceeded, invalid_request_error, messages`);
//   - the cause chain (an `APIConnectionError` wraps `TypeError: fetch failed`, which wraps the
//     system error): each cause's class and system `code` (`ENOTFOUND`, `ECONNRESET`);
//   - where it was thrown (see `thrownAt`).
// Every value passes `token`, so anything that is not a short identifier is dropped, not printed.
export function describeFailure(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const record = error as unknown as Record<string, unknown>;
  const fields = (["status", "code", "type", "param"] as const)
    .map((key) => {
      const value = token(record[key]);
      return value === null ? null : `${key} ${value}`;
    })
    .filter((field): field is string => field !== null);
  let cause: unknown = record["cause"];
  for (let depth = 0; depth < 3 && cause instanceof Error; depth++) {
    const code = token((cause as unknown as Record<string, unknown>)["code"]);
    fields.push(`cause ${errorClass(cause)}${code === null ? "" : ` ${code}`}`);
    cause = (cause as unknown as Record<string, unknown>)["cause"];
  }
  const at = thrownAt(error);
  return `${errorClass(error)}${fields.length > 0 ? ` (${fields.join(", ")})` : ""}${at === null ? "" : ` at ${at}`}`;
}

export interface PlannerLike {
  run(instruction: string): Promise<PlannerOutcome>;
}

export function createRunInstruction(
  planner: PlannerLike,
  shell: ThinkingShell,
  // Where a run that THREW is recorded (M23-pre). Optional: without it, a throw is shown and
  // printed but not logged, as before. main.ts passes the same SqliteMemory the planner logs to.
  log?: Pick<ActionLog, "logAction">,
  // M37a. Time this run (core/timing.ts): `now` for the whole run, and `heardMs` (Enter to the
  // transcript) when the hotkey measured one. Absent: the `[main]` line is exactly as before.
  timing?: { heardMs?: number; now: Clock },
  // M39b. Whether the app has no OpenAI key yet (settingsHandlers.ts firstRun). A run that throws
  // then shows the first-run look, whose button opens Settings, instead of RUN_FAILED: with no key
  // nothing can be planned, and "check your connection" would send the user after the wrong thing.
  firstRun?: () => boolean,
): (instruction: string) => Promise<void> {
  return async (instruction: string): Promise<void> => {
    if (instruction.trim().length === 0) return;

    // A planner run is 6-13s, almost all of it waiting on the model, and the bar showed
    // nothing at all during it — a wait that looks identical to a hang. This does not make
    // anything faster; it makes the time legible.
    shell.showThinking(true);
    const started = timing?.now();
    try {
      const outcome = await planner.run(instruction); // captures context, plans, shows the result
      // ONE LINE OF GROUND TRUTH, added at M16.11.
      //
      // Until now the only place an outcome appeared was the command bar, in the renderer — and
      // the bar's own accessibility tree exposes nothing but "Chrome Legacy Window", so there
      // was no way to see what the app had decided except by watching the screen. That is how
      // the M16.9 snapshot bug survived: it produced a perfectly reasonable refusal naming the
      // wrong window, and nothing recorded which window it had actually read.
      //
      // Deliberately the OUTCOME and not the instruction: what was typed may be personal, and
      // the action log already records that with the user's consent. This is what the app did.
      //
      // M17 adds how much of a CHAIN ran, because `refused` alone cannot tell a plan that died
      // on step 1 from one that died on step 3 — and live testing has to be able to tell those
      // apart. Absent entirely for a single-step run, which is what every line before this
      // milestone was.
      const chain = outcome.chain ? ` (chain ${outcome.chain.completed}/${outcome.chain.total})` : "";
      // M29. Which tool stood behind each line of the plan's preview, and the phrase the preview
      // used for it. M28's live run previewed "Capture the selected text unchanged" over a
      // `rewrite`, and only the action log could say so. Tool names and our own phrases — never
      // the model's `describe`, and never an argument.
      const plan = outcome.plan
        ? ` [plan: ${outcome.plan.map((step) => `${step.tool} "${step.phrase}"`).join(" > ")}]`
        : "";
      // M30. For each create with a description: whether it is the clipboard as copied, differs
      // from it, or comes from an earlier step. A long clipboard condensed inside the create call
      // has no step for the preview to show; this says when a description is not what was copied.
      const description = outcome.descriptions
        ? ` [description: ${outcome.descriptions.join(", ")}]`
        : "";
      // M19. What the model was told, on the same ground-truth line as what it then did:
      // whether the email hint was in the prompt, how long the Gmail check took, and how many
      // characters of clipboard went with it. Numbers and a flag — never the clipboard itself.
      const told = outcome.planning
        ? ` [email hint: ${outcome.planning.emailHint ? "sent" : "not sent"}, ` +
          `check ${outcome.planning.emailCheckMs}ms; clipboard: ${outcome.planning.clipboardWithheld === true ? "withheld (screen question, screen off)" : `${outcome.planning.clipboardChars} chars${outcome.planning.clipboardUnchanged === true ? ", unchanged since the last request" : ""}`}; ` +
          `screen: ${outcome.planning.screenOff === true ? "off" : outcome.planning.screenBytes > 0 ? `${Math.max(1, Math.round(outcome.planning.screenBytes / 1024))} KB` : "none"}` +
          // M44 F8: whether the app in front was named to the model, never the name.
          (outcome.planning.appNamed === undefined ? "" : `; app: ${outcome.planning.appNamed ? "named" : "none"}`) +
          "]"
        : "";
      // M32. A `no_tool` answer says which it was: the model's prose, or the fixed refusal.
      const reply = outcome.reply ? ` [reply: ${outcome.reply}]` : "";
      // M43a follow-up (F5). The words asked for a link, so giveLink ran where the model chose openTarget.
      const link =
        (outcome.linkAsked === true ? " [link asked for]" : "") + (outcome.pageAsked === true ? " [page asked for]" : "") +
        (outcome.readerSwapped === true ? " [reader for the window in front]" : "") +
        (outcome.routineAlone === true ? " [only the routine, of a plan]" : "") + (outcome.askedForLater === true ? " [asked again: for later]" : "") +
        (outcome.askedAgain === undefined ? "" : ` [asked again: ${outcome.askedAgain}]`) + (outcome.onlySent === true ? " [only the send, of a plan]" : "") + (outcome.translateAsked === true ? " [translate, not summarize]" : "") +
        (outcome.picked === undefined ? "" : ` [picked by code: ${outcome.picked}]`) +
        (outcome.spokeEarlyMs === undefined ? "" : ` [spoken ${(outcome.spokeEarlyMs / 1000).toFixed(1)} s before it was finished]`) +
        (outcome.fileChosen === true ? " [file chosen]" : "") +
        // M45 eval, R1 to R3: a task or the page reader ran where the model chose openTarget, webSearch or summarize.
        (outcome.taskInstead === "open" ? " [task for open then act]" : "") +
        (outcome.taskInstead === "search" ? " [task for a site search]" : "") +
        // M45's live pass, F10, F14, F6 and F13.
        (outcome.taskInstead === "several" ? " [one task for several]" : "") +
        (outcome.taskInstead === "site" ? " [task on the site in front]" : "") +
        (outcome.taskInstead === "act" ? " [task for an act on the page]" : "") +
        (outcome.taskInstead === "paste" ? " [task for a paste]" : "") +
        (outcome.taskInstead === "shown" ? " [walkthrough for show me how]" : "") +
        (outcome.taskInstead === "refused" ? " [task after a refusal]" : "") +
        (outcome.summaryRead === true ? " [page reader for summarize]" : "");
      // M37a. Where this run's time went: heard, plan, run. Durations only.
      const timed =
        timing === undefined || started === undefined
          ? ""
          : ` [${formatTiming({
              ...(timing.heardMs === undefined ? {} : { heardMs: timing.heardMs }),
              ...(outcome.timing ?? {}),
              runMs: timing.now() - started,
            })}]`;
      // M35 (B5). The result is the user's content — a summary, a draft, the model's prose — so it is
      // marked (`content`): an exported log leaves it out unless the user asks (core/logRedact.ts).
      // Everything before it is the app's own words: status, tool names, phrases, counts.
      console.log(`[main] ${outcome.status}${chain}${plan}${description}${reply}${link}${told}${timed}: ${outcome.strangersWords === true ? `(${outcome.result?.length ?? 0} characters, not written here: they may be from her email)` : content(outcome.result ?? "")}`);
      // M19. When the model's answer was refused before anything ran, print what it actually
      // sent. The message on screen quotes one tool name; diagnosing the "functions." prefix
      // took the action log and a guess, because the plan itself had been thrown away. Console
      // only, and in full — the action log gets the tool names and nothing else.
      // Describes included, on purpose (M29): this records what the model sent, and nothing ran.
      if (outcome.proposed?.plan !== undefined) {
        // The plan's arguments and describes are the model's words about the user's content.
        console.log(`[main] refused plan, as sent: ${content(JSON.stringify(planForLog(outcome.proposed.plan)))}`);
      }
      if (outcome.proposed?.calls !== undefined) {
        // Names only: a multi-call answer's arguments are never decoded (core/llm/openai.ts).
        console.log(`[main] refused tool calls, as sent: ${JSON.stringify(outcome.proposed.calls)}`);
      }
      if (outcome.proposed?.tool !== undefined) {
        console.log(`[main] refused tool name, as sent: ${JSON.stringify(outcome.proposed.tool)}`);
      }
    } catch (error) {
      // A run that THREW never reached its own reporting — found live (M22): an offline model call
      // in `decide` left only an UnhandledPromiseRejectionWarning in the console and nothing in
      // the bar. The hotkey runs this fire-and-forget, so a rejection here is lost. Say so, in
      // fixed words. The console gets the class and the safe structured cause (`describeFailure`,
      // M35), never the error's message.
      console.error(`[main] error: ${describeFailure(error)}`);
      const noKey = firstRun?.() === true;
      const shown = failureText(error, noKey);
      const look: ResultLook = noKey ? { kind: "firstRun" } : { kind: "error" };
      shell.showResult(shown, look);
      // And a row in the action log (M23-pre), shaped like `refuseIncomplete`'s: no tool, no
      // arguments, the instruction as every row records it, and the FIXED text as the result —
      // never the error's message. `error`, not `refused`: something broke; nothing was declined.
      // Guarded on its own: a log that cannot be written must not undo the report above.
      if (log !== undefined) {
        try {
          log.logAction({
            ts: new Date().toISOString(),
            instruction,
            tool: null,
            arguments: null,
            result: shown,
            status: "error",
          });
        } catch {
          console.error("[main] error: the action log could not record it");
        }
      }
    } finally {
      // finally, not after: a thrown planner must not leave the bar claiming to think
      // forever. There is no path out of here that keeps the indicator up.
      shell.showThinking(false);
    }
  };
}
