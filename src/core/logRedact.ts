// What the app's log may hold, and what an EXPORTED log may hold (M35, B5). Pure: the file log
// (src/main/log/fileLog.ts) and the Export button (src/main/settings/settingsHandlers.ts) both
// call these, and tests/logRedact.test.ts pins every rule.
//
// TWO MOMENTS, TWO STRENGTHS
//   * Writing to disk (`redactSecrets`): keys and tokens are masked, so a key never reaches the
//     file even if some line printed one. Everything else is kept: the file stays in the user's own
//     data folder, beside the action log that already holds the same results.
//   * Exporting (`exportLine`): the file may be attached to a public bug report. On top of the
//     secrets, email addresses and the Windows user folder are masked, and the line's CONTENT part
//     is left out unless the user ticked the box.
//
// CONTENT. A few lines carry what the user's instructions returned or what the model wrote — the
// result text, the model's prose reply, a plan it proposed, an instruction excerpt. The code that
// prints such a line puts `CONTENT_MARK` before that part (`content()`), so the boundary is set by
// the producer, never guessed by a parser. Only the FIRST mark counts: the text before it is
// always the app's own, and whatever follows — even another mark — is content.

// U+2063 INVISIBLE SEPARATOR: prints as nothing in a terminal, survives a UTF-8 file.
export const CONTENT_MARK = "\u2063";
export const REDACTED = "[redacted]";
export const EMAIL_MASK = "[email]";
export const USER_FOLDER_MASK = "%USERPROFILE%";
export const CONTENT_OMITTED = "[content not exported]";

export function content(text: string): string {
  return `${CONTENT_MARK}${text}`;
}

// Key and token SHAPES. Each starts at a word boundary, so "ask-recon" or "task-list" never match
// `sk-`. Lengths are minimums real keys exceed and ordinary words do not.
const SECRET_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}/g, // OpenAI (sk-…, sk-proj-…) and Anthropic (sk-ant-…)
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, // Slack tokens
  /\b(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{20,}/g, // GitHub tokens
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g, // GitHub fine-grained tokens
  /\blin_api_[A-Za-z0-9]{20,}/g, // Linear API keys
  /https:\/\/hooks\.slack\.com\/services\/[^\s"'<>]+/g, // Slack webhook URLs (the URL is the secret)
  /\bGOCSPX-[A-Za-z0-9_-]{10,}/g, // Google OAuth client secrets
  /\b1\/\/[A-Za-z0-9_-]{20,}/g, // Google refresh tokens
  /\bya29\.[A-Za-z0-9._-]{20,}/g, // Google access tokens
  /\bAIza[A-Za-z0-9_-]{30,}/g, // Google API keys
];
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]+/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// `C:\Users\<name>` in any case, with either slash (also doubled, as JSON escapes them), and the
// same inside a file:/// URL. The name runs to the next separator, spaces included.
const USER_FOLDER = /\b[A-Za-z]:(?:\\\\|\\|\/)+users(?:\\\\|\\|\/)+[^\\/\r\n"'<>|:*?]+/gi;

// Keys and tokens only. `known`: the exact values of the keys this app holds (8+ characters; a
// shorter "secret" would mask ordinary words).
export function redactSecrets(line: string, known: readonly string[] = []): string {
  let text = line;
  for (const value of known) {
    if (value.length >= 8) text = text.split(value).join(REDACTED);
  }
  for (const pattern of SECRET_PATTERNS) text = text.replace(pattern, REDACTED);
  return text.replace(BEARER, `Bearer ${REDACTED}`);
}

export interface ExportOptions {
  includeContent: boolean;
  knownSecrets?: readonly string[];
}

// One line as it may leave the machine. Content first (so a key inside content is gone with it),
// then the masks.
export function exportLine(line: string, options: ExportOptions): string {
  let text = line;
  const at = text.indexOf(CONTENT_MARK);
  if (at >= 0) {
    text = options.includeContent
      ? text.slice(0, at) + text.slice(at + 1).split(CONTENT_MARK).join("")
      : text.slice(0, at) + CONTENT_OMITTED;
  }
  text = redactSecrets(text, options.knownSecrets ?? []);
  text = text.replace(EMAIL, EMAIL_MASK);
  return text.replace(USER_FOLDER, USER_FOLDER_MASK);
}

// The exported file: a header that says what was done to it, then every log line, oldest first.
// `files`: the log files' text, oldest first. The header's values pass through the same masks.
export function buildExport(
  files: readonly string[],
  options: ExportOptions & { header: Readonly<Record<string, string>> },
): string {
  const lines: string[] = ["Voice Agent log export"];
  for (const [name, value] of Object.entries(options.header)) lines.push(`${name}: ${value}`);
  lines.push(
    "Masked: keys and tokens, email addresses, your Windows user folder.",
    options.includeContent
      ? "Content: INCLUDED (what instructions returned and what the model wrote). Read it before you share it."
      : `Content: left out (what instructions returned, the model's replies, plans it proposed, instruction excerpts), shown as ${CONTENT_OMITTED}.`,
    "---",
  );
  const body = files.flatMap((file) => file.split(/\r?\n/)).filter((line) => line.length > 0);
  return `${[...lines, ...body].map((line) => exportLine(line, options)).join("\r\n")}\r\n`;
}
