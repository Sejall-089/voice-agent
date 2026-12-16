import type { Screenshot } from "../screen/screenshot.ts";

// The user message of a request, with the screenshot attached when there is one (M36).
//
// One function per provider, each returning exactly the provider's own content shape, so the
// request a test checks is the request that is sent: the providers call these and nothing else
// builds a user message. With no screenshot the content stays a PLAIN STRING, byte for byte what
// every milestone before M36 sent — a run with the setting off is unchanged.
//
// The picture is never logged from here or anywhere else; logs get `screenshotBytes()` at most.

// OpenAI's is the Responses API's shape (2026-12-14): `input_text` / `input_image`, the picture's
// URL a plain string.
export type OpenAiUserContent =
  | string
  | (
      | { type: "input_text"; text: string }
      | { type: "input_image"; image_url: string; detail: ImageDetail }
    )[];

// How closely the model looks at the screenshot. The app sends "auto". "low" exists so the planning
// speed check (scripts/planning-speed-recon.ts, 2026-12-16) can measure it; nothing in the app sets it.
export type ImageDetail = "auto" | "low";

export function openAiUserContent(text: string, screen?: Screenshot | null, detail: ImageDetail = "auto"): OpenAiUserContent {
  if (!screen) return text;
  return [
    { type: "input_text", text },
    { type: "input_image", image_url: `data:${screen.mime};base64,${screen.base64}`, detail },
  ];
}

export type AnthropicUserContent =
  | string
  | (
      | { type: "text"; text: string }
      | { type: "image"; source: { type: "base64"; media_type: Screenshot["mime"]; data: string } }
    )[];

// Image first, then the text: Anthropic's guidance for a question about an image.
export function anthropicUserContent(text: string, screen?: Screenshot | null): AnthropicUserContent {
  if (!screen) return text;
  return [
    { type: "image", source: { type: "base64", media_type: screen.mime, data: screen.base64 } },
    { type: "text", text },
  ];
}
