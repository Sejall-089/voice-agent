import { useState } from "react";
import type { SettingsTarget } from "../../../core/notch/look.ts";
import type { SettingsPayload } from "../../../core/settingsForm.ts";
import type { Spot } from "../Card.tsx";
import { HotkeySelect } from "../HotkeySelect.tsx";
import { SpendingCard } from "../SpendingCard.tsx";
import { UpdateRow } from "../UpdateRow.tsx";

// M39g. Status: today's rows (core/settingsForm.ts featureStatus, decided in main) with a dot, and
// "Set up →" to the card that sets each one up; then the hotkeys Windows actually granted this run.
// M42c: the notch's hotkey can be changed, the setup opened again, and the app quit.
// M42d: this month's estimated spend, and the optional limit. M42f: the version and updates.

export function Status(props: {
  payload: SettingsPayload;
  spot: Spot | null;
  navigate: (target: SettingsTarget) => void;
  reload: () => Promise<void>;
  openSetup: () => void;
}): JSX.Element {
  const { payload, spot, navigate, reload, openSetup } = props;
  // The first row is the notch's hotkey (core/hotkeyLabel.ts hotkeyRows); the rest are only shown.
  const [notch, ...others] = payload.hotkeys;
  return (
    <>
      <ul className="status card">
        {payload.status.map((row) => (
          <li key={row.label} className={`state-${row.state}`}>
            <span className="dot" aria-hidden="true" />
            <span className="status-label">{row.label}</span>
            <span className="status-detail">{row.detail}</span>
            {row.state !== "set" && row.target !== null && (
              <button type="button" className="link nowrap" onClick={() => navigate(row.target!)}>
                Set up →
              </button>
            )}
          </li>
        ))}
      </ul>
      <h2 className="group">Spending</h2>
      <SpendingCard payload={payload} spot={spot} reload={reload} />
      <h2 className="group">Hotkeys</h2>
      <ul className="status card hotkeys">
        {notch !== undefined && (
          <li>
            <span className="status-label">{notch.label}</span>
            <HotkeySelect hotkey={payload.hotkey} reload={reload} />
          </li>
        )}
        {others.map((row) => (
          <li key={row.label}>
            <span className="status-label">{row.label}</span>
            {row.keys === null ? (
              <span className="status-detail">None free: another program has every choice.</span>
            ) : (
              <kbd>{row.keys}</kbd>
            )}
          </li>
        ))}
      </ul>
      <h2 className="group">Voice Agent</h2>
      <AppCard payload={payload} openSetup={openSetup} />
    </>
  );
}

function AppCard({ payload, openSetup }: { payload: SettingsPayload; openSetup: () => void }): JSX.Element {
  // Main's sentence when something is still running: quitting then takes a second press.
  const [busy, setBusy] = useState<string | null>(null);
  const quit = async (anyway: boolean): Promise<void> => {
    const reply = await window.settings.quit(anyway);
    if (reply !== null && !reply.quitting) setBusy(reply.sentence);
  };
  return (
    <div className="card" data-card="app">
      <UpdateRow first={payload.updates} />
      <p className="intro">Closing this window leaves Voice Agent running, ready for the hotkey.</p>
      <div className="card-actions">
        <button type="button" className="btn" onClick={openSetup}>
          Open setup again
        </button>
        {busy === null ? (
          <button type="button" className="btn" onClick={() => void quit(false)}>
            Quit Voice Agent
          </button>
        ) : (
          <>
            <span role="status">{busy}</span>
            <button type="button" className="btn danger" onClick={() => void quit(true)}>
              Quit anyway
            </button>
            <button type="button" className="btn" onClick={() => setBusy(null)}>
              Keep it running
            </button>
          </>
        )}
      </div>
    </div>
  );
}
