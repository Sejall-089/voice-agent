import { levelOf } from "./level.ts";

// M42c. The setup's microphone check: how loud the microphone is right now, and nothing else. No sound is
// kept or sent; only the level leaves this file. The same microphone and the same processing as a real
// recording (recorder.ts), so what moves here is what the app will hear.

export const METER_EVERY_MS = 60;

export interface MicMeter {
  // The microphone's name, as Windows gives it.
  name: string;
  stop(): void;
}

// Throws what getUserMedia throws (micFailure below reads it).
export async function startMicMeter(onLevel: (level: number) => void): Promise<MicMeter> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  context.createMediaStreamSource(stream).connect(analyser);
  const frame = new Float32Array(analyser.fftSize);
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(frame);
    onLevel(levelOf(frame));
  }, METER_EVERY_MS);
  return {
    // Chromium puts "Default - " before the name of the one Windows uses.
    name: (stream.getAudioTracks()[0]?.label ?? "").replace(/^Default - /, ""),
    stop: () => {
      clearInterval(timer);
      stream.getTracks().forEach((track) => track.stop());
      void context.close();
    },
  };
}

// "blocked": Windows' privacy switch, or a company rule. "none": no microphone. "busy": anything else,
// nearly always another program holding it.
export type MicFailure = "blocked" | "none" | "busy";

export function micFailure(error: unknown): MicFailure {
  const name = (error as { name?: unknown } | null)?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return "blocked";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "none";
  return "busy";
}

// Speech sits well above a quiet room here (level.ts): this many readings over the line, not necessarily
// in a row, is a voice and not a knock on the desk.
const HEARD_LEVEL = 0.3;
const HEARD_READINGS = 4;

export function heardSomeone(levels: readonly number[]): boolean {
  return levels.filter((level) => level >= HEARD_LEVEL).length >= HEARD_READINGS;
}
