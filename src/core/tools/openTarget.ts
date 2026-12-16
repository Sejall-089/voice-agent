import { UnresolvedReferenceError } from "../errors.ts";
import type { Tool, ToolDeps, ToolInput } from "../types.ts";

// Recognizes a value that is ALREADY a URL and normalizes it. It resolves nothing — there is
// deliberately no lookup table of the user's personal targets here. Mapping a vague reference
// like "my dashboard" to a URL is memory's job (spec.md §7), and it arrives in M3 through the
// resolver seam filling `url` — with no change to this file.
// Exported for giveLink (M43a follow-up), which reads the model's address the same way.
export function asUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;

  // Already an absolute http(s) URL.
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      return new URL(trimmed).toString();
    } catch {
      return null;
    }
  }

  // A bare host with a TLD ("youtube.com", "docs.google.com/x") — assume https.
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(trimmed)) {
    try {
      return new URL(`https://${trimmed}`).toString();
    } catch {
      return null;
    }
  }

  return null;
}

// Task 3 (spec.md §6): open a named target. The LLM resolves what it legitimately knows
// (a literal URL, or a well-known public site). A vague personal reference flows through the
// planner's resolve step unchanged (M2's NoopMemoryResolver) and this handler refuses to
// fabricate a URL for it.
export const openTargetTool: Tool = {
  name: "openTarget",
  description:
    "Open a named target IN THE BROWSER. Use this when the user asks to open, launch, go to, or " +
    "pull up a site or link. Always pass `target` as the name the user used, verbatim. For a " +
    "well-known public site, always set `url` to its canonical URL (e.g. 'youtube' -> " +
    "'https://youtube.com'). For personal or private references (e.g. 'my dashboard', " +
    "'my upwork'), leave `url` empty — do not guess. " +
    // M43a, P12 (M39): "give me the link for YouTube" was routed here with no url, and refused.
    "A request FOR a link or address ('give me the link for YouTube', 'YouTube link', 'what's the " +
    "URL of…') is not a request to open it: that is giveLink, not this tool. " +
    // M18. The one line that separates this tool from `openApp`, stated as examples rather than
    // a rule because the ambiguous cases are the ones that need deciding: "Spotify" is an
    // installed app on this machine AND a website, and which one the user meant is carried
    // entirely by how they said it.
    "Use `openApp` instead for an INSTALLED APPLICATION: 'open Spotify' and 'open Notepad' are " +
    "`openApp`, while 'open the Spotify web player', 'open spotify.com' and 'open my Stripe " +
    "dashboard' are this tool.",
  inputSchema: {
    type: "object",
    properties: {
      target: {
        type: "string",
        description: "The target as the user named it, verbatim (e.g. 'youtube', 'my dashboard').",
      },
      url: {
        type: "string",
        description:
          "The canonical URL of a well-known public site. Leave empty for personal references.",
      },
    },
    required: ["target"],
  },
  risk: "reversible",
  background: "foreground-only",
  planPhrase: "open a web page",
  // Both are references, and ALTERNATIVES: either one resolving to a URL is enough (see the
  // handler). These are this tool's only arguments, so declaring them changes nothing about
  // what the planner resolves — it is what lets a chain refuse "open my dashboard" before it
  // starts when nothing is known by that name.
  referenceArgs: ["target", "url"],
  handler: async (input: ToolInput, deps: ToolDeps): Promise<string> => {
    const target = typeof input["target"] === "string" ? input["target"] : "";

    // Prefer an explicit url (from the LLM now, from memory in M3); fall back to the target
    // itself when the user simply typed a URL.
    const url = asUrl(input["url"]) ?? asUrl(target);

    if (url === null) {
      throw new UnresolvedReferenceError(
        `I don't know what "${target}" refers to yet — teach me with: remember ${target} is <the URL>.`,
      );
    }

    const result = await deps.shell.executeAction({ kind: "openUrl", payload: url });
    if (!result.ok) {
      throw new Error(result.error ?? `Could not open ${url}.`);
    }

    return `Opened ${url}`;
  },
};
