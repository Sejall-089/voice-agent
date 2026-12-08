import { afterEach, describe, it, expect, vi } from "vitest";
import { SpeechSession } from "../src/main/shell/SpeechSession.ts";
import { VoiceSession } from "../src/main/shell/VoiceSession.ts";
import { MockShell } from "../src/main/shell/MockShell.ts";
import { FakeSynthesizer } from "./FakeSynthesizer.ts";
import { FakeTranscriber } from "./FakeTranscriber.ts";
import { SubmitMark } from "../src/core/timing.ts";
import type { SpeechShell } from "../src/main/shell/SpeechShell.ts";
import type { SpeechSynthesizer } from "../src/core/types.ts";
import type { CapturedContext } from "../src/core/types.ts";

const NO_CONTEXT: CapturedContext = {
  selectedText: null,
  activeApp: null,
  activeWindowTitle: null,
};

// M14 task 4. The queue and the barge-in, with no audio device and no engine.
//
// Everything here is the "ordinary logic" half of TTS that M13 said must not wait for a live
// run: what gets said, in what order, what happens when you interrupt, and what happens when
// the engine fails. Only whether the resulting audio is intelligible needs ears.

function session(options: { hold?: boolean; failWith?: string; holdPlayback?: boolean } = {}) {
  const shell = new MockShell({ context: NO_CONTEXT, holdPlayback: options.holdPlayback });
  const synth = new FakeSynthesizer({ hold: options.hold, failWith: options.failWith });
  const failures: string[] = [];
  const speech = new SpeechSession(shell, synth, {
    onFailure: (message) => failures.push(message),
  });
  return { speech, shell, synth, failures };
}

// With `hold` on, EVERY synthesis waits to be released, so a test that queues more than one has
// to keep releasing until the session goes idle. Capped rather than while-true: a hang here
// should fail the assertion below it, not the whole run.
async function releaseAll(
  speech: { isSpeaking(): boolean; settled(): Promise<void> },
  synth: FakeSynthesizer,
): Promise<void> {
  for (let i = 0; i < 20 && speech.isSpeaking(); i += 1) {
    synth.release();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  }
  await speech.settled();
}

describe("SpeechSession — saying things in order", () => {
  // M37 finding 3: the written text is for the caption only. The strict fake would refuse the
  // "#" if the written form ever reached the engine.
  it("the written text is never spoken: the engine gets the spoken form", async () => {
    const { speech, synth } = session();

    speech.speak("Posted to design-team.", "Posted to #design-team.");
    await speech.settled();

    expect(synth.spoken).toEqual(["Posted to design-team."]);
  });

  it("says one utterance", async () => {
    const { speech, synth, shell } = session();

    speech.speak("Done.");
    await speech.settled();

    expect(synth.spoken).toEqual(["Done."]);
    expect(shell.played).toHaveLength(1);
  });

  it("drains the queue in order, one at a time", async () => {
    // A caution tool narrates and then reports; the second must not talk over the first.
    const { speech, synth } = session();

    speech.speak("Opening the reply box.");
    speech.speak("Done.");
    await speech.settled();

    expect(synth.spoken).toEqual(["Opening the reply box.", "Done."]);
  });

  it("returns immediately rather than waiting for audio", async () => {
    // The property the whole design rests on: a caution tool announces itself and then ACTS.
    // If speak() blocked, the app would say "opening the reply box" and then sit there.
    const { speech, synth } = session({ hold: true });

    speech.speak("Opening the reply box.");

    // Synthesis is still in flight and speak() has already handed control back.
    expect(synth.calls).toBe(1);
    expect(speech.isSpeaking()).toBe(true);

    synth.release();
    await speech.settled();
  });

  it("never speaks an empty utterance", async () => {
    const { speech, synth } = session();

    speech.speak("");
    speech.speak("   ");
    await speech.settled();

    expect(synth.calls).toBe(0);
  });
});

describe("SpeechSession — barge-in", () => {
  it("stops what is playing and drops what is queued", async () => {
    const { speech, shell, synth } = session({ holdPlayback: true });

    speech.speak("The first thing.");
    speech.speak("The second thing.");
    // Let the first reach the player and stay there, mid-utterance.
    await Promise.resolve();
    await Promise.resolve();

    speech.stop();
    await speech.settled();

    expect(shell.stopPlaybackCalls).toBeGreaterThanOrEqual(1);
    // The second was never even synthesized: the queue is dropped, not merely silenced.
    expect(synth.spoken).toEqual(["The first thing."]);
  });

  it("discards an utterance interrupted WHILE the engine was working", async () => {
    // The race that matters. Synthesis is async, so without a generation check the audio would
    // arrive after the barge-in and talk over the instruction the user is already speaking.
    const { speech, shell, synth } = session({ hold: true });

    speech.speak("Too late.");
    expect(synth.calls).toBe(1);

    speech.stop();
    synth.release(); // the engine finishes AFTER the interruption
    await speech.settled();

    expect(shell.played).toEqual([]);
  });

  it("is safe when nothing is being said", () => {
    const { speech, shell } = session();

    expect(() => speech.stop()).not.toThrow();
    expect(shell.stopPlaybackCalls).toBe(1); // still told the player, which must tolerate it
  });

  it("keeps working after an interruption", async () => {
    const { speech, synth } = session();

    speech.speak("Interrupted.");
    speech.stop();
    await speech.settled();

    speech.speak("The next instruction's answer.");
    await speech.settled();

    expect(synth.spoken).toContain("The next instruction's answer.");
  });

  it("says something queued after a barge-in, rather than stranding it", async () => {
    // The subtle one: stop() lands while synthesis is in flight, and a new utterance arrives
    // before the drain loop notices. The stale one must be dropped and the fresh one must still
    // be said — nothing may be left sitting in the queue with no one draining it.
    const { speech, shell, synth } = session({ hold: true });

    speech.speak("Stale.");
    speech.stop();
    speech.speak("Fresh.");
    await releaseAll(speech, synth);

    // Both reached the engine — "Stale." was already in flight when the stop landed — but only
    // the fresh one was ever played.
    expect(synth.spoken).toEqual(["Stale.", "Fresh."]);
    expect(shell.played).toHaveLength(1);
    expect(speech.isSpeaking()).toBe(false);
  });
});

describe("SpeechSession — failure", () => {
  it("does not wedge the queue when the engine fails", async () => {
    const { speech, failures } = session({ failWith: "piper exited with code 1" });

    speech.speak("One.");
    speech.speak("Two.");
    await speech.settled();

    expect(speech.isSpeaking()).toBe(false);
    expect(failures).toHaveLength(1); // both failed; the user is told once, not twice
    expect(failures[0]).toContain("piper exited with code 1");
  });

  it("reports rather than failing silently", async () => {
    // A speaker that has quietly stopped working is this project's least favourite failure —
    // indistinguishable from one that simply had nothing to say.
    const { speech, failures } = session({ failWith: "no such file" });

    speech.speak("Anything.");
    await speech.settled();

    expect(failures[0]).toContain("Couldn't say that out loud");
  });

  it("refuses text the engine could not take, and keeps going", async () => {
    // The strict fake earning its place inside the session: a leak from the cleaner shows up
    // here as a reported failure rather than as a garbled noise on a live machine.
    const { speech, failures, shell } = session();

    speech.speak("3–4 PM"); // an en dash the transform should have removed
    speech.speak("Fine though.");
    await speech.settled();

    expect(failures).toHaveLength(1);
    expect(shell.played).toHaveLength(1); // the good one still got said
  });
});

describe("the microphone is never open while the app is talking", () => {
  it("stops playback when a recording starts", async () => {
    // Enforced in the shell, at the one chokepoint every path to the microphone passes through,
    // rather than at each hotkey — M8's lesson about binding cleanup to the event and not to
    // one code path. This is not a preference: the instruction hotkey opens the bar AND the mic
    // together, so an app still speaking would be transcribed into the user's own instruction.
    const { speech, shell } = session({ holdPlayback: true });

    speech.speak("Still talking.");
    await Promise.resolve();
    await Promise.resolve();

    const before = shell.stopPlaybackCalls;
    await shell.startRecording();

    expect(shell.stopPlaybackCalls).toBeGreaterThan(before);
  });

  it("holds for the voice path too, through VoiceSession's own begin()", async () => {
    const shell = new MockShell({ context: NO_CONTEXT, holdPlayback: true });
    const speech = new SpeechSession(shell, new FakeSynthesizer());
    const voice = new VoiceSession(shell, new FakeTranscriber("anything"));

    speech.speak("Still talking.");
    await Promise.resolve();
    await Promise.resolve();

    await voice.begin();

    expect(shell.stopPlaybackCalls).toBeGreaterThanOrEqual(1);
  });
});

describe("SpeechSession — an utterance that has been overtaken by events", () => {
  // Found live: a confirm dialog was cancelled, and roughly five seconds later the app said
  // something about it. The summary had been sitting in the queue behind a ~5s synthesis the
  // whole time. Latency made it visible; the actual defect is that speech describes a MOMENT,
  // and a queue that always drains eventually will happily describe one that has passed.

  function clocked(staleAfterMs: number) {
    const shell = new MockShell({ context: NO_CONTEXT });
    const synth = new FakeSynthesizer({ hold: true });
    let now = 0;
    const speech = new SpeechSession(shell, synth, {
      staleAfterMs,
      now: () => now,
    });
    return { shell, synth, speech, tick: (ms: number) => (now += ms) };
  }

  it("drops one that waited too long instead of saying it", async () => {
    const { speech, synth, tick } = clocked(1000);

    speech.speak("Said promptly.");
    speech.speak("Overtaken by events.");
    tick(5000); // the first utterance is still synthesizing while the world moves on

    await releaseAll(speech, synth);

    expect(synth.spoken).toEqual(["Said promptly."]);
  });

  it("keeps saying things afterwards — staleness drops one item, it does not stop the queue", async () => {
    const { speech, synth, tick } = clocked(1000);

    speech.speak("First.");
    speech.speak("Stale.");
    tick(5000);
    await releaseAll(speech, synth);

    speech.speak("Fresh.");
    await releaseAll(speech, synth);

    expect(synth.spoken).toEqual(["First.", "Fresh."]);
    expect(speech.isSpeaking()).toBe(false);
  });

  it("measures from when it was QUEUED, not from when the queue reached it", async () => {
    // The distinction that makes this work: something queued while the engine was busy has
    // already been waiting, and the wait is exactly what makes it stale.
    const { speech, synth, tick } = clocked(1000);

    speech.speak("First.");
    tick(2000);
    speech.speak("Queued late, so still fresh.");

    await releaseAll(speech, synth);

    expect(synth.spoken).toEqual(["First.", "Queued late, so still fresh."]);
  });

  // RE-JUSTIFIED AT M24. Every tick in the three tests above lands while the ENGINE is busy and
  // nothing is playing (playback here resolves at once) — which is still waiting under M24's
  // rule, so they still distinguish "stale" from "fresh". What M24 changed is the other case:
  // time behind a clip that is PLAYING, below.

  // Playback is held, and the clock moves while it is.
  function clockedPlayback(staleAfterMs: number) {
    const shell = new MockShell({ context: NO_CONTEXT, holdPlayback: true });
    const synth = new FakeSynthesizer();
    let now = 0;
    const speech = new SpeechSession(shell, synth, { staleAfterMs, now: () => now });
    const settle = async (): Promise<void> => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    };
    return { shell, synth, speech, settle, tick: (ms: number) => (now += ms) };
  }

  it("does not age an utterance while a clip is playing (M24)", async () => {
    const { speech, synth, shell, settle, tick } = clockedPlayback(1000);

    speech.speak("A long read-out.");
    await settle(); // synthesized, now playing (held)
    speech.speak("Sent.");
    tick(30_000); // thirty seconds of listening
    shell.finishPlayback();
    await settle();
    shell.finishPlayback();
    await speech.settled();

    expect(synth.spoken).toEqual(["A long read-out.", "Sent."]);
  });

  it("does age it again once the clip has ended (M24)", async () => {
    // Waiting behind playback is forgiven; waiting after it is not. Here the second utterance's
    // own turn comes only once a held synthesis is released, 5 s after the clip ended.
    const shell = new MockShell({ context: NO_CONTEXT, holdPlayback: true });
    const synth = new FakeSynthesizer({ hold: true });
    let now = 0;
    const speech = new SpeechSession(shell, synth, { staleAfterMs: 1000, now: () => now });
    const settle = async (): Promise<void> => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    };

    speech.speak("First.");
    synth.release();
    await settle(); // First is playing
    speech.speak("Second.");
    speech.speak("Third.");
    now += 30_000; // behind a playing clip: not counted
    shell.finishPlayback();
    await settle(); // Second's synthesis starts, and is held
    now += 5_000; // nothing playing: counted
    synth.release();
    await settle();
    shell.finishPlayback();
    await settle();
    synth.release();
    await speech.settled();

    // Second was checked before its synthesis (fresh); Third waited 5 s with nothing playing.
    expect(synth.spoken).toEqual(["First.", "Second."]);
  });
});

describe("SpeechSession — where the time goes (M37a)", () => {
  // The headline number M37 has to move: from Enter to the first sound. The `[main]` line is
  // printed before speech plays, so the speech queue reports it, once, for the first utterance
  // that starts after an Enter. Clocks are injected and synthesis is held, so each duration is a
  // number the test chose rather than one the machine happened to produce.
  function timed() {
    const shell = new MockShell({ context: NO_CONTEXT });
    const synth = new FakeSynthesizer({ hold: true });
    let now = 0;
    const submitted = new SubmitMark();
    const lines: string[] = [];
    const speech = new SpeechSession(shell, synth, {
      now: () => now,
      submitted,
      onTiming: (line) => lines.push(line),
    });
    return { shell, synth, speech, submitted, lines, tick: (ms: number) => (now += ms), at: () => now };
  }

  it("reports synthesis time and, for the first utterance after Enter, the time since Enter", async () => {
    const { speech, synth, submitted, lines, tick, at } = timed();

    submitted.set(at()); // Enter at t=0
    tick(1000); // the planner works
    speech.speak("Done.");
    tick(150); // the engine works
    await releaseAll(speech, synth);

    expect(lines).toEqual(["[speech] synth 150 ms; first audio 1150 ms after Enter"]);
  });

  it("reports the time since Enter once: the next utterance gets synthesis time only", async () => {
    const { speech, synth, submitted, lines, tick, at } = timed();

    submitted.set(at());
    speech.speak("Opening the reply box.");
    tick(200);
    await releaseAll(speech, synth);
    speech.speak("Done.");
    tick(90);
    await releaseAll(speech, synth);

    expect(lines).toEqual([
      "[speech] synth 200 ms; first audio 200 ms after Enter",
      "[speech] synth 90 ms",
    ]);
  });

  it("with no Enter mark, reports synthesis time only", async () => {
    const { speech, synth, lines, tick } = timed();

    speech.speak("A job needs you.");
    tick(120);
    await releaseAll(speech, synth);

    expect(lines).toEqual(["[speech] synth 120 ms"]);
  });

  it("an utterance dropped by a barge-in does not use up the Enter mark", async () => {
    // The mark belongs to the first sound the person actually HEARS. One cut off while the engine
    // was still working never played.
    const { speech, synth, submitted, lines, tick, at } = timed();

    submitted.set(at());
    speech.speak("Cut off.");
    tick(100);
    speech.stop();
    await releaseAll(speech, synth);
    expect(lines).toEqual([]);

    speech.speak("Heard.");
    tick(50);
    await releaseAll(speech, synth);
    expect(lines).toEqual(["[speech] synth 50 ms; first audio 150 ms after Enter"]);
  });
});

describe("SpeechSession — one clip per sentence (M37b)", () => {
  // Both the engine and the speaker are ASYNC with their own delays here (CLAUDE.md, M16.11): a
  // fake that answered at once could show that the next synthesis was CALLED early, not that it
  // ran while the clip before it was playing — and the second is the property.
  const SYNTH_MS = 100;
  const PLAY_MS = 300;
  const THREE = "The first sentence is here. The second sentence is here. The third sentence is here.";

  afterEach(() => {
    vi.useRealTimers();
  });

  function timedWorld() {
    vi.useFakeTimers();
    const t0 = Date.now();
    const at = (): number => Date.now() - t0;
    const events: string[] = [];
    const short = (text: string): string => text.split(" ")[1] ?? text; // "first", "second", …
    const synth: SpeechSynthesizer = {
      synthesize: (text) => {
        events.push(`${at()} synth ${short(text)}`);
        return new Promise((resolve) =>
          setTimeout(() => {
            events.push(`${at()} made ${short(text)}`);
            resolve(new TextEncoder().encode(text));
          }, SYNTH_MS),
        );
      },
    };
    let stopPlaying: (() => void) | null = null;
    const shell: SpeechShell = {
      play: (wav) => {
        const text = new TextDecoder().decode(wav);
        events.push(`${at()} play ${short(text)}`);
        return new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            stopPlaying = null;
            resolve();
          }, PLAY_MS);
          stopPlaying = () => {
            clearTimeout(timer);
            stopPlaying = null;
            resolve();
          };
        });
      },
      stopPlayback: () => stopPlaying?.(),
    };
    const captions: (string | null)[] = [];
    const timing: string[] = [];
    const speech = new SpeechSession(shell, synth, {
      now: () => Date.now(),
      onSpeaking: (text) => captions.push(text),
      onTiming: (line) => timing.push(line),
    });
    return { speech, events, captions, timing, advance: (ms: number) => vi.advanceTimersByTimeAsync(ms) };
  }

  it("makes the next sentence while the one before it plays, so the sentences run back to back", async () => {
    const { speech, events, advance } = timedWorld();

    speech.speak(THREE);
    await advance(2_000);

    expect(events).toEqual([
      "0 synth first",
      "100 made first",
      "100 synth second", // started as "first" starts to play…
      "100 play first",
      "200 made second", // …and ready long before it ends
      "400 synth third",
      "400 play second", // no gap: 400 = 100 + PLAY_MS
      "500 made third",
      "700 play third",
    ]);
    expect(speech.isSpeaking()).toBe(false);
  });

  it("captions each sentence as it starts to play, then takes the caption down once", async () => {
    const { speech, captions, advance } = timedWorld();

    speech.speak(THREE);
    await advance(2_000);

    expect(captions).toEqual([
      "The first sentence is here.",
      "The second sentence is here.",
      "The third sentence is here.",
      null,
    ]);
  });

  // M37 finding 3: the caption is the sentence as written; the voice still says the spoken form.
  it("with the written text: each caption is the written sentence, and the engine gets the spoken one", async () => {
    const { speech, captions, events, advance } = timedWorld();

    speech.speak(
      "Your meeting starts at 3 30 PM. Simple math check:, 15/100 × 240 = 36.",
      "Your meeting starts at 3:30 PM. Simple math check: (15/100) × 240 = 36.",
    );
    await advance(2_000);

    expect(captions).toEqual(["Your meeting starts at 3:30 PM.", "Simple math check: (15/100) × 240 = 36.", null]);
    expect(events.filter((e) => e.includes(" play "))).toHaveLength(2);
  });

  // M39b: each caption comes with its clip's length, read from the WAV the engine made, so the notch
  // can light the sentence's words in time; a clip it cannot read is null (the words light at once).
  it("sends each sentence with its clip's length, or null when the clip is not a WAV it can read", async () => {
    vi.useFakeTimers();
    const seen: [string | null, number | null][] = [];
    // 16 kHz mono 16-bit: 32 000 bytes a second, so 8 000 bytes of data is 250 ms.
    const wav = (dataBytes: number): Uint8Array => {
      const bytes = new Uint8Array(44 + dataBytes);
      const view = new DataView(bytes.buffer);
      bytes.set(new TextEncoder().encode("RIFF"), 0);
      view.setUint32(4, 36 + dataBytes, true);
      bytes.set(new TextEncoder().encode("WAVEfmt "), 8);
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, 16_000, true);
      view.setUint32(28, 32_000, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      bytes.set(new TextEncoder().encode("data"), 36);
      view.setUint32(40, dataBytes, true);
      return bytes;
    };
    const synth: SpeechSynthesizer = {
      synthesize: (text) => Promise.resolve(text.startsWith("First") ? wav(8_000) : new TextEncoder().encode(text)),
    };
    const shell: SpeechShell = { play: () => Promise.resolve(), stopPlayback: () => undefined };
    const speech = new SpeechSession(shell, synth, {
      now: () => Date.now(),
      onSpeaking: (text, clipMs) => seen.push([text, clipMs]),
    });
    speech.speak("First sentence here. Second sentence here.");
    await vi.advanceTimersByTimeAsync(100);
    await speech.settled();
    expect(seen).toEqual([
      ["First sentence here.", 250],
      ["Second sentence here.", null],
      [null, null],
    ]);
  });

  it("times the utterance once, on its first sentence", async () => {
    const { speech, timing, advance } = timedWorld();

    speech.speak(THREE);
    await advance(2_000);

    expect(timing).toEqual([`[speech] synth ${SYNTH_MS} ms`]);
  });

  it("a barge-in mid-utterance drops the rest of it: the one already made is never played", async () => {
    const { speech, events, captions, advance } = timedWorld();

    speech.speak(THREE);
    await advance(250); // "first" playing, "second" made and waiting
    speech.stop();
    // Down at once, not when the queue next looks.
    expect(captions).toEqual(["The first sentence is here.", null]);
    await advance(2_000);

    expect(events.filter((e) => e.includes(" play "))).toEqual(["100 play first"]);
    expect(events.filter((e) => e.includes("third"))).toEqual([]);
    expect(captions).toEqual(["The first sentence is here.", null]);
    expect(speech.isSpeaking()).toBe(false);
  });

  it("a barge-in while nothing is captioned sends no stray 'stopped'", async () => {
    const { speech, captions, advance } = timedWorld();

    speech.speak(THREE);
    speech.stop(); // still synthesizing the first sentence
    await advance(2_000);

    expect(captions).toEqual([]);
  });
});

describe("SpeechSession — a sentence the engine cannot take (M37b)", () => {
  it("is reported, and the sentences after it are still said", async () => {
    const { speech, synth, shell, failures } = session();

    speech.speak("The first one is fine. The second is at 3–4 PM today. The third one is fine.");
    await speech.settled();

    expect(synth.spoken).toEqual(["The first one is fine.", "The third one is fine."]);
    expect(shell.played).toHaveLength(2);
    expect(failures).toHaveLength(1);
  });
});
