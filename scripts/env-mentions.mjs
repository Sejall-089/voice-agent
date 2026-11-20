// Every user-facing string in src/ that mentions ".env" (M35, checklist C7).
//
//   node scripts/env-mentions.mjs        prints them, one per line: file:line  text
//
// An installed app reads no .env, so a sentence telling its user to edit one is wrong advice. Each
// mention must be classified in tests/envMentions.test.ts — dev-only, names Settings first, or
// assigned to a later build item — and a NEW one fails that test until someone decides which.
//
// What counts: a line in a .ts/.tsx file under src/ (tests excluded) that is not a comment and has
// ".env" inside a string literal or JSX text. `process.env` is code, not a mention, and is skipped.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const COMMENT = /^\s*(\/\/|\*|\/\*)/;

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

export function findEnvMentions(repo) {
  const mentions = [];
  for (const path of walk(join(repo, "src"))) {
    const lines = readFileSync(path, "utf8").split(/\r?\n/);
    lines.forEach((line, index) => {
      if (COMMENT.test(line)) return;
      const withoutCode = line.replace(/process\.env/g, "");
      if (!/\.env\b/.test(withoutCode)) return;
      // Inside a string literal ('…', "…", `…`) or JSX text (>…<).
      const inString = /(["'`])[^"'`]*\.env\b/.test(withoutCode) || />[^<]*\.env\b[^<]*</.test(withoutCode);
      // An import of the loader module is code, not a sentence.
      if (!inString || /^\s*import\b/.test(line)) return;
      mentions.push({ file: relative(repo, path).split(sep).join("/"), line: index + 1, text: line.trim() });
    });
  }
  return mentions;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const repo = join(fileURLToPath(new URL(".", import.meta.url)), "..");
  for (const m of findEnvMentions(repo)) console.log(`${m.file}:${m.line}  ${m.text}`);
}
