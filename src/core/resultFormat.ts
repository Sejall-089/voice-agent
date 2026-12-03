// How a result is laid out in the bar: paragraphs, lists and bold (M35, B7b).
//
// A result is plain text, and much of it is not ours: a summary is the model's, an issue title is
// whoever filed it. So this is not markdown and nothing here is ever HTML. It finds three shapes
// a model's answer often has and returns them as data, and ResultText draws that data as React
// nodes, where every character stays a character:
//
//   - two or more lines in a row starting with "- ", "• " or "* " become a bulleted list;
//   - two or more lines in a row starting with "1. " or "1) " become a numbered list, keeping
//     the numbers as written;
//   - **text** becomes bold, but only when both markers are there and the text inside neither
//     starts nor ends with a space. An unclosed "**" stays as written.
//
// One such line on its own stays text, because a single "- " or "3. " is as likely to be prose
// as a list. Everything else is passed through EXACTLY, line breaks included, so a result with
// none of these shapes reads exactly as it did before B7b. Only what the bar DRAWS changes: the
// spoken line is derived elsewhere (core/speech.ts) and is untouched.

export type ResultInline = { kind: "text"; text: string } | { kind: "bold"; text: string };

export type ResultListItem = { number: number | null; text: string };

export type ResultBlock =
  | { kind: "text"; text: string }
  | { kind: "list"; ordered: boolean; items: ResultListItem[] };

const BULLET = /^[ \t]*[-•*][ \t]+(\S.*)$/;
const NUMBERED = /^[ \t]*(\d{1,3})[.)][ \t]+(\S.*)$/;
const MIN_ITEMS = 2;

type Line = { kind: "bullet" | "numbered"; number: number | null; text: string } | null;

function itemOf(raw: string): Line {
  const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
  const bullet = BULLET.exec(line);
  if (bullet?.[1] !== undefined) return { kind: "bullet", number: null, text: bullet[1] };
  const numbered = NUMBERED.exec(line);
  if (numbered?.[1] !== undefined && numbered[2] !== undefined) {
    return { kind: "numbered", number: Number(numbered[1]), text: numbered[2] };
  }
  return null;
}

export function formatResult(text: string): ResultBlock[] {
  const lines = text.split("\n");
  const items = lines.map(itemOf);
  const blocks: ResultBlock[] = [];
  let pending: string[] = [];

  const flush = (): void => {
    if (pending.length > 0) blocks.push({ kind: "text", text: pending.join("\n") });
    pending = [];
  };

  let index = 0;
  while (index < lines.length) {
    const first = items[index];
    let end = index;
    if (first !== null && first !== undefined) {
      while (end + 1 < lines.length && items[end + 1]?.kind === first.kind) end += 1;
    }
    const run = end - index + 1;
    if (first !== null && first !== undefined && run >= MIN_ITEMS) {
      flush();
      const listItems: ResultListItem[] = [];
      for (let at = index; at <= end; at += 1) {
        const item = items[at];
        if (item) listItems.push({ number: item.number, text: item.text });
      }
      blocks.push({ kind: "list", ordered: first.kind === "numbered", items: listItems });
      index = end + 1;
    } else {
      pending.push(lines[index] ?? "");
      index += 1;
    }
  }
  flush();
  return blocks;
}

// **bold**, with something other than a space just inside each marker. Nothing in between may be
// a "*", so "**a** and **b**" is two bold runs, never one from the first marker to the last.
const BOLD = /\*\*([^*\s](?:[^*]*[^*\s])?)\*\*/g;

export function formatInline(text: string): ResultInline[] {
  const parts: ResultInline[] = [];
  let at = 0;
  for (const match of text.matchAll(BOLD)) {
    const start = match.index ?? 0;
    const inner = match[1];
    if (inner === undefined) continue;
    if (start > at) parts.push({ kind: "text", text: text.slice(at, start) });
    parts.push({ kind: "bold", text: inner });
    at = start + match[0].length;
  }
  if (at < text.length) parts.push({ kind: "text", text: text.slice(at) });
  return parts;
}
