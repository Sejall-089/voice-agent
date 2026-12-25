import { RealtimeError } from "../../errors.ts";
import { describeHeard, heardScript } from "../../speech/heardScript.ts";
import type { AudioClip, Transcriber } from "../../types.ts";
import { reportUsage, usageFromRealtime, type UsageSink } from "../usage.ts";
import type { RealtimePress } from "./press.ts";
import { REALTIME_SAMPLE_RATE, TRANSCRIBE_LANGUAGE } from "./protocol.ts";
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
// as before M37. Since M41f dictation hears through one too, on its own press
// (RealtimeDictationTranscriber), and asks `hear()` whose words it got: only Realtime's are cleaned.

export const REALTIME_NOT_USED =
  "OpenAI Realtime wasn't available, so I listened on this computer instead. Nothing was sent to it.";
export const REALTIME_SENT_FAILED =
  "OpenAI Realtime didn't send back what you said, so I listened on this computer instead. Your recording did reach OpenAI.";
// F7. The session asks for English, and the model sometimes answers in another language anyway
// (Sejal's "what is this?" came back as "これは何ですか?"). A line with any non-Latin letter is not
// trusted: the computer's own whisper hears the same recording instead. Decided in code from the
// letters alone (heardScript.ts), so it holds whatever the model does. The press is NOT given up:
// the transcription worked as a request, and the realtime model still plans with whisper's words.
export const REALTIME_NOT_ENGLISH =
  "OpenAI Realtime heard that in another language, so I listened again on this computer.";
export const REALTIME_NOT_ENGLISH_NO_WHISPER = "OpenAI Realtime heard that in another language. Please say it again.";
export const LOCAL_VOICE_MISSING =
  "Voice on this computer isn't set up (no whisper). Choose OpenAI Realtime in Settings, or set up whisper.";
// M41f. Dictation's own wording: with Private dictation on, choosing Realtime alone is not the fix.
export const DICTATION_LOCAL_MISSING =
  "Dictation on this computer needs the voice files. Download them in Settings, or let dictation use " +
  "OpenAI (OpenAI Realtime chosen, Private dictation off).";

export interface RealtimeTranscriberDeps {
  // The press being listened to now (the slot's current one), or null for local voice.
  press: () => RealtimePress | null;
  // The model the press's session transcribes with (M40, LLM_TRANSCRIBE_MODEL): named in the
  // usage record and the `[voice] heard by …` line.
  transcribeModel: string;
  // whisper, or null when it is not installed.
  local: Transcriber | null;
  // The bar's status line.
  notify: (line: string) => void;
  onUsage?: UsageSink;
  // The console: a phase and a code, never a message; and for each line heard, which path heard
  // it, its length and its script (heardScript.ts), never its words (F7).
  log?: (line: string) => void;
  // What is said when whisper is needed and not installed (M41f: dictation says it its own way).
  localMissing?: string;
}

// M41f. The words, and who heard them: OpenAI Realtime, or the computer's whisper (after a
// failure, for F7, or with no press).
export interface Heard {
  text: string;
  by: "realtime" | "whisper";
}

export class RealtimeTranscriber implements Transcriber {
  constructor(private readonly deps: RealtimeTranscriberDeps) {}

  async transcribe(clip: AudioClip): Promise<string> {
    return (await this.hear(clip)).text;
  }

  async hear(clip: AudioClip): Promise<Heard> {
    const press = this.deps.press();
    if (press === null) return this.local(clip, null);

    const session = await press.ready();
    if (session === null) return this.local(clip, REALTIME_NOT_USED, new RealtimeError("connect", press.whyNot() ?? "unavailable"));

    // M41c. Streamed as it was spoken: only the commit is left. Any failure here is after audio
    // went, so whisper hears the WAV and the bar says the recording reached OpenAI.
    // With nothing streamed (no chunk ever arrived), the WAV goes at Enter as before M41: a commit
    // of an empty buffer would fail, and the bar would wrongly say the recording reached OpenAI.
    const stream = press.stream;
    if (stream !== null && stream.isStreaming() && stream.sentSamples() === 0) stream.cancel();
    if (stream !== null && stream.isStreaming()) {
      const seconds = (stream.sentSamples() / REALTIME_SAMPLE_RATE).toFixed(1);
      let text: string;
      try {
        const heard = await stream.finish();
        text = heard.text;
        reportUsage(this.deps.onUsage, usageFromRealtime("transcribe", this.deps.transcribeModel, heard.usage));
      } catch (error) {
        press.fail();
        const failure = error instanceof RealtimeError ? error : new RealtimeError("transcribe", "error");
        this.deps.log?.(`[realtime] streamed transcription failed (${failure.code}): used whisper`);
        return this.local(clip, REALTIME_SENT_FAILED, failure);
      }
      return this.heard(clip, text, `streamed ${seconds} s before Enter`);
    }

    let pcm: Int16Array;
    try {
      pcm = wavToRealtimePcm(clip.wav);
    } catch {
      press.fail();
      return this.local(clip, REALTIME_NOT_USED, new RealtimeError("connect", "unreadable_audio"));
    }

    let text: string;
    try {
      const heard = await session.transcribe(pcm);
      text = heard.text;
      reportUsage(this.deps.onUsage, usageFromRealtime("transcribe", this.deps.transcribeModel, heard.usage));
    } catch (error) {
      press.fail();
      const failure = error instanceof RealtimeError ? error : new RealtimeError("transcribe", "error");
      this.deps.log?.(`[realtime] transcription failed (${failure.code}): used whisper`);
      return this.local(clip, REALTIME_SENT_FAILED, failure);
    }
    return this.heard(clip, text, "sent at Enter");
  }

  // Outside the tries on purpose: a whisper failure while hearing it again is not a Realtime
  // failure, and must not give up the press or run whisper a second time. `how` names the path
  // (M41c), so a re-watch can tell from the log which one ran.
  private async heard(clip: AudioClip, text: string, how: string): Promise<Heard> {
    this.deps.log?.(`[voice] heard by ${this.deps.transcribeModel} (${how}): ${describeHeard(text)}`);
    if (TRANSCRIBE_LANGUAGE === "en" && heardScript(text) === "other") return this.notEnglish(clip);
    return { text, by: "realtime" };
  }

  private async notEnglish(clip: AudioClip): Promise<Heard> {
    if (this.deps.local === null) {
      this.deps.log?.("[voice] not English, and no whisper to hear it again: asked to say it again");
      throw new Error(REALTIME_NOT_ENGLISH_NO_WHISPER);
    }
    this.deps.log?.("[voice] not English: whisper hears it again");
    return this.local(clip, REALTIME_NOT_ENGLISH);
  }

  // whisper, saying first why (when Realtime was meant to hear it). With no whisper, the
  // Realtime failure itself is what the bar shows: its message is fixed wording, never the API's.
  private async local(clip: AudioClip, line: string | null, failure?: RealtimeError): Promise<Heard> {
    if (this.deps.local === null) {
      if (failure !== undefined) throw failure;
      throw new Error(this.deps.localMissing ?? LOCAL_VOICE_MISSING);
    }
    if (line !== null) this.deps.notify(line);
    const text = await this.deps.local.transcribe(clip);
    this.deps.log?.(`[voice] heard by whisper: ${describeHeard(text)}`);
    return { text, by: "whisper" };
  }
}
