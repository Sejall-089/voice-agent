// M42 (for SignPath): the privacy policy as the installer shows it. SignPath signs only software that
// "display[s] this policy during installation", so the installer's Privacy page (build/installer.nsh) shows
// build/privacy.txt, and this makes that file from PRIVACY.md, the one policy there is.
//
//   node scripts/installer-privacy.mjs          writes build/privacy.txt
//
// `npm run release` runs it before the installer is built, so the page always shows the policy being shipped.
// tests/installerPrivacy.test.ts checks the committed copy is current.
//
// Plain ASCII text (NSIS shows it in a rich-edit box, which reads plain text as the PC's own code page, so
// anything else could come out garbled). Markdown marks are taken out, a paragraph is one line (the box wraps
// it), and a link to another site keeps its address. A character it has no plain form for stops it, rather than
// being shown wrong.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const POLICY_URL = "https://github.com/Sejall-089/voice-agent/blob/master/PRIVACY.md";

const PLAIN = new Map([
  ["→", "->"],
  ["←", "<-"],
  ["—", " - "],
  ["–", "-"],
  ["‘", "'"],
  ["’", "'"],
  ["“", '"'],
  ["”", '"'],
  ["…", "..."],
  [" ", " "],
  ["×", "x"],
]);

function inline(text) {
  return text
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, "$1 ($2)") // another site: keep where it goes
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // a heading or a file in the repository: the words only
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?![*\w])/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1");
}

function ascii(text) {
  let out = "";
  for (const ch of text) {
    if (ch.charCodeAt(0) < 128) out += ch;
    else if (PLAIN.has(ch)) out += PLAIN.get(ch);
    else throw new Error(`PRIVACY.md has a character the installer can't show: ${JSON.stringify(ch)} (U+${ch.codePointAt(0).toString(16)}). Add its plain form to PLAIN in scripts/installer-privacy.mjs.`);
  }
  return out;
}

// Markdown in, the installer's text out (lines joined with \r\n, which the rich-edit box needs).
export function privacyText(markdown) {
  const blocks = []; // each: { kind: "heading" | "title" | "item" | "para", text, indent }
  let open = null;
  for (const raw of markdown.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.replace(/\s+$/, "");
    if (line.trim() === "") {
      open = null;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({ kind: heading[1].length === 1 ? "title" : "heading", text: heading[2] });
      open = null;
      continue;
    }
    const item = /^(\s*)(?:[-*]|\d+\.)\s+(.*)$/.exec(line);
    if (item) {
      open = { kind: "item", text: item[2], indent: item[1].length };
      blocks.push(open);
      continue;
    }
    if (open) open.text += ` ${line.trim()}`;
    else {
      open = { kind: "para", text: line.trim() };
      blocks.push(open);
    }
  }
  const out = [
    "VOICE AGENT - PRIVACY POLICY",
    "",
    `This is PRIVACY.md as it was when this installer was made. The current one is at ${POLICY_URL}`,
    "",
  ];
  let previous = null;
  for (const block of blocks) {
    const text = ascii(inline(block.text));
    if (block.kind === "title") continue; // the line above names it
    if (block.kind === "heading") {
      if (out.at(-1) !== "") out.push("");
      out.push(text.toUpperCase(), "");
    } else if (block.kind === "item") {
      out.push(`${" ".repeat(block.indent)}- ${text}`);
    } else {
      if (previous === "item") out.push("");
      out.push(text, "");
    }
    previous = block.kind === "heading" ? null : block.kind;
  }
  while (out.at(-1) === "") out.pop();
  return `${out.join("\r\n")}\r\n`;
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const PRIVACY_TXT = join(root, "build", "privacy.txt");

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const text = privacyText(readFileSync(join(root, "PRIVACY.md"), "utf8"));
  writeFileSync(PRIVACY_TXT, text, "ascii");
  console.log(`build/privacy.txt: ${text.split("\r\n").length} lines from PRIVACY.md`);
}
