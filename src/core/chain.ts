import { toSpokenLine } from "./speech.ts";
import type { Feature } from "./setup.ts";
import { checkReference } from "./memory/checkReference.ts";
import type {
  ActionLogEntry,
  CapturedContext,
  Memory,
  PlannedStep,
  Tool,
  ToolInput,
  ToolSchema,
} from "./types.ts";

// The pure half of a chained run (M17): is this plan runnable, what does a step's arguments
// actually resolve to, and what does the user get told about it.
//
// Everything here is a decision, not an effect — no shell, no LLM, no clock. The planner does
// the running; this decides what may run and how it is described. Same split `core/screen/`
// uses (a deterministic gate beside a transport) and `core/speech.ts` uses (pure derivation
// beside a synthesizer), and for the same reason: the half that can be wrong is the half worth
// testing, and it is the half that has no excuse for needing a live run to prove.

// The hard cap on a chain. Exceeding it is a NAMED REFUSAL, never a silent truncation and never
// a guess at which steps mattered most — dropping step 3 of a 4-step plan would do something
// the user did not ask for while reporting success.
//
// Three, because that is what the registry can actually express: the longest genuinely useful
// chain in it is draftReply → reviseDraft → sendReply, and the discussion that scoped this
// milestone said "2-3 known steps". A cap that is larger than anything real would only ever be
// hit by a model that had misunderstood the request.
export const MAX_STEPS = 3;

// A plan longer than that. Says what to do instead, in words a person can act on (live finding
// after M23: four actions in one instruction). Plain ASCII, so it is spoken as written.
export const OVER_STEP_CAP = `That's more than ${MAX_STEPS} steps. Say the first three, then the rest.`;

// `{step1}` — a whole earlier result, dropped into a text argument.
//
// Detection is LENIENT on purpose while the documented form is strict. `{ step 1 }` is not what
// the prompt asks for, but a near-miss that went undetected would sail through validation as a
// literal and end up inside an email as the characters "{ step 1 }". Catching the loose forms
// means they are either substituted correctly or refused by name, and never silently sent.
const PLACEHOLDER = /\{\s*step\s*(\d+)\s*\}/gi;

// The provider's own namespace for tools, which a model sometimes writes into a tool name (M19).
//
// Internally OpenAI's models see every tool as `functions.<name>`. In a direct tool call the
// name travels in a structured field and arrives clean. A plan step's `tool` is a STRING THE
// MODEL TYPES, and now and then it types the name the way it sees it: live testing got
// "functions.linear__create_issue", and the action log holds a "functions.readSchedule" from a
// month earlier. Both were refused as tools the app does not have — a correct refusal of a plan
// that was, apart from one prefix, exactly right.
const PROVIDER_PREFIX = "functions.";

// The name on this run's menu that `proposed` refers to — or `proposed` itself, unchanged, when
// it refers to nothing.
//
// THE CLOSED WORLD IS NOT LOOSENED BY THIS, and the rule is written to make that checkable:
//
//   1. A name already on the menu is returned as it is.
//   2. Otherwise, if it starts with EXACTLY "functions." — once, case-sensitive — the prefix is
//      removed, and the remainder is accepted ONLY if it is EXACTLY a name on the menu.
//   3. Anything else comes back untouched, and is refused downstream by the same unknown-tool
//      check as ever, quoting what the model actually wrote.
//
// So the only strings this can ever return are a menu name or the original input. Nothing is
// trimmed, lower-cased, fuzzy-matched or stripped twice: "Functions.readEmail",
// "functions.functions.readEmail", "functions.reademail" and "functions.plan" (`plan` is never
// on the menu) all stay refused. Neither do the OTHER forms the log holds —
// "multi_tool_use.parallel" and "parallel" — which are not a prefixed tool name at all but the
// model reaching for parallel calls, and name nothing this app has.
export function canonicalToolName(proposed: string, menu: readonly string[]): string {
  if (menu.includes(proposed)) return proposed;
  if (!proposed.startsWith(PROVIDER_PREFIX)) return proposed;
  const bare = proposed.slice(PROVIDER_PREFIX.length);
  return menu.includes(bare) ? bare : proposed;
}

export type PlanCheck = { ok: true } | { ok: false; reason: string };

// What the pre-flight needs to know about a tool — and nothing about what it does.
export type ReferenceDeclaration = Pick<Tool, "name" | "referenceArgs" | "resolvesReferences">;

// A reference a plan names that memory could not place: which step (zero-based), which of the
// tool's arguments, and the words as the plan wrote them.
export interface UnknownReference {
  step: number;
  key: string;
  said: string;
}

export type PreflightCheck =
  | { ok: true }
  | { ok: false; reason: string; unknown?: UnknownReference };

export type ArgCheck =
  | { ok: true; args: ToolInput }
  | { ok: false; reason: string };

// Can this plan run at all? Asked ONCE, before anything happens.
//
// Everything checkable without running anything is checked here, and that is deliberate: the
// plan is narrated to the user before step 1 executes, and narrating a plan that was always
// going to die on step 2 for a structural reason would be announcing something untrue. The
// failures that CANNOT be known in advance — a tool refusing, a step producing nothing to pass
// on — stop the chain mid-flight instead, with the accounting `stoppedMessage` writes.
export function validatePlan(
  steps: readonly PlannedStep[],
  tools: readonly ToolSchema[],
): PlanCheck {
  // Defensive: `parsePlan` already rejects an empty plan as unreadable. Reachable when a plan
  // is constructed directly rather than parsed — which is exactly what the tests do.
  if (steps.length === 0) {
    return { ok: false, reason: "I ended up with no steps to run." };
  }

  // Decided by the PLAN's length alone — never by counting actions in the instruction's words,
  // which would refuse in code something the model may have planned correctly.
  if (steps.length > MAX_STEPS) {
    return { ok: false, reason: OVER_STEP_CAP };
  }

  for (const [index, step] of steps.entries()) {
    const schema = tools.find((tool) => tool.name === step.tool);
    if (schema === undefined) {
      // The same closed-world rule the single-tool path applies, at every position in the plan.
      // `plan` itself is caught here for free: it is not in the registry, so a plan that tried
      // to nest a plan is refused with no special case anywhere.
      return {
        ok: false,
        reason:
          `My plan for that used a tool I don't have ("${step.tool}"), so I didn't start it.`,
      };
    }

    const references = placeholdersIn(step.arguments);
    for (const { step: n, key } of references) {
      // BACKWARD ONLY, AND THAT IS THE DECISION. `n` may name ANY earlier step, not just the
      // one immediately before — "summarize this, add it to Notion, and send the summary to the
      // team" wants step 1 from step 3, because step 2's result is the confirmation sentence
      // "Added to <page>." and not the content. Restricting to adjacency would make that plan
      // unexpressible while giving the model no way to know it.
      //
      // What is forbidden is FORWARD or SELF: a step cannot use a result that does not exist
      // when it runs. Checking it here rather than at substitution time is what lets the whole
      // plan be refused before it is narrated.
      if (n < 1 || n > steps.length) {
        return {
          ok: false,
          reason:
            `Step ${index + 1} of my plan referred to a step ${n} that isn't in it, ` +
            `so I didn't start it.`,
        };
      }
      if (n > index) {
        return {
          ok: false,
          reason:
            `Step ${index + 1} of my plan needed step ${n}'s result, which hasn't happened ` +
            `by then, so I didn't start it.`,
        };
      }

      // A whole result substituted into an argument that isn't text. `createEvent`'s `start`
      // wants an ISO instant; a schedule listing pasted there would reach the user as a
      // confusing date error from deep inside the tool instead of as "I planned that wrong".
      //
      // LIMIT, STATED: only TOP-LEVEL properties are type-checked. A placeholder nested inside
      // an array or object (`attendees: ["{step1}"]`) is allowed through and left to the tool's
      // own argument validation, which already refuses with a UserFixableError. Reasoning about
      // `items` schemas is more machinery than the case has ever justified.
      const declared = declaredType(schema, key);
      if (declared !== null && declared !== "string") {
        return {
          ok: false,
          reason:
            `Step ${index + 1} of my plan put step ${n}'s result into "${key}", which isn't ` +
            `text, so I didn't start it.`,
        };
      }
    }
  }

  return { ok: true };
}

// Does every reference this plan NAMES mean something? Asked ONCE, after `validatePlan` and
// before step 1 — before anything is narrated, run or confirmed.
//
// `validatePlan` settles what is knowable from the plan's shape. This settles the one further
// thing that is knowable in advance but needs memory to know: live testing twice created a real
// issue at step 2 and then stopped at step 3 because "the bugs channel" meant nothing, leaving
// an issue nobody was told about — and re-running after teaching the channel filed it again.
//
// THE RULE, per step, for a tool that declares `referenceArgs`:
//
//   - An argument containing `{stepN}` cannot be judged yet. It is SKIPPED, and checked where it
//     always was: by the step, on the real value, when execution gets there.
//   - Every other declared argument is put to `checkReference` — the same rule, over the same
//     `memory.resolve`, that the planner's own resolution and `checkChannel` use.
//   - The step is refused only when NONE of its declared arguments is usable or still pending.
//     The list is read as ALTERNATIVES because that is what `openTarget`'s are: "the Spotify web
//     player" is phrased like a reference, is in nobody's memory, and opens perfectly well from
//     the URL beside it. For a tool declaring one argument, "none" and "each" are the same thing.
//
// What it must never do is refuse a plan the steps would have run. It can still let through a
// plan a step later refuses — a literal channel that does not exist, a target that is neither a
// reference nor a URL — and that step then stops the chain exactly as before.
//
// NOT A SECOND GATE. It reads arguments and memory, and nothing else: no tool is called, nothing
// is shown, and a tool that declares nothing — or opts out of resolution — is never looked at.
//
// A refusal for an UNRESOLVED reference also says, as data, what it could not place and where
// (`unknown`). The reason is still the whole message; `unknown` is for a caller that may be able
// to do better than refuse — the planner asks the user about some of them.
export function preflightReferences(
  steps: readonly PlannedStep[],
  tools: readonly ReferenceDeclaration[],
  memory: Pick<Memory, "resolve">,
): PreflightCheck {
  for (const [index, step] of steps.entries()) {
    const tool = tools.find((candidate) => candidate.name === step.tool);
    const declared = tool?.resolvesReferences === false ? [] : (tool?.referenceArgs ?? []);
    const [first] = declared;
    if (first === undefined) continue;

    let usable = false;
    let unknown: { key: string; said: string } | null = null;
    for (const key of declared) {
      const value = step.arguments[key];
      if (typeof value === "string" && hasPlaceholder(value)) {
        usable = true;
        break;
      }
      const check = checkReference(value, memory);
      if (check.ok) {
        usable = true;
        break;
      }
      if (check.why === "unresolved") unknown ??= { key, said: check.said };
    }
    if (usable) continue;

    const where = `Step ${index + 1} of my plan`;
    if (unknown === null) {
      return { ok: false, reason: `${where} left "${first}" empty, so I didn't start it.` };
    }
    return {
      ok: false,
      reason:
        `${where} needs "${unknown.said}", ${UNKNOWN_REFERENCE}, so I ` +
        `didn't start it — teach me with: remember ${unknown.said} is <what it is>.`,
      unknown: { step: index, ...unknown },
    };
  }

  return { ok: true };
}

// The clause that makes a pre-flight refusal an UNKNOWN-REFERENCE refusal. One constant, used to
// write the sentence above and to recognise it below, so the two cannot drift apart.
const UNKNOWN_REFERENCE = "and I don't know what that refers to yet";

// Was this turn a plan the pre-flight refused because it named something memory could not place?
//
// The planner asks this about the last action-log row before showing it to the model as "the
// previous turn" (core/planner.ts, `decide`), and leaves such a row out. Found live: shown
// "... teach me with: remember the bugs channel is <what it is>", the model stopped writing the
// plan and replied in prose with its own "what is the bugs channel?" — which the app displays as
// a result, not as a question anything is waiting on.
//
// RECOGNISED BY ITS WORDS, because the row is all there is: the log is deliberately left exactly
// as it was (it is the record of what the user was told), and it has no column for "why". Three
// things must all hold — a refused turn, with no tool (a plan-level refusal, never one tool's
// own), carrying the clause this file writes. A lone `sendMessage` refusing in its own words is
// a different row and is still shown.
export function isUnknownReferenceRefusal(
  entry: Pick<ActionLogEntry, "status" | "tool" | "result">,
): boolean {
  return (
    entry.status === "refused" &&
    entry.tool === null &&
    entry.result !== null &&
    entry.result.includes(UNKNOWN_REFERENCE)
  );
}

// --- Content the user pointed at, and nothing read it -----------------------------------------
//
// THE FAILURE. "File this bug in Linear and tell the social channel", with nothing telling the
// model an email is open and nothing on the clipboard, sometimes came back as a plan that files
// an issue titled "Bug report" with no description, and reads nothing. Recorded on gpt-5 at its
// default effort and on gpt-5-mini at low. The plan preview shows the model's own words for each
// step ("File the bug in Linear"), so nothing on screen says nothing was read; the confirm
// dialog does say "(no description)", and a person approved exactly this live (EX-7, M19).
//
// THE RULE — refuse only when ALL FOUR hold (the planner calls this before anything is narrated,
// asked, admitted or run, on every path: a plan, a one-step plan, a lone call):
//
//   1. the instruction POINTS at something: this / that / these / those, or "the email",
//      "the bug", ... (`pointsAtSomething`). "Create a Linear issue titled X" points at nothing,
//      so a create the user dictated is never refused for having no description.
//   2. NOTHING IN THE PLAN USED IT (`usesPointedContent`): no step of a tool that reads what the
//      user is pointing at (`Tool.readsContext`), and no argument that contains the captured
//      clipboard text — a model that copied "these notes" into an argument has used them.
//   3. a CREATE WITH NO CONTENT (`emptyCreates`): a tool that declares `contentArg`, its body
//      absent or blank, and no `{stepN}` in any of its arguments (a title built from an earlier
//      step was fed by that step, and the preview names the step).
//   4. that create's TITLE IS NOT THE USER'S OWN WORDS (`titleIsTheirWords`): "file this: dark
//      mode toggle resets" gives a title made of what the user said, which is content, not
//      invention.
//
// Declarative, like everything else the planner gates on: it reads `contentArg` and
// `readsContext` and never knows which tool it is looking at. Measured before it was built
// against every recorded answer containing a create (77) and eight legitimate synthetic cases:
// it refuses the four recorded misses and nothing else (tests/unreadContent.test.ts).
//
// The wording is fixed and from code — no model text in it (M21: anything a model writes can
// imitate the app) — ASCII only, for the speech engine, and one paragraph, so the spoken form is
// the whole of it.
export const UNREAD_CONTENT =
  "I didn't file that issue. Nothing in my plan reads what you pointed at, so it would only " +
  "have had a made-up title. Open the email or copy the text, then ask again.";

const POINTING =
  /\b(this|that|these|those)\b|\bthe (email|message|mail|bug|report|thread|text|selection)\b/i;

// Clause 1. Over the user's own words only.
export function pointsAtSomething(instruction: string): boolean {
  return POINTING.test(instruction);
}

// A clipboard shorter than this is ignored by clause 2's clipboard test: a stray two-letter
// clipboard found inside some argument must not switch the whole check off.
export const MIN_CLIPBOARD_CHARS = 8;

const squash = (text: string): string => text.replace(/\s+/g, " ").trim();

type ContentDeclaration = Pick<Tool, "name" | "contentArg" | "readsContext">;

const declared = <T extends Pick<Tool, "name">>(tools: readonly T[], name: string): T | undefined =>
  tools.find((tool) => tool.name === name);

// Clause 2 — true when the plan DID use what the user pointed at: a step that reads it, or an
// argument containing the clipboard's text (whitespace-normalised).
export function usesPointedContent(
  steps: readonly PlannedStep[],
  tools: readonly ContentDeclaration[],
  clipboard: string | null,
): boolean {
  for (const step of steps) {
    const reads = declared(tools, step.tool)?.readsContext;
    if (reads === true) return true;
    if (typeof reads === "function" && reads(step.arguments)) return true;
  }
  const copied = clipboard === null ? "" : squash(clipboard);
  if (copied.length < MIN_CLIPBOARD_CHARS) return false;
  return steps.some((step) => {
    let found = false;
    forEachString(step.arguments, (text) => {
      if (squash(text).includes(copied)) found = true;
    });
    return found;
  });
}

// Clause 3 — every create step with no content: body absent or blank, and no `{stepN}` in any of
// its arguments. Returned with the title it would have had, for clause 4.
export function emptyCreates(
  steps: readonly PlannedStep[],
  tools: readonly ContentDeclaration[],
): { step: number; title: string }[] {
  const found: { step: number; title: string }[] = [];
  steps.forEach((step, index) => {
    const content = declared(tools, step.tool)?.contentArg;
    if (content === undefined) return;
    const body = step.arguments[content.body];
    const blank =
      body === undefined || body === null || (typeof body === "string" && body.trim() === "");
    if (!blank || placeholdersIn(step.arguments).length > 0) return;
    const title = step.arguments[content.title];
    found.push({ step: index, title: typeof title === "string" ? title : "" });
  });
  return found;
}

const STOPWORDS = new Set([
  "a", "an", "the", "in", "on", "of", "for", "to", "and", "with", "is", "it", "this", "that",
  "from", "as", "at", "by", "be", "my",
]);
const wordsOf = (text: string): string[] => text.toLowerCase().match(/[a-z0-9]+/g) ?? [];

// Clause 4's escape — true when every content word of the title is a word the user said. An
// empty title is nobody's words.
export function titleIsTheirWords(title: string, instruction: string): boolean {
  const content = wordsOf(title).filter((word) => !STOPWORDS.has(word));
  if (content.length === 0) return false;
  const said = new Set(wordsOf(instruction));
  return content.every((word) => said.has(word));
}

// All four clauses. `steps` must already carry canonical tool names (the planner's
// `canonicalToolName`), or a `functions.`-prefixed create would not be recognised as one.
export function checkUnreadContent(
  instruction: string,
  context: Pick<CapturedContext, "selectedText">,
  steps: readonly PlannedStep[],
  tools: readonly ContentDeclaration[],
): PlanCheck {
  if (!pointsAtSomething(instruction)) return { ok: true };
  if (usesPointedContent(steps, tools, context.selectedText)) return { ok: true };
  const invented = emptyCreates(steps, tools).filter(
    (create) => !titleIsTheirWords(create.title, instruction),
  );
  return invented.length === 0 ? { ok: true } : { ok: false, reason: UNREAD_CONTENT };
}

// The row this refusal leaves, recognised by its fixed text — kept out of the NEXT planning
// call's previous turn for the reason `isUnknownReferenceRefusal` is (M21: a refusal shown to the
// model made it answer the next instruction in prose).
export function isUnreadContentRefusal(
  entry: Pick<ActionLogEntry, "status" | "tool" | "result">,
): boolean {
  return entry.status === "refused" && entry.tool === null && entry.result === UNREAD_CONTENT;
}

// --- A blank the model left, which nothing will fill (M28) ------------------------------------
//
// THE FAILURE. Measured in M28's eval: "log this as an issue and let #bugs know", nothing on
// screen, came back as a create whose description was the literal text "{selected_text}". It is
// not a `{stepN}`, so nothing substitutes it; the body is not blank, so `checkUnreadContent`
// passes it; and the issue would be filed reading "{selected_text}" once a person approved it.
//
// THE RULE. Refuse when an argument holds a BLANK — a brace pair around a single bare name,
// `{selected_text}` or `{clipboard}` — that is not a `{stepN}` and that the user's own text does
// not contain. Refuses; never rewrites.
//
// HOW A BLANK IS TOLD FROM A BRACE IN SOMEONE'S TEXT:
//   1. SHAPE: `{`, optional spaces, a name — a letter or underscore, then letters, digits, `_`,
//      `.` or `-` — optional spaces, `}`. Nothing else inside. JSON (`{"a": 1}`), code
//      (`{ return x; }`), sets (`{1, 2}`), an empty `{}` and prose in braces (`{see below}`) have
//      a quote, a colon, a comma, a digit first, nothing, or a space between words, and are not
//      this shape.
//   2. WHOSE TEXT: a blank that appears in the instruction or the captured clipboard is the
//      user's — a format string they copied ("Hello {name}"), a template they dictated — and
//      copying it into an argument is copying their words. Only a blank the model wrote itself
//      is refused.
//   3. `{stepN}` in any of the lenient forms `PLACEHOLDER` accepts is a reference, and
//      `validatePlan` already judges those.
//
// Like `checkUnreadContent`, it runs on every path before anything is narrated, asked, admitted
// or run, and reads arguments only — never which tool it is.
export const UNFILLED_BLANK =
  "I didn't start that. My plan had a blank in curly braces that nothing would fill in, so " +
  "it would have gone out as those characters. Copy the text you mean, or say it, then ask again.";

const BLANK = /\{\s*([A-Za-z_][A-Za-z0-9_.-]*)\s*\}/g;

// Every blank in `steps`' arguments that is neither a `{stepN}` nor in the user's own text.
export function unfilledBlanks(
  steps: readonly PlannedStep[],
  theirs: readonly (string | null)[],
): string[] {
  const found: string[] = [];
  for (const step of steps) {
    forEachString(step.arguments, (text) => {
      for (const match of text.matchAll(BLANK)) {
        const blank = match[0];
        if (hasPlaceholder(blank)) continue;
        if (theirs.some((own) => own !== null && own.includes(blank))) continue;
        found.push(blank);
      }
    });
  }
  return found;
}

export function checkUnfilledBlanks(
  instruction: string,
  context: Pick<CapturedContext, "selectedText">,
  steps: readonly PlannedStep[],
): PlanCheck {
  return unfilledBlanks(steps, [instruction, context.selectedText]).length === 0
    ? { ok: true }
    : { ok: false, reason: UNFILLED_BLANK };
}

// Kept out of the next planning call's previous turn, like the unread-content refusal: its "ask
// again" is advice to the person, not context for the model.
export function isUnfilledBlankRefusal(
  entry: Pick<ActionLogEntry, "status" | "tool" | "result">,
): boolean {
  return entry.status === "refused" && entry.tool === null && entry.result === UNFILLED_BLANK;
}

// --- A step nobody asked for, before a create (M30) -------------------------------------------
//
// THE FAILURE. M27's live finding, measured in M28 and seen again in M29: with text copied,
// "create a linear issue and send to fun" was sometimes planned summarize > create > send, and
// once rewrite > create. Nobody asked for a summary or a rewording, and the issue would have
// carried the model's version of the text, not the user's. With nothing copied, "log this as an
// issue and let #bugs know" was planned summarize > create > send in 14 of 25 recorded answers,
// and stops at "Nothing to summarize". Two prompt wordings fixed it in M28's eval and each broke
// a control, so it is judged here, in code, instead.
//
// THE RULE. Refuse a plan in which a step of a tool that declares `askedForBy` (summarize,
// rewrite) comes BEFORE a create (`contentArg`), unless the instruction says one of THAT tool's
// own words. Refuses; never rewrites the plan. A step that is not before a create — a plan that
// only summarizes, or one that summarizes after filing — is not looked at.
//
// HOW A WORD IS MATCHED (`saysAny`): whole words, case-insensitive, over the user's instruction
// only — never the clipboard, which is the text being filed and can say anything. A two-word entry
// also matches with one object word between ("sum this up", "boil it down", "clean that up").
// Inflected forms are not listed and do not match ("summarized"), nor do words the lists lack
// ("one-line"); and a listed word that is part of the bug itself ("the summarize button is
// broken") lets the step through. Measured in tests/unaskedSteps.test.ts; the gaps are in spec §5b.
//
// Not on the lone-call path: one call has no step before it. Like the two checks above, it runs
// before anything is narrated, asked, admitted or run, and reads declarations, never tool names.
//
// Two fixed wordings, chosen by whether anything was copied. With nothing, the step had nothing to
// work from and asking again the same way would not help; with text, filing it as it is or asking
// for the step by name are the two ways forward.
export const UNASKED_STEP_NO_TEXT = "I'd need text to work from. Copy it, then ask again.";
export const UNASKED_STEP =
  "I won't summarize/reword it unless you ask. Ask again to file it as it is, or say " +
  "'summarize' / 'rewrite' if you want that.";

// The object words a two-word entry may take between its words.
const OBJECT_WORD = "(?:it|this|that|these|those|them)";
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function wordPattern(word: string): RegExp {
  const parts = word.trim().toLowerCase().split(/\s+/).map(escapeRegExp);
  const between = parts.length === 2 ? `\\s+(?:${OBJECT_WORD}\\s+)?` : "\\s+";
  return new RegExp(`(?<![a-z0-9])${parts.join(between)}(?![a-z0-9])`, "i");
}

// Whether `instruction` says any of `words`, by the rules above.
export function saysAny(instruction: string, words: readonly string[]): boolean {
  return words.some((word) => wordPattern(word).test(instruction));
}

type AskDeclaration = Pick<Tool, "name" | "contentArg" | "askedForBy">;

// The index of every step whose tool declares `askedForBy`, that comes before a create, and whose
// tool's words the instruction does not say.
export function unaskedSteps(
  instruction: string,
  steps: readonly PlannedStep[],
  tools: readonly AskDeclaration[],
): number[] {
  let lastCreate = -1;
  steps.forEach((step, index) => {
    if (declared(tools, step.tool)?.contentArg !== undefined) lastCreate = index;
  });
  const found: number[] = [];
  for (let index = 0; index < lastCreate; index++) {
    const step = steps[index];
    const words = step === undefined ? undefined : declared(tools, step.tool)?.askedForBy;
    if (words !== undefined && !saysAny(instruction, words)) found.push(index);
  }
  return found;
}

// `steps` must already carry canonical tool names, as for `checkUnreadContent`.
export function checkUnaskedSteps(
  instruction: string,
  context: Pick<CapturedContext, "selectedText">,
  steps: readonly PlannedStep[],
  tools: readonly AskDeclaration[],
): PlanCheck {
  if (unaskedSteps(instruction, steps, tools).length === 0) return { ok: true };
  const copied = context.selectedText !== null && context.selectedText.trim().length > 0;
  return { ok: false, reason: copied ? UNASKED_STEP : UNASKED_STEP_NO_TEXT };
}

// Kept out of the next planning call's previous turn, like the two refusals above: "ask again" is
// advice to the person, not context for the model.
export function isUnaskedStepRefusal(
  entry: Pick<ActionLogEntry, "status" | "tool" | "result">,
): boolean {
  return (
    entry.status === "refused" &&
    entry.tool === null &&
    (entry.result === UNASKED_STEP || entry.result === UNASKED_STEP_NO_TEXT)
  );
}

// --- Where a create's description came from (M30, the console only) ---------------------------
//
// M29's live run saw a long clipboard condensed INSIDE the create call, with no step to show it,
// and M30's investigation could not confirm a single case. So nothing judges it; this only
// measures it, for the `[main]` line: for each create with a description, whether that description
// is the clipboard (whitespace aside), something else, or an earlier step's result.
export type DescriptionSource = "equals clipboard" | "differs from clipboard" | "from an earlier step";

export function createDescriptions(
  steps: readonly PlannedStep[],
  tools: readonly Pick<Tool, "name" | "contentArg">[],
  clipboard: string | null,
): DescriptionSource[] {
  const found: DescriptionSource[] = [];
  for (const step of steps) {
    const content = declared(tools, step.tool)?.contentArg;
    if (content === undefined) continue;
    const body = step.arguments[content.body];
    if (typeof body !== "string" || body.trim() === "") continue;
    if (hasPlaceholder(body)) found.push("from an earlier step");
    else if (clipboard !== null && squash(body) === squash(clipboard)) found.push("equals clipboard");
    else found.push("differs from clipboard");
  }
  return found;
}

// --- A send the instruction asked for, missing from the answer (M31) --------------------------
//
// THE FAILURE. "create a linear issue and send to fun", with a long clipboard and no email open,
// sometimes came back as a lone create: the issue would have been filed and fun never told. M30's
// scripted run: 4 of 12. M31's recon: 3 of 6 with a fresh action log, 0 of 6 with a shared one,
// all three lone tool calls. Live, row 559 filed a real issue that way ("…send update to fun and
// note changes in notion"). Nothing checked that a requested send made it into the answer.
//
// THE RULE. Refuse a plan or a lone call that holds a create (`contentArg`) and no step of a tool
// declaring `askedWithCreateBy` (`sendMessage`), when the INSTRUCTION says one of that tool's
// words with a destination the app knows. Refuses; never adds the missing step. A send anywhere
// in the plan, before the create or after it, is the send; an answer with no create is never
// looked at.
//
// "ASKS FOR A SEND" = A WORD PLUS A KNOWN DESTINATION (`asksFor`). Over the instruction only, with
// quoted text removed, one clause at a time (split at , . ; : ! ?):
//   - the word, as a whole token ("post-merge" is not "post"), then either the destination at
//     once ("tell fun", "ping the team") or up to three object words and to / in / on / into
//     before it ("send to fun", "share it in #social"). An entry with "..." takes the destination
//     in that place ("let #bugs know").
//   - the destination, up to four words, longest first, is KNOWN when it is a #name; or memory
//     resolves it (the lookup `checkReference` makes) to a #channel; or, without a leading
//     "the" / "my" and a trailing "channel", it is a bare name whose #channel memory holds as some
//     fact's value ("fun" when a fact says "#fun").
// A bare name is NOT taken as given, as `checkReference` would take it: that would make any word
// after "to" a destination ("an issue to tell users about downtime"). A real Slack channel memory
// has never been told about is therefore not known, and a drop to it is let through.
//
// Like the checks above: before anything is narrated, asked, admitted or run; declarations, never
// tool names; and the instruction, never the clipboard.
export const DROPPED_SEND =
  "You asked me to send it too, but my plan had no send step, so nothing was filed. Ask again, " +
  "or file it and send it as two requests.";

// What the app knows about channels, from memory, for one check.
export interface ChannelKnowledge {
  // A phrase's remembered value (`memory.resolve`), or null.
  resolve(phrase: string): string | null;
  // Every channel some fact's value names, lowercase with its "#".
  known: ReadonlySet<string>;
}

const CHANNEL_NAME = /^#[a-z0-9][a-z0-9_-]*$/;
const PREPOSITION = new Set(["to", "in", "on", "into"]);
const MAX_OBJECT_WORDS = 3;
const MAX_DESTINATION_WORDS = 4;

export function channelKnowledge(memory: Pick<Memory, "resolve" | "query">): ChannelKnowledge {
  const known = new Set(
    memory
      .query("")
      .map((fact) => fact.value.trim().toLowerCase())
      .filter((value) => CHANNEL_NAME.test(value)),
  );
  return { resolve: (phrase) => memory.resolve(phrase)?.value ?? null, known };
}

// The instruction as clauses of lowercase tokens, quoted text removed. Edge punctuation is
// trimmed from each token; a leading "#" and inner hyphens stay.
function clausesOf(instruction: string): string[][] {
  const unquoted = instruction
    .replace(/"[^"]*"|“[^”]*”/g, " ")
    .replace(/(^|\s)'[^']*'(?=\s|$|[.,;:!?])/g, " ");
  return unquoted
    .split(/[,.;:!?]/)
    .map((clause) =>
      clause
        .toLowerCase()
        .split(/\s+/)
        .map((token) => token.replace(/^[^a-z0-9#]+|[^a-z0-9]+$/g, ""))
        .filter((token) => token.length > 0),
    );
}

// Also asked by core/messageWords.ts: who a dictated message is for.
export function isKnownDestination(words: readonly string[], channels: ChannelKnowledge): boolean {
  if (words.length === 1 && CHANNEL_NAME.test(words[0] ?? "")) return true;
  const value = channels.resolve(words.join(" "))?.trim().toLowerCase() ?? "";
  if (CHANNEL_NAME.test(value)) return true;
  let bare = [...words];
  if (bare[0] === "the" || bare[0] === "my") bare = bare.slice(1);
  if (bare.length > 1 && bare[bare.length - 1] === "channel") bare = bare.slice(0, -1);
  return bare.length === 1 && channels.known.has(`#${bare[0]}`);
}

// A known destination starting at `from`, up to `MAX_DESTINATION_WORDS` words and not past `to`.
function destinationAt(tokens: readonly string[], from: number, to: number, channels: ChannelKnowledge): boolean {
  for (let length = Math.min(MAX_DESTINATION_WORDS, to - from); length >= 1; length--) {
    if (isKnownDestination(tokens.slice(from, from + length), channels)) return true;
  }
  return false;
}

// Whether `instruction` asks for this action, by the rules above.
export function asksFor(instruction: string, words: readonly string[], channels: ChannelKnowledge): boolean {
  for (const tokens of clausesOf(instruction)) {
    for (const entry of words) {
      const [head = "", tail] = entry.toLowerCase().split("...").map((part) => part.trim());
      if (head.length === 0) continue;
      for (let at = 0; at < tokens.length; at++) {
        if (tokens[at] !== head) continue;
        if (tail !== undefined) {
          // "let ... know": the destination is exactly what stands between.
          const end = tokens.indexOf(tail, at + 1);
          if (end > at + 1 && end - at - 1 <= MAX_DESTINATION_WORDS && isKnownDestination(tokens.slice(at + 1, end), channels)) {
            return true;
          }
          continue;
        }
        // The destination at once: "tell fun", "ping the team".
        if (destinationAt(tokens, at + 1, tokens.length, channels)) return true;
        // Or after up to three object words and a preposition: "send it to fun".
        for (let gap = 0; gap <= MAX_OBJECT_WORDS; gap++) {
          const preposition = at + 1 + gap;
          if (preposition >= tokens.length) break;
          if (PREPOSITION.has(tokens[preposition] ?? "") && destinationAt(tokens, preposition + 1, tokens.length, channels)) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

type SendDeclaration = Pick<Tool, "name" | "contentArg" | "askedWithCreateBy">;

// The tools the instruction asked for that the answer has no step of — when the answer holds a
// create. `steps` must carry canonical tool names.
export function droppedSends(
  instruction: string,
  steps: readonly PlannedStep[],
  tools: readonly SendDeclaration[],
  channels: ChannelKnowledge,
): string[] {
  if (!steps.some((step) => declared(tools, step.tool)?.contentArg !== undefined)) return [];
  return tools
    .filter((tool) => tool.askedWithCreateBy !== undefined)
    .filter((tool) => !steps.some((step) => step.tool === tool.name))
    .filter((tool) => asksFor(instruction, tool.askedWithCreateBy ?? [], channels))
    .map((tool) => tool.name);
}

export function checkDroppedSends(
  instruction: string,
  steps: readonly PlannedStep[],
  tools: readonly SendDeclaration[],
  channels: ChannelKnowledge,
): PlanCheck {
  return droppedSends(instruction, steps, tools, channels).length === 0
    ? { ok: true }
    : { ok: false, reason: DROPPED_SEND };
}

// --- What was read, missing from the message (the 50-task test, 2026-12-27) ---------------------
//
// THE FAILURE. "Check my calendar for tomorrow and send it to my team" came back once as readSchedule, then a sendMessage whose `notes`
// were the model's own: "Tomorrow's schedule is being reviewed — please plan around any listed meetings." The calendar was read and
// thrown away, and a made-up message was offered under the user's name.
//
// THE RULE. A plan is wrong when the instruction says to send "it" (`SENDS_IT`), a step that only reads (`risk: "safe"`) comes before a
// send, and no later step carries that step's result. The planner asks the model once more (core/askedAct.ts) and then refuses.
// "This" and "these" are left out: with something copied they are the clipboard. Like the checks above it reads the instruction and
// declarations, never the clipboard and never a tool's name.
export const READ_NOT_SENT =
  "My plan would have sent a message without what I'd read for it, so I didn't start. Ask me again, or for one thing at a time.";

const SENDS_IT =
  /\b(?:send|post|share|forward|message)\s+(?:it|that|them|(?:the|a)\s+(?:summary|result|results|answer|list|schedule|details))\s+(?:to|in|on|into)\b/i;

// Whether she asks for something made in this request to be sent on: "… and post it to the social channel".
export const sendsItOn = (instruction: string): boolean => SENDS_IT.test(instruction);

export function losesWhatWasRead(
  instruction: string,
  steps: readonly PlannedStep[],
  tools: readonly Pick<Tool, "name" | "risk" | "askedWithCreateBy">[],
): boolean {
  if (!sendsItOn(instruction)) return false;
  return steps.some((step, index) => {
    if (declared(tools, step.tool)?.risk !== "safe") return false;
    const later = steps.slice(index + 1);
    if (!later.some((after) => declared(tools, after.tool)?.askedWithCreateBy !== undefined)) return false;
    return !later.some((after) => placeholdersIn(after.arguments).some((reference) => reference.step === index + 1));
  });
}

export function isReadNotSentRefusal(entry: Pick<ActionLogEntry, "status" | "tool" | "result">): boolean {
  return entry.status === "refused" && entry.tool === null && entry.result === READ_NOT_SENT;
}

// A plan naming a feature that is not set up (M35, core/setup.ts). Judged FIRST — before every
// other pre-flight check, any question, admission, narration, `prepare` or step — because no
// other answer is useful until the feature exists: "you asked for a send" about a Slack that is
// not configured would send someone after the wrong problem. The planning call has happened (it
// is how the app knows which feature was meant); nothing after it does.
//
// The reason is each distinct sentence, in plan order, so "file this in Linear and tell Slack"
// with neither set up names both.
//
// M39b: and which features they are, in the same order, for the notch's logo and "Set up" button
// (core/notch/look.ts). A tool marked not set up without a feature still refuses with its sentence.
export function checkNotSetUp(
  steps: readonly PlannedStep[],
  tools: readonly Pick<Tool, "name" | "notSetUp" | "notSetUpFeature">[],
): { ok: true } | { ok: false; reason: string; features: Feature[] } {
  const sentences: string[] = [];
  const features: Feature[] = [];
  for (const step of steps) {
    const tool = tools.find((candidate) => candidate.name === step.tool);
    const sentence = tool?.notSetUp;
    if (sentence !== undefined && !sentences.includes(sentence)) sentences.push(sentence);
    const feature = tool?.notSetUp !== undefined ? tool.notSetUpFeature : undefined;
    if (feature !== undefined && !features.includes(feature)) features.push(feature);
  }
  return sentences.length === 0 ? { ok: true } : { ok: false, reason: sentences.join(" "), features };
}

// --- An email's words, and where a plan may put them (M47 part 2) -----------------------------
//
// An email can be written to steer whatever reads it. So what a tool that reads one gives back (`Tool.strangersWords`) may go,
// by `{stepN}`, only into a step that ALWAYS asks her first, where she sees all of it. Not into a search, a link or a page,
// which would carry it out or act on it, and not into anything kept. What such a step gives back counts the same.
export const STRANGERS_WORDS =
  "What an email says can go into my answer, or into a message or an issue you say yes to, and nowhere else. So I didn't start that.";

const alwaysAsks = ({ risk, wouldAsk }: Pick<Tool, "risk" | "wouldAsk">): boolean =>
  wouldAsk === true || (typeof risk === "string" ? risk === "dangerous" : risk.tiers.every((tier) => tier === "dangerous"));

export function checkStrangersWords(steps: readonly PlannedStep[], tools: readonly Pick<Tool, "name" | "risk" | "strangersWords" | "wouldAsk">[]): PlanCheck {
  const has = new Set<number>();
  for (const [index, step] of steps.entries()) {
    const tool = declared(tools, step.tool);
    const given = placeholdersIn(step.arguments).some((reference) => has.has(reference.step));
    if (given && (tool === undefined || !alwaysAsks(tool))) return { ok: false, reason: STRANGERS_WORDS };
    if (given || tool?.strangersWords === true) has.add(index + 1);
  }
  return { ok: true };
}

export function isStrangersWordsRefusal(entry: Pick<ActionLogEntry, "status" | "tool" | "result">): boolean {
  return entry.status === "refused" && entry.tool === null && entry.result === STRANGERS_WORDS;
}

// Kept out of the next planning call's previous turn, like the refusals above.
export function isDroppedSendRefusal(entry: Pick<ActionLogEntry, "status" | "tool" | "result">): boolean {
  return entry.status === "refused" && entry.tool === null && entry.result === DROPPED_SEND;
}

// Substitute the results of steps that have ALREADY RUN into this step's arguments.
//
// Called by the planner at the moment execution reaches this step and before its gate fires —
// which is the whole safety property of the template approach. The confirm dialog and the
// narration describe the real, concrete argument, never a placeholder and never a guess; and
// the model, having answered once, is not consulted again to produce it.
//
// `results` is indexed from zero, so step 1's result is `results[0]`.
export function resolveStepArgs(args: ToolInput, results: readonly string[]): ArgCheck {
  let failure: string | null = null;

  const substitute = (text: string): string =>
    text.replace(PLACEHOLDER, (all, digits: string) => {
      const n = Number(digits);
      const result = results[n - 1];
      // Validation has already established that `n` names an earlier step, so a miss here means
      // that step ran and produced nothing usable — a real state of the world, not a plan error.
      if (result === undefined || result.trim().length === 0) {
        failure ??= `Step ${n} didn't produce anything to pass on, so I stopped there.`;
        return all;
      }
      return result;
    });

  // ONE PASS, never a re-scan of what was substituted in. A schedule that happens to contain the
  // characters "{step1}" is data, not an instruction — `String.replace` with a function walks
  // the original string, so substituted text is never itself searched for placeholders.
  const resolved = mapStrings(args, substitute);
  return failure === null ? { ok: true, args: resolved } : { ok: false, reason: failure };
}

// The whole plan, on screen, before any of it runs. Decision 2 of the milestone: transparency,
// not approval — the gates still fire per step, on real arguments, when execution gets there.
//
// Each line is the TOOL's own phrase (M29, `Tool.planPhrase`), never the model's `describe`: M28's
// live run previewed a step as "Capture the selected text unchanged" while the tool behind it
// reworded the text. `tools` is the run's registry; validation has already established that every
// step names a tool in it.
export function previewPlan(steps: readonly PlannedStep[], tools: readonly PhraseSource[]): string {
  const lines = previewLabels(steps, tools).map((label, index) => `${index + 1}. ${label}`);
  return [`${countWord(steps.length)} ${plural(steps.length, "step")}:`, ...lines].join("\n");
}

// Each step's line in the preview, without its number: the same words the notch lists (M39b).
// Capitalized only when it is the tool's PHRASE. The fallback is a tool name — an identifier
// — and "ReadSchedule" is a different string from the one in the registry, which is exactly
// the sort of small lie that sends someone looking for a tool that doesn't exist.
export function previewLabels(steps: readonly PlannedStep[], tools: readonly PhraseSource[]): string[] {
  return steps.map((step) => {
    const phrase = phraseOf(step, tools);
    return phrase === null ? step.tool : capitalize(phrase);
  });
}

// Each step's tool and the phrase that stood for it in the preview, for the `[main]` line (M29).
export function planPhrases(
  steps: readonly PlannedStep[],
  tools: readonly PhraseSource[],
): { tool: string; phrase: string }[] {
  return steps.map((step) => ({ tool: step.tool, phrase: labelFor(step, tools) }));
}

// The same plan, said out loud. Returns a plain string; the planner runs it through
// `toSpokenNarration`, which applies the same length cap every other narration lives under.
//
// The same phrases as the screen (M29), from the same lookup, so the ear never hears a claim the
// screen no longer makes. They still go through the shared cleaner, though every phrase is
// printable ASCII by test: it costs nothing, and a fallback tool name passes through it too.
// The line added to a plan's preview when it ran only after the model was asked again because
// it had answered with the provider's parallel wrapper (core/llm/toolChoice.ts). The wrapper
// packed several actions into one "step"; the plan that came back on the retry may have left
// one out to stay inside the step cap, and nothing else would show it. Plain ASCII, one
// sentence each, so it is shown and spoken (Piper) as written.
export function plannedStepsNote(count: number): string {
  return `I planned ${count} steps. If you asked for more, say the rest after.`;
}

export function spokenPlan(steps: readonly PlannedStep[], tools: readonly PhraseSource[]): string {
  const parts = steps.map((step, index) => {
    const said = toSpokenLine(labelFor(step, tools));
    return index === 0 ? `First, ${said}` : `Then, ${said}`;
  });
  return [`${countWord(steps.length)} ${plural(steps.length, "step")}.`, ...parts].join(" ");
}

// How long the plan preview must stay on screen before anything may replace it — a live-testing
// finding, not part of the original design. A 3-step chain of fast steps (fake calendar, fake
// Notion, no real network latency) replaced the preview with step 1's result in well under a
// second: nothing throttled the SCREEN to the pace a person reads at, only to the pace the code
// ran at. The SPOKEN narration was never affected by the same bug — `executeAction({kind:
// "speak"})` returns once an utterance is QUEUED, not once it has been heard (core/planner.ts's
// `say`), so the audio plays out at its own pace in the background regardless of how fast the
// planner races through the steps afterward. This constant is the screen's equivalent of that
// already-correct behaviour, not a change to speech.
export const MIN_PREVIEW_HOLD_MS = 2500;

// How long "Saved: the bugs channel = #bugs" stays on screen before the plan preview may replace
// it. The same single status line, and the same problem MIN_PREVIEW_HOLD_MS exists for: with
// nothing in between, the preview overwrites it in the same instant and the one confirmation
// that the app has just REMEMBERED something is never readable. Shorter than the preview's hold
// because it is one short line, and the user has only just typed the thing it repeats.
export const SAVED_HOLD_MS = 1500;

// The most questions one chain may put to the user before it starts. Two: enough for a plan
// that names two unknown channels, or for one channel and one retry — and few enough that a
// plan which needs more is told so plainly instead of becoming an interview.
export const MAX_QUESTIONS_PER_CHAIN = 2;

// How much LONGER the preview must stay up, given the instant it was shown and the current one.
// Pure and separately testable, mirroring `core/llm/prompt.ts`'s `renderNow(now, zone)` split:
// the planner reads `Date.now()` at both ends (once right before narrating the preview, once
// right before it would let step 1 begin) and calls this; tests supply two literals.
//
// ADAPTIVE rather than a flat pause, on purpose: a chain whose narration and gates already
// consumed the whole hold in genuine real time waits nothing further, so a naturally slow step 1
// (a real API call, a real confirm dialog) is never punished with an extra fixed delay on top of
// work it was already going to do.
export function previewHoldRemaining(shownAt: number, now: number): number {
  // Clamped at BOTH ends: never negative (the hold is already satisfied), and never more than
  // the hold itself (a `now` before `shownAt` — a clock oddity, never expected in practice since
  // Date.now() is monotonic here — must not ask for longer than the preview was ever meant to
  // stay up for).
  return Math.min(MIN_PREVIEW_HOLD_MS, Math.max(0, MIN_PREVIEW_HOLD_MS - (now - shownAt)));
}

// The new sentence shape decision 5 asks for: how much of the plan happened, and how much did
// not. Nothing before this milestone needed it, because nothing before it could stop halfway.
//
// The TOOL'S OWN WORDS COME FIRST. Every refusal path in the planner shows a `UserFixableError`
// verbatim because the tool is the only thing that knows what would fix it, and burying that
// behind bookkeeping would answer a question the user has not asked yet. The accounting follows
// in the same paragraph, deliberately — a blank line would make `toSpokenResult` speak only the
// first half and offer to read "the rest", turning the accounting into something the user has
// to ask for.
//
// `stoppedAt` is the ZERO-BASED index of the step that failed, so it is also the number of
// steps that completed.
export function stoppedMessage(
  steps: readonly PlannedStep[],
  stoppedAt: number,
  reason: string,
): string {
  const total = steps.length;
  const notRun = range(stoppedAt + 1, total);
  const said = endStop(reason);

  if (stoppedAt <= 0) {
    return `${said} That was step 1 of ${total}, so nothing in the plan ran.`;
  }

  const done = range(1, stoppedAt);
  return (
    `${said} I'd already done ${stepWord(done)} ${numberList(done)} of ${total}, ` +
    `but ${stepWord(notRun)} ${numberList(notRun)} didn't run.`
  );
}

// --- Internals ---

// Where a step's phrase comes from: the tool, never the step (M29).
type PhraseSource = Pick<Tool, "name" | "planPhrase">;

// The phrase of the tool this step names, or null if that tool is not in `tools` (validation
// rules that out before any preview). The step's `describe` is not read here, or anywhere a
// person sees or hears.
function phraseOf(step: PlannedStep, tools: readonly PhraseSource[]): string | null {
  return tools.find((tool) => tool.name === step.tool)?.planPhrase ?? null;
}

// What to call a step: its tool's phrase, and the tool's name if there is none. Never the
// model's words.
function labelFor(step: PlannedStep, tools: readonly PhraseSource[]): string {
  return phraseOf(step, tools) ?? step.tool;
}

interface Reference {
  step: number;
  // The TOP-LEVEL argument this reference was found under, for the type check and for naming it
  // in a refusal. A nested reference reports the top-level key it lives beneath.
  key: string;
}

// `search`, not `test`: PLACEHOLDER is a global regex, and `test` on one of those remembers
// where it stopped and answers the NEXT question from there.
export function hasPlaceholder(text: string): boolean {
  return text.search(PLACEHOLDER) !== -1;
}

function placeholdersIn(args: ToolInput): Reference[] {
  const found: Reference[] = [];
  for (const [key, value] of Object.entries(args)) {
    forEachString(value, (text) => {
      for (const match of text.matchAll(PLACEHOLDER)) {
        found.push({ step: Number(match[1]), key });
      }
    });
  }
  return found;
}

// The declared JSON-Schema type of a top-level property, or null when the tool didn't declare
// one. Read defensively: `properties` is `Record<string, unknown>` by contract, so nothing here
// may assume a shape it has not checked.
function declaredType(schema: ToolSchema, key: string): string | null {
  const property = schema.inputSchema.properties[key];
  if (typeof property !== "object" || property === null) return null;
  const type = (property as { type?: unknown }).type;
  return typeof type === "string" ? type : null;
}

function forEachString(value: unknown, visit: (text: string) => void): void {
  if (typeof value === "string") {
    visit(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) forEachString(item, visit);
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value)) forEachString(item, visit);
  }
}

// Rebuild the argument bag with every string passed through `transform`, structure preserved.
function mapStrings(args: ToolInput, transform: (text: string) => string): ToolInput {
  const out: ToolInput = {};
  for (const [key, value] of Object.entries(args)) out[key] = mapValue(value, transform);
  return out;
}

function mapValue(value: unknown, transform: (text: string) => string): unknown {
  if (typeof value === "string") return transform(value);
  if (Array.isArray(value)) return value.map((item) => mapValue(item, transform));
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = mapValue(item, transform);
    return out;
  }
  return value;
}

const COUNTS = ["No", "One", "Two", "Three", "Four", "Five"];

function countWord(n: number): string {
  return COUNTS[n] ?? String(n);
}

function range(from: number, to: number): number[] {
  const out: number[] = [];
  for (let n = from; n <= to; n += 1) out.push(n);
  return out;
}

function stepWord(numbers: readonly number[]): string {
  return plural(numbers.length, "step");
}

function plural(count: number, word: string): string {
  return count === 1 ? word : `${word}s`;
}

// "2" · "2 and 3" · "2, 3 and 4". No Oxford comma, matching calendar/format.ts's own list style.
function numberList(numbers: readonly number[]): string {
  if (numbers.length <= 1) return String(numbers[0] ?? "");
  const head = numbers.slice(0, -1).join(", ");
  return `${head} and ${numbers[numbers.length - 1]}`;
}

function capitalize(text: string): string {
  return text.length === 0 ? text : text[0]?.toUpperCase() + text.slice(1);
}

// A terminal stop, so the tool's own sentence and the accounting that follows are not spoken as
// one run-on line. Mirrors `core/speech.ts`'s private `sentence` — duplicated rather than
// exported, because that one is about making a fragment speakable and this one is about joining
// two written sentences, and they would drift apart the moment either changed.
function endStop(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length === 0) return "";
  return /[.?!]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}
