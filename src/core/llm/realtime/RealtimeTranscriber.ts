import { RealtimeError } from "../../errors.ts";
import type { AudioClip, Transcriber } from "../../types.ts";
import { reportUsage, usageFromRealtime, type UsageSink } from "../usage.ts";
import type { RealtimePress } from "./press.ts";
import { TRANSCRIBE_MODEL } from "./protocol.ts";
import { wavToRealtimePcm } from "./resample.ts";

// The bar's transcriber when OpenAI Realtime is the voice (M37b). The recording is sent on the
// press's session and its words come back; whatever goes wrong, the recording is still on this
// computer, so the computer's own whisper hears it instead and the bar says which happened.
//
// WHAT THE LINE SAYS DEPENDS ON WHERE IT FAILED (CLAUDE.md M21: a warning about something sent
// belongs only on the path where it was sent):
//   - no session, or the recording could not be read: nothing was sent;
//   - the session failed after the recording went: it did reach OpenAI.
//
// With no press at all (local voice chosen, or Realtime not available) it is whisper, silently,
// as before M37. Dictation never comes here: it keeps whisper in every mode.

export const REALTIME_NOT_USED =
  "OpenAI Realtime wasn't available, so I listened on this computer instead. Nothing was sent to it.";
export const REALTIME_SENT_FAILED =
  "OpenAI Realtime didn't send back what you said, so I listened on this computer instead. Your recording did reach OpenAI.";
export const LOCAL_VOICE_MISSING =
  "Voice on this computer isn't set up (no whisper). Choose OpenAI Realtime in Settings, or set up whisper.";

export interface RealtimeTranscriberDeps {
  // The press being listened to now (the slot's current one), or null for local voice.
  press: () => RealtimePress | null;
  // whisper, or null when it is not installed.
  local: Transcriber | null;
  // The bar's status line.
  notify: (line: string) => void;
  onUsage?: UsageSink;
  // The console: a phase and a code, never a message.
  log?: (line: string) => void;
}

export class RealtimeTranscriber implements Transcriber {
  constructor(private readonly deps: RealtimeTranscriberDeps) {}

  async transcribe(clip: AudioClip): Promise<string> {
    const press = this.deps.press();
    if (press === null) return this.local(clip, null);

    const session = await press.ready();
    if (session === null) return this.local(clip, REALTIME_NOT_USED, new RealtimeError("connect", "unavailable"));

    let pcm: Int16Array;
    try {
      pcm = wavToRealtimePcm(clip.wav);
    } catch {
      press.fail();
      return this.local(clip, REALTIME_NOT_USED, new RealtimeError("connect", "unreadable_audio"));
    }

    try {
      const { text, usage } = await session.transcribe(pcm);
      reportUsage(this.deps.onUsage, usageFromRealtime("transcribe", TRANSCRIBE_MODEL, usage));
      return text;
    } catch (error) {
      press.fail();
      const failure = error instanceof RealtimeError ? error : new RealtimeError("transcribe", "error");
      this.deps.log?.(`[realtime] transcription failed (${failure.code}): used whisper`);
      return this.local(clip, REALTIME_SENT_FAILED, failure);
    }
  }

  // whisper, saying first why (when Realtime was meant to hear it). With no whisper, the
  // Realtime failure itself is what the bar shows: its message is fixed wording, never the API's.
  private local(clip: AudioClip, line: string | null, failure?: RealtimeError): Promise<string> {
    if (this.deps.local === null) {
      if (failure !== undefined) throw failure;
      throw new Error(LOCAL_VOICE_MISSING);
    }
    if (line !== null) this.deps.notify(line);
    return this.deps.local.transcribe(clip);
  }
}
