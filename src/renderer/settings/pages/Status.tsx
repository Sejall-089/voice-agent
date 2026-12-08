import type { SettingsTarget } from "../../../core/notch/look.ts";
import type { SettingsPayload } from "../../../core/settingsForm.ts";

// M39g. Status: today's rows (core/settingsForm.ts featureStatus, decided in main) with a dot, and
// "Set up →" to the card that sets each one up; then the hotkeys Windows actually granted this run.

export function Status({ payload, navigate }: { payload: SettingsPayload; navigate: (target: SettingsTarget) => void }): JSX.Element {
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
      <h2 className="group">Hotkeys</h2>
      <ul className="status card hotkeys">
        {payload.hotkeys.map((row) => (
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
    </>
  );
}
