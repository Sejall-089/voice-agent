import { RealtimeError } from "../../errors.ts";
import { judgeCleanup } from "../../dictationCleanup.ts";
import type { AudioClip, Transcriber } from "../../types.ts";
import { reportUsage, usageFromRealtime, type UsageSink } from "../usage.ts";
import { choiceFromRealtime } from "./parseResponse.ts";
import type { RealtimePress } from "./press.ts";
import { dictationCleanupResponse } from "./protocol.ts";
import type { Heard } from "./RealtimeTranscriber.ts";

// M41f. Dictation's transcriber when OpenAI Realtime is the voice: hear, then (only with "Tidy what
// I dictate" on, which is off by default since the eval) clean.
//
//   1. The recording is heard on the dictation's own press, exactly as the bar's is
//      (RealtimeTranscriber: streamed or sent at the stop, whisper behind every failure, F7).
//   2. Only words REALTIME heard are cleaned, on the same session, out of band, with no tools
//      (protocol.ts `dictationCleanupResponse`). Words whisper heard are typed as whisper heard
//      them: the session is gone, or the line was not English.
//   3. The cleaned text is typed only if core/dictationCleanup.ts accepts it. A rejection, a
//      timeout, an error or an unfinished reply types what was heard. The cleanup can only ever
//      make the typed text tidier, never different.
//
// The log says which happened, never the words: `[dictate] cleanup used` or
// `[dictate] cleanup not used (<reason>)`.

// How long the cleanup may take: 1.5 s, and a little more per character, since a long dictation's
// reply takes longer to write. Past it, what was heard is typed.
export const CLEANUP_BASE_MS = 1_500;
export const CLEANUP_PER_CHAR_MS = 8;
export const CLEANUP_MAX_MS = 8_000;

export function cleanupTimeoutMs(heard: string): number {
  return Math.min(CLEANUP_MAX_MS, CLEANUP_BASE_MS + CLEANUP_PER_CHAR_MS * heard.length);
}

export interface Hearer {
  hear(clip: AudioClip): Promise<Heard>;
}

export interface RealtimeDictationDeps {
  // Hears the recording on the dictation press (a RealtimeTranscriber over the same press).
  hearer: Hearer;
  // The dictation's press now, or null (Private dictation, local voice chosen, not available).
  press: () => RealtimePress | null;
  // The realtime model that writes the cleanup, for the usage record.
  model: string;
  // "Tidy what I dictate", read at each dictation. Off: the words are typed as heard, and nothing
  // more is sent.
  tidy: () => boolean;
  onUsage?: UsageSink;
  log?: (line: string) => void;
  // How long the cleanup may take, for what was heard. Defaults to `cleanupTimeoutMs`; a test
  // shortens it.
  timeoutMs?: (heard: string) => number;
}

export class RealtimeDictationTranscriber implements Transcriber {
  constructor(private readonly deps: RealtimeDictationDeps) {}

  async transcribe(clip: AudioClip): Promise<string> {
    const heard = await this.deps.hearer.hear(clip);
    if (heard.by !== "realtime") return heard.text;
    if (!this.deps.tidy()) return heard.text;
    const raw = heard.text.trim();
    if (raw.length === 0) return heard.text;

    const press = this.deps.press();
    const session = press === null ? null : await press.ready();
    if (session === null) {
      this.deps.log?.("[dictate] cleanup not used (no session)");
      return raw;
    }

    let cleaned: string | null;
    try {
      const response = await session.respond(dictationCleanupResponse(raw), (this.deps.timeoutMs ?? cleanupTimeoutMs)(raw));
      reportUsage(this.deps.onUsage, usageFromRealtime("dictate", this.deps.model, response.usage));
      const choice = choiceFromRealtime(response);
      cleaned = choice.kind === "none" ? choice.text : null;
    } catch (error) {
      const code = error instanceof RealtimeError ? error.code : "error";
      this.deps.log?.(`[dictate] cleanup not used (failed: ${code})`);
      return raw;
    }

    const verdict = judgeCleanup(raw, cleaned);
    if (!verdict.accepted) {
      this.deps.log?.(`[dictate] cleanup not used (${verdict.reason})`);
      return raw;
    }
    this.deps.log?.("[dictate] cleanup used");
    return verdict.text;
  }
}
