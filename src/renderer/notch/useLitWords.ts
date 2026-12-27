import { useEffect, useRef, useState } from "react";
import type { NotchCaption, NotchEcho } from "../../core/notch/look.ts";
import { displayedWords, litCount, locateSentence, wordSchedule } from "../../core/notch/wordTiming.ts";

// M39b. How many words of the shown answer are lit, as the voice reads it (core/notch/
// wordTiming.ts). `undefined` means nothing is being read along: draw it all lit.
//
// An answer the voice is expected to read (`willSpeak`) starts unlit. Each sentence the voice
// starts (`commandbar:caption`, with its clip's length) is found in the answer from where the last
// one ended, and its words light by their share of the clip. Lit words stay lit.
//
// THE ANSWER IS NEVER LEFT GREY. Everything lights:
// - when the voice stops (a null caption: finished, cut off, or the queue drained);
// - when nothing was queued to be said within QUEUE_WAIT_MS of the answer (a result the planner
//   does not speak: main queues speech straight after it shows a result, so a missing
//   `speech-queued` means none is coming);
// - after GIVE_UP_MS whatever happens, so a voice that never reports back cannot keep it grey.
export const QUEUE_WAIT_MS = 800;
export const GIVE_UP_MS = 45_000;
const TICK_MS = 33;

export interface LitWordsApi {
  // `at`: when the sentence began, when that was before the listener was there.
  onCaption(callback: (caption: NotchCaption | null, at?: number) => void): () => void;
  onSpeechQueued(callback: () => void): () => void;
}

export function useLitWords(echo: NotchEcho | null, api: LitWordsApi): number | undefined {
  const [lit, setLit] = useState<number | undefined>(undefined);
  const state = useRef<{
    words: string[];
    cursor: number;
    reading: boolean;
    queued: boolean;
    timers: ReturnType<typeof setTimeout>[];
    ticker: ReturnType<typeof setInterval> | null;
  }>({ words: [], cursor: 0, reading: false, queued: false, timers: [], ticker: null });

  useEffect(() => {
    const s = state.current;
    const stopTicker = (): void => {
      if (s.ticker !== null) clearInterval(s.ticker);
      s.ticker = null;
    };
    const lightAll = (): void => {
      stopTicker();
      s.timers.forEach(clearTimeout);
      s.timers = [];
      s.reading = false;
      setLit(undefined);
    };
    const reset = (): void => {
      stopTicker();
      s.timers.forEach(clearTimeout);
      s.timers = [];
      s.cursor = 0;
      s.queued = false;
    };

    reset();
    if (echo === null || !echo.willSpeak) {
      s.reading = false;
      setLit(undefined);
      return reset;
    }
    s.words = displayedWords(echo.text);
    s.reading = s.words.length > 0;
    if (!s.reading) {
      setLit(undefined);
      return reset;
    }
    setLit(0);
    s.timers.push(
      setTimeout(() => {
        if (!s.queued) lightAll();
      }, QUEUE_WAIT_MS),
      setTimeout(lightAll, GIVE_UP_MS),
    );

    const offQueued = api.onSpeechQueued(() => {
      s.queued = true;
    });
    const offCaption = api.onCaption((caption, at) => {
      if (!s.reading) return;
      if (caption === null) {
        lightAll();
        return;
      }
      s.queued = true;
      const range = locateSentence(s.words, caption.text, s.cursor);
      if (range === null) return;
      stopTicker();
      // Whatever the last sentence had not lit yet is lit now: it has been said.
      setLit((before) => Math.max(before ?? 0, range.start));
      s.cursor = range.end;
      const schedule = wordSchedule(s.words.slice(range.start, range.end), caption.clipMs ?? 0);
      const started = at ?? Date.now();
      const tick = (): boolean => {
        const count = litCount(range, schedule, Date.now() - started);
        setLit((before) => Math.max(before ?? 0, count));
        return count >= range.end;
      };
      if (!tick()) {
        s.ticker = setInterval(() => {
          if (tick()) stopTicker();
        }, TICK_MS);
      }
    });
    return () => {
      offQueued();
      offCaption();
      reset();
    };
  }, [echo, api]);

  return lit;
}

// The page subscribes to the caption and speech-queued channels once, and hands what arrives to
// whoever is listening here: the lit words, and the bars (which fade while the voice speaks).
export interface SpeechFeed extends LitWordsApi {
  caption(caption: NotchCaption | null): void;
  queued(): void;
}

export function createSpeechFeed(): SpeechFeed {
  const captions = new Set<(caption: NotchCaption | null, at?: number) => void>();
  // The sentence being heard now. An answer can start being spoken before it is drawn (core/earlySpeech.ts), and then its words are lit from
  // where the voice already is.
  let heard: { caption: NotchCaption; at: number } | null = null;
  const queued = new Set<() => void>();
  return {
    onCaption(callback) {
      captions.add(callback);
      if (heard !== null) callback(heard.caption, heard.at);
      return () => captions.delete(callback);
    },
    onSpeechQueued(callback) {
      queued.add(callback);
      return () => queued.delete(callback);
    },
    caption(caption) {
      heard = caption === null ? null : { caption, at: Date.now() };
      for (const callback of [...captions]) callback(caption);
    },
    queued() {
      for (const callback of [...queued]) callback();
    },
  };
}
