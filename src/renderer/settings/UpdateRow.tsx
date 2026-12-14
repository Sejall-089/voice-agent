import { useEffect, useState } from "react";
import { RESTART_TO_UPDATE, type UpdateView } from "../../core/updates.ts";

// M42f. The version, what is known of the next one, and its one button, on Status. All of it is main's
// (src/main/updates.ts), and changes without the page: the window may have been open since before the app
// looked. So the row asks when it is drawn and keeps asking, until one is ready.

const ON_ITS_WAY_MS = 1500;
const OTHERWISE_MS = 15_000;

export function UpdateRow({ first }: { first: UpdateView }): JSX.Element {
  const [view, setView] = useState(first);
  // Why "Restart to update" didn't.
  const [refused, setRefused] = useState<string | null>(null);
  const { kind } = view.state;
  const onItsWay = kind === "checking" || kind === "downloading";

  const settled = kind === "ready" || kind === "off";

  useEffect(() => {
    if (settled) return;
    const ask = (): void => void window.settings.updates().then((now) => now !== null && setView(now));
    ask();
    const timer = setInterval(ask, onItsWay ? ON_ITS_WAY_MS : OTHERWISE_MS);
    return () => clearInterval(timer);
  }, [settled, onItsWay]);

  const check = async (): Promise<void> => {
    setView({ ...view, state: { kind: "checking" }, sentence: "Looking for an update…" });
    const now = await window.settings.checkForUpdates();
    if (now !== null) setView(now);
  };
  const restart = async (): Promise<void> => {
    const reply = await window.settings.restartToUpdate();
    setRefused(reply === null || reply.restarting ? null : reply.sentence);
    const now = await window.settings.updates();
    if (now !== null) setView(now);
  };

  return (
    <div className="update-row">
      <p>
        <strong>Version {view.version}</strong>
        <span role="status">{refused ?? view.sentence}</span>
      </p>
      {kind === "ready" ? (
        <button type="button" className="btn primary" onClick={() => void restart()}>
          {RESTART_TO_UPDATE}
        </button>
      ) : kind === "off" ? null : (
        <button type="button" className="btn" disabled={onItsWay} onClick={() => void check()}>
          Check now
        </button>
      )}
    </div>
  );
}
