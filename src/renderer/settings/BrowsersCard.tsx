import { useEffect, useState } from "react";
import type { BrowserRow, BrowsersReply, BrowsersView } from "../../core/settingsForm.ts";
import { Card, type Spot } from "./Card.tsx";

// M45e. The Voice Agent extension: what it is, the steps to add it to a browser, and which browsers have it. A browser lets
// nobody but the person add an extension, so the steps are hers; the app puts the files in place and says when it sees it.

const LOOK_AGAIN_MS = 2_000;
const STATE: Readonly<Record<BrowserRow["state"], string>> = {
  none: "Not added",
  connected: "Connected",
  old: "Connected, but an older version: press its reload arrow on the extensions page",
};

export function BrowsersCard({ first, spot }: { first: BrowsersView; spot: Spot | null }): JSX.Element {
  const [view, setView] = useState(first);
  const [busy, setBusy] = useState(false);
  const [sentence, setSentence] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  // While it is on, a browser can connect at any moment.
  const { on } = view;
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => void window.settings.browsers().then((now) => now !== null && setView(now)), LOOK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [on]);

  const run = async (work: () => Promise<BrowsersReply | null>): Promise<void> => {
    setBusy(true);
    setSentence(null);
    const reply = await work();
    setBusy(false);
    if (reply !== null) setView(reply.view);
    setSentence(reply === null ? "That didn't work." : reply.sentence);
  };
  const copy = async (what: string): Promise<void> => {
    const reply = await window.settings.browsersCopy(what);
    setCopied(reply?.copied === true ? what : null);
  };

  const connected = view.browsers.filter(({ state }) => state !== "none");
  return (
    <Card
      id="browsers"
      spot={spot}
      title="Your browsers"
      icon={<span className="app-mark" aria-hidden="true" />}
      badge={
        <span className={`badge ${connected.length > 0 ? "badge-ok" : "badge-off"}`}>
          {connected.length > 0 ? `Connected: ${connected.map(({ name }) => name).join(", ")}` : "Not set up"}
        </span>
      }
    >
      <p className="intro">
        With the Voice Agent extension, the app can do tasks on the websites in your own browser, where you are signed in. It
        works only while you have asked for a task. Your browser shows a bar saying so, and Cancel on that bar stops it.
        Buying, sending and signing up are always asked first. It never types passwords or card numbers.
      </p>
      <p className="intro">
        While it is added, another program running as you on this PC could use it too. Remove it when you don't want it.
      </p>
      {on && (
        <>
          <ol className="steps">
            <li>
              Open your browser's extensions page. Copy its address, and paste it in the browser's address bar.
              <div className="card-actions">
                {view.browsers.map(({ id, name }) => (
                  <button key={id} type="button" className="btn" onClick={() => void copy(id)}>
                    {copied === id ? "Copied" : `Copy for ${name}`}
                  </button>
                ))}
              </div>
            </li>
            <li>Turn on Developer mode there.</li>
            <li>
              Press Load unpacked, and paste this folder's address in the window that opens.
              <div className="card-actions">
                <button type="button" className="btn" onClick={() => void copy("folder")}>
                  {copied === "folder" ? "Copied" : "Copy the folder's address"}
                </button>
              </div>
            </li>
          </ol>
          <ul className="browser-rows" aria-label="Your browsers">
            {view.browsers.map(({ id, name, state }) => (
              <li key={id}>
                {name}: {STATE[state]}
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="card-actions">
        {on ? (
          <button type="button" className="btn" disabled={busy} onClick={() => void run(() => window.settings.browsersRemove())}>
            Remove
          </button>
        ) : (
          <button type="button" className="btn" disabled={busy} onClick={() => void run(() => window.settings.browsersAdd())}>
            Add to your browser
          </button>
        )}
        {sentence !== null && (
          <span className="test-result" role="status">
            {sentence}
          </span>
        )}
      </div>
    </Card>
  );
}
