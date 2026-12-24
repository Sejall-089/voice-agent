// What scripts/mutate.mjs decides (scripts/mutate-core.mjs). The tool itself was run on a list with one of each kind; the
// outputs here are vitest's own, copied from those runs.
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script with no types
import { changeOnce, problemsIn, shareOut, verdictOf } from "../scripts/mutate-core.mjs";

const GOOD = { rule: "r", file: "src/core/a.ts", from: "a", to: "b", tests: ["tests/a.test.ts"] };

describe("the list, before anything runs", () => {
  it("takes a good one; `to` may be empty", () => {
    expect(problemsIn([GOOD, { ...GOOD, to: "" }])).toEqual([]);
  });

  it.each([
    ["no rule", { rule: "" }],
    ["no file", { file: undefined }],
    ["a file outside the repo", { file: "../other/a.ts" }],
    ["a file by its whole path", { file: "C:/repo/src/a.ts" }],
    ["nothing to change", { from: "" }],
    ["no replacement", { to: undefined }],
    ["a change that changes nothing", { to: "a" }],
    ["no tests", { tests: [] }],
    ["a test outside the repo", { tests: ["../a.test.ts"] }],
  ])("refuses %s", (_what, over) => {
    expect(problemsIn([GOOD, { ...GOOD, ...over }])).toHaveLength(1);
  });

  it("refuses an empty list, or none", () => {
    expect(problemsIn([])).toHaveLength(1);
    expect(problemsIn(undefined)).toHaveLength(1);
  });
});

describe("the change", () => {
  it("is made once, in either kind of line ending, which it keeps", () => {
    expect(changeOnce("one\ntwo\nthree\n", "two\nthree", "2")).toEqual({ ok: true, text: "one\n2\n" });
    expect(changeOnce("one\r\ntwo\r\nthree\r\n", "two\nthree", "2\n3")).toEqual({ ok: true, text: "one\r\n2\r\n3\r\n" });
  });

  it("is not made when the text is not there, or there more than once", () => {
    expect(changeOnce("one", "two", "2")).toEqual({ ok: false, found: 0 });
    expect(changeOnce("one one", "one", "1")).toEqual({ ok: false, found: 2 });
  });

  it("puts the new text in as it is", () => {
    expect(changeOnce("a = b;", "b", "$& $1")).toEqual({ ok: true, text: "a = $& $1;" });
  });
});

describe("what a run says", () => {
  const summary = (tests: string, files = "1 passed (1)"): string => `\n Test Files  ${files}\n      Tests  ${tests}\n   Duration  2.03s\n`;

  it("a failed test: caught, and by which", () => {
    const output = ` FAIL  tests/task/scroll.test.ts > the rules > two steps in turn\n${summary("1 failed | 65 passed (66)", "1 failed (1)")}`;
    expect(verdictOf({ code: 1, output })).toEqual({ verdict: "caught", why: "1 failed: tests/task/scroll.test.ts > the rules > two steps in turn" });
  });

  it("all passed: survived, colours or not", () => {
    expect(verdictOf({ code: 0, output: summary("66 passed (66)") }).verdict).toBe("survived");
    expect(verdictOf({ code: 0, output: "\x1b[2m      Tests \x1b[22m \x1b[1m\x1b[32m66 passed\x1b[39m\x1b[22m\x1b[90m (66)\x1b[39m" }).verdict).toBe("survived");
  });

  // The scratch version of this tool counted any failed run as caught: a change that was only bad syntax passed for proof.
  it("a file that no longer loads proves nothing, even beside tests that pass", () => {
    const broken = ` FAIL  tests/task/show.test.ts [ tests/task/show.test.ts ]\nError: Transform failed with 1 error:\n`;
    expect(verdictOf({ code: 1, output: broken + summary("no tests", "1 failed (1)") }).verdict).toBe("no-proof");
    expect(verdictOf({ code: 1, output: broken + summary("26 passed (26)", "1 failed | 1 passed (2)") }).verdict).toBe("no-proof");
  });

  it("nor does a run that hung, that printed nothing, or that found no test", () => {
    expect(verdictOf({ code: 1, output: summary("1 failed | 2 passed (3)"), timedOut: true }).verdict).toBe("no-proof");
    expect(verdictOf({ code: 1, output: "" }).verdict).toBe("no-proof");
    expect(verdictOf({ code: 0, output: summary("205 skipped (205)", "1 skipped (1)") }).verdict).toBe("no-proof");
  });
});

it("the work is shared out whole, evenly, and never to more workers than there is work", () => {
  expect(shareOut([1, 2, 3, 4, 5], 3)).toEqual([[1, 4], [2, 5], [3]]);
  expect(shareOut([1, 2], 3)).toEqual([[1], [2]]);
});
