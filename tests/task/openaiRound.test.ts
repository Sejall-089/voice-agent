// M44b: one task round on the Responses API, its request shaped and its reply read apart from the transport.
import { describe, expect, it } from "vitest";
import { TASK_MAX_TOKENS, taskReplyFrom, taskRoundBody } from "../../src/core/llm/openai.ts";
import { TASK_SYSTEM } from "../../src/core/task/request.ts";
import { DONE_TOOL, CANNOT_TOOL } from "../../src/core/task/menus.ts";
import type { Screenshot } from "../../src/core/screen/screenshot.ts";

describe("a task round's request", () => {
  it("stores nothing, requires one tool call from the round's menu, and sends the task system prompt", () => {
    const body = taskRoundBody({ model: "gpt-6.1-terra" }, "the request", [DONE_TOOL, CANNOT_TOOL], null, "auto");
    expect(body).toMatchObject({ model: "gpt-6.1-terra", store: false, tool_choice: "required", max_output_tokens: TASK_MAX_TOKENS });
    expect(body.input).toEqual([
      { role: "system", content: TASK_SYSTEM },
      { role: "user", content: "the request" },
    ]);
    expect((body.tools ?? []).map((tool) => (tool as { name: string }).name)).toEqual(["done", "cannot"]);
  });

  it("carries the round's screenshot beside the request", () => {
    const shot: Screenshot = { mime: "image/png", base64: "AAAA", width: 10, height: 10 };
    const body = taskRoundBody({ model: "m" }, "the request", [DONE_TOOL], shot, "auto");
    const user = (body.input as { role: string; content: unknown }[])[1]!;
    expect(Array.isArray(user.content)).toBe(true);
    expect(JSON.stringify(user.content)).toContain("the request");
    expect(JSON.stringify(user.content)).toContain("input_image");
  });
});

describe("a task round's reply", () => {
  it("parses each call's arguments, and reads JSON that isn't as null rather than throwing", () => {
    expect(
      taskReplyFrom({
        text: null,
        cutOff: null,
        calls: [
          { name: "pressControl", arguments: '{"number":11}' },
          { name: "done", arguments: "{summary: oops" },
          { name: "cannot", arguments: "" },
        ],
      }),
    ).toEqual({
      text: null,
      cutOff: null,
      calls: [
        { name: "pressControl", input: { number: 11 } },
        { name: "done", input: null },
        { name: "cannot", input: {} },
      ],
    });
  });

  it("keeps the words and a cut-off as they came", () => {
    expect(taskReplyFrom({ text: "hm", cutOff: "max_output_tokens", calls: [] })).toEqual({ text: "hm", cutOff: "max_output_tokens", calls: [] });
  });
});
