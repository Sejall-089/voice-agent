// What the Settings window shows about the voice download (M35, B7). Kept apart from voicePack.ts
// on purpose: the window's renderer imports this, and a renderer cannot load node modules — the
// first build of voicePack.ts (which uses node:path) for the page failed for exactly that reason.

export type VoiceState =
  | { state: "not-installed" }
  | { state: "downloading"; label: string; received: number; total: number }
  | { state: "installing" }
  | { state: "failed"; sentence: string; canRetry: boolean }
  | { state: "needs-vc-runtime"; sentence: string }
  | { state: "installed"; restartToApply: boolean };

export const VOICE_READY = "Voice is ready. Restart to turn it on.";
export const VOICE_ACTIVE = "Voice is installed and on.";
