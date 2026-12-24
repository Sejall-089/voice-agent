// What scripts/mutate.mjs decides, apart from running anything (tests/mutate.test.ts).

// The changes to make, checked before any is made. Each is { rule, file, from, to, tests }.
export function problemsIn(list) {
  if (!Array.isArray(list) || list.length === 0) return ["the list has no mutations"];
  const problems = [];
  const inRepo = (path) => typeof path === "string" && path.length > 0 && !/^([a-z]:|[\\/])/iu.test(path) && !path.split(/[\\/]/u).includes("..");
  list.forEach((entry, index) => {
    const say = (what) => problems.push(`${index + 1} (${entry?.rule ?? "no rule"}): ${what}`);
    if (typeof entry?.rule !== "string" || entry.rule.length === 0) say("`rule` must say what is being broken");
    if (!inRepo(entry?.file)) say("`file` must be a path inside the repo");
    if (typeof entry?.from !== "string" || entry.from.length === 0) say("`from` must be the text to change");
    if (typeof entry?.to !== "string") say("`to` must be the text to put there (empty takes it out)");
    if (entry?.from === entry?.to) say("`from` and `to` are the same");
    if (!Array.isArray(entry?.tests) || entry.tests.length === 0 || !entry.tests.every(inRepo)) say("`tests` must name the test files to run");
  });
  return problems;
}

// The file with the one change made. `from` must be there exactly once: an edit that matches nothing, or the wrong place,
// is a check that never ran (CLAUDE.md, M19). Either kind of line ending in the file matches.
export function changeOnce(text, from, to) {
  const crlf = text.includes("\r\n");
  const plain = (value) => value.replaceAll("\r\n", "\n");
  const parts = plain(text).split(plain(from));
  if (parts.length !== 2) return { ok: false, found: parts.length - 1 };
  const changed = parts.join(plain(to));
  return { ok: true, text: crlf ? changed.replaceAll("\n", "\r\n") : changed };
}

// What a run of the tests on the broken rule says.
//   caught: a test failed;
//   survived: every test passed, so no test holds the rule;
//   no-proof: neither. The change stopped a file from loading, or the run hung: it says nothing about the rule.
export function verdictOf({ code, output, timedOut = false }) {
  // eslint-disable-next-line no-control-regex
  const plain = output.replace(/\x1b\[[0-9;]*m/gu, "");
  if (timedOut) return { verdict: "no-proof", why: "the run hung and was stopped" };
  const tests = /^\s*Tests\s+(.*)$/mu.exec(plain)?.[1] ?? "";
  const failed = Number(/(\d+) failed/u.exec(tests)?.[1] ?? 0);
  if (failed > 0) return { verdict: "caught", why: `${failed} failed: ${/^\s*FAIL\s+(.*)$/mu.exec(plain)?.[1]?.trim() ?? "?"}` };
  if (code === 0 && /\d+ passed/u.test(tests)) return { verdict: "survived", why: tests.trim() };
  return { verdict: "no-proof", why: "no test ran to a result (does the changed file still load?)" };
}

// One list per worker, so that their lengths differ by one at most.
export function shareOut(list, workers) {
  const count = Math.max(1, Math.min(workers, list.length));
  return Array.from({ length: count }, (_, worker) => list.filter((_entry, index) => index % count === worker));
}
