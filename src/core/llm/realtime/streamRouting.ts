import type { RealtimePress } from "./press.ts";

// M41c. Where the bar's streamed recording goes, and what stops it. Here, not in main.ts, so the
// rules have tests (CLAUDE.md: anything living in main.ts has no test that could fail).

// A chunk of the recording, from the renderer. It goes to the press only while the BAR is
// recording: dictation uses the same microphone and the same channel, and its audio is not the
// press's. A press without a stream ("Send while I speak" off) drops it.
export function forwardVoiceChunk(pcm: Int16Array, barRecording: boolean, press: RealtimePress | null): void {
  if (!barRecording || press === null) return;
  press.stream?.append(pcm);
}

// You started typing over the recording. What was streamed is cleared; the session stays open,
// because the typed instruction is planned on it, as a typed instruction always is.
export function typedOverRecording(press: RealtimePress | null): void {
  press?.stream?.cancel();
}

// The bar was dismissed (Escape, a click away) WHILE IT WAS RECORDING: the stream is cleared and
// the socket closed at once. Dismissed later (while the words are being waited for), the press is
// left to finish and be closed by the instruction, as before M41.
export function dismissedWhileRecording(wasRecording: boolean, press: RealtimePress | null): void {
  if (!wasRecording) return;
  press?.close();
}
