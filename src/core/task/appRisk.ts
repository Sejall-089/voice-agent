// Which acts on a DESKTOP app's control are asked about (docs/dialogs-plan.md, approved 2026-12-25). Web pages have rules of
// their own (core/web/risk.ts, core/web/plain.ts), and these don't change them.
//
//   - M44's names (riskyNames.ts), whatever the act: Delete, Send, Pay, Don't save...
//   - the web words too, on a press or a switch: until this, "Place order" was asked about in a page and not in an app.
//     Not on a selection or a menu: a file called "order" is only selected.
//   - an ANSWER, on a press: OK, Yes, Continue... An older Windows dialog's "Yes" may replace a file, and the name doesn't
//     say. A page's "OK" stays as she decided for pages (M45f).
//
// Code facts only: fixed lists, and the control's name and automation id. No argument or model reaches this.
import { webRiskyWordIn } from "../web/risk.ts";
import { containsPhrase, riskyNameIn, wordsOf } from "./riskyNames.ts";
import type { ControlAction } from "./types.ts";

// A name that agrees to something without saying what. Read by the rules for keys as well (keyboard.ts).
const ANSWERS = [
  "ok", "okay", "yes", "continue", "confirm", "proceed", "finish", "apply", "allow", "accept", "agree", "approve", "authorize", "go ahead", "got it",
].map((phrase) => phrase.split(" "));

export function holdsAnswer(words: readonly string[]): boolean {
  return ANSWERS.some((answer) => containsPhrase(words, answer));
}

export type AppRiskReason = "name" | "word" | "answer";

export function appRiskOf(control: { name: string; automationId: string }, action: ControlAction): AppRiskReason | null {
  const { name, automationId } = control;
  if (riskyNameIn(name, automationId) !== null) return "name";
  if (action !== "invoke" && action !== "toggle") return null;
  if (webRiskyWordIn({ name, facts: { idAttr: automationId, nameAttr: "", ariaLabel: "" } }) !== null) return "word";
  if (action !== "invoke") return null;
  // By its name, not its id: many apps call the button they press by default "okButton", whatever it says. "No" only as the
  // whole name ("Do you want to save?" - "No" loses the work; "No results" answers nothing).
  const words = wordsOf(name);
  return holdsAnswer(words) || words.join(" ") === "no" ? "answer" : null;
}
