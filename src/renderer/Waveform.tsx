import { useEffect, useState } from "react";
import { barsFrom } from "./audio/level.ts";

// The live waveform shown while the bar listens (M35, B7b). It replaces the pulsing dot, so a
// person can SEE that their voice is reaching the app, not only read that it is listening.
//
// It reads the level the recorder last measured; it never opens the microphone or touches the
// audio graph. A new bar every SAMPLE_MS makes the wave scroll at a steady pace whatever the
// screen's refresh rate.

const BARS = 24;
const SAMPLE_MS = 60;

export function Waveform({ read }: { read: () => number }): JSX.Element {
  const [levels, setLevels] = useState<number[]>([]);

  useEffect(() => {
    let frame = 0;
    let last = 0;
    const tick = (now: number): void => {
      if (now - last >= SAMPLE_MS) {
        last = now;
        const level = read();
        setLevels((previous) => [...previous.slice(-(BARS - 1)), level]);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [read]);

  return (
    <span className="waveform" aria-hidden="true">
      {barsFrom(levels, BARS).map((height, index) => (
        <span key={index} className="waveform-bar" style={{ transform: `scaleY(${height})` }} />
      ))}
    </span>
  );
}
