// What the task model answered in one round, read by code (M44b). One tool call, on this round's menu, naming a
// control by a number in THIS round's list: anything else is a bad answer, asked again once.
import type { ToolInput, ToolSchema } from "../types.ts";
import { CANNOT_TOOL_NAME, DONE_TOOL_NAME, MAX_SUMMARY_CHARS } from "./menus.ts";
import type { TaskControl, TaskModelReply, TaskWindow } from "./types.ts";

export type BadAnswer =
  // Words and no tool call.
  | "no-tool"
  // More than one tool call.
  | "several"
  // A tool not on this round's menu.
  | "unknown-tool"
  // A `number` that is not in this round's list.
  | "bad-number"
  // Arguments that could not be read, or a done/cannot with nothing to say.
  | "unreadable"
  // The model was cut off before it finished.
  | "cut-off";

export type TaskAnswer =
  | { kind: "step"; tool: string; input: ToolInput; control: TaskControl | null }
  | { kind: "done"; summary: string }
  | { kind: "cannot"; reason: string }
  | { kind: "bad"; why: BadAnswer };

function clip(text: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > MAX_SUMMARY_CHARS ? `${one.slice(0, MAX_SUMMARY_CHARS).trimEnd()}…` : one;
}

function takesNumber(schema: ToolSchema): boolean {
  return Object.prototype.hasOwnProperty.call(schema.inputSchema.properties, "number");
}

export function readTaskAnswer(reply: TaskModelReply, menu: readonly ToolSchema[], window: TaskWindow): TaskAnswer {
  if (reply.cutOff !== null) return { kind: "bad", why: "cut-off" };
  if (reply.calls.length === 0) return { kind: "bad", why: "no-tool" };
  if (reply.calls.length > 1) return { kind: "bad", why: "several" };
  const call = reply.calls[0]!;
  const schema = menu.find((entry) => entry.name === call.name);
  if (schema === undefined) return { kind: "bad", why: "unknown-tool" };
  const input = call.input;
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { kind: "bad", why: "unreadable" };
  const args = input as ToolInput;

  if (call.name === DONE_TOOL_NAME || call.name === CANNOT_TOOL_NAME) {
    const key = call.name === DONE_TOOL_NAME ? "summary" : "reason";
    const said = args[key];
    if (typeof said !== "string" || said.trim().length === 0) return { kind: "bad", why: "unreadable" };
    return call.name === DONE_TOOL_NAME ? { kind: "done", summary: clip(said) } : { kind: "cannot", reason: clip(said) };
  }

  if (!takesNumber(schema)) return { kind: "step", tool: call.name, input: args, control: null };
  // The number must be one of THIS round's: a number from an earlier list names whatever is there now.
  const number = args["number"];
  if (typeof number !== "number" || !Number.isInteger(number)) return { kind: "bad", why: "bad-number" };
  const control = window.controls.find((entry) => entry.number === number);
  if (control === undefined) return { kind: "bad", why: "bad-number" };
  return { kind: "step", tool: call.name, input: args, control };
}
