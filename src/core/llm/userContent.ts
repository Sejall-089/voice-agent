import type { Screenshot } from "../screen/screenshot.ts";

// The user message of a request, with the screenshot attached when there is one (M36).
//
// One function per provider, each returning exactly the provider's own content shape, so the
// request a test checks is the request that is sent: the providers call these and nothing else
// builds a user message. With no screenshot the content stays a PLAIN STRING, byte for byte what
// every milestone before M36 sent — a run with the setting off is unchanged.
//
// The picture is never logged from here or anywhere else; logs get `screenshotBytes()` at most.

export type OpenAiUserContent =
  | string
  | (
      | { type: "text"; text: string }
      | { type: "image_url"; image_url: { url: string; detail: "auto" } }
    )[];

export function openAiUserContent(text: string, screen?: Screenshot | null): OpenAiUserContent {
  if (!screen) return text;
  return [
    { type: "text", text },
    { type: "image_url", image_url: { url: `data:${screen.mime};base64,${screen.base64}`, detail: "auto" } },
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
