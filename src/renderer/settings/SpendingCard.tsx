import { useEffect, useState } from "react";
import type { SettingsPayload } from "../../core/settingsForm.ts";
import { usdLabel } from "../../core/spend.ts";
import { Card, type Spot } from "./Card.tsx";

// M42d. This month's estimated spend and the optional limit, on Status. Both are main's
// (src/core/spend.ts): the page sends what was typed and shows what came back.
export function SpendingCard(props: { payload: SettingsPayload; spot: Spot | null; reload: () => Promise<void> }): JSX.Element {
  const { payload, spot, reload } = props;
  const { usd, unpriced, since, limit, reached } = payload.spend;
  const [typed, setTyped] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);

  // The figure moves while this window is behind another.
  useEffect(() => {
    const refresh = (): void => void reload();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [reload]);

  const saved = limit === null ? "" : limit.toFixed(2);
  const value = typed ?? saved;

  const save = async (next: string | null): Promise<void> => {
    const reply = await window.settings.setSpendLimit(next);
    if (reply === null) return;
    setRefused(reply.sentence);
    if (!reply.ok) return;
    setTyped(null);
    await reload();
  };

  return (
    <Card id="spending" spot={spot}>
      <p className="spend-figure">
        {usd > 0 && usd < 0.01 ? "Less than $0.01" : `About ${usdLabel(usd)}`} <span>this month</span>
      </p>
      <p className="intro">
        Voice Agent&apos;s own estimate, for this PC{since === null ? "" : `, counted since ${since}`}.{" "}
        {unpriced > 0 && `${unpriced} ${unpriced === 1 ? "request isn't" : "requests aren't"} in it, because the price isn't known. `}
        <button type="button" className="link" onClick={() => void window.settings.help("openai-usage")}>
          See what OpenAI counts
        </button>
      </p>
      <form
        className="spend-limit"
        onSubmit={(e) => {
          e.preventDefault();
          void save(value);
        }}
      >
        <label htmlFor="spend-limit">Monthly limit</label>
        <span className="spend-amount">
          <span aria-hidden="true">$</span>
          <input
            id="spend-limit"
            type="text"
            inputMode="decimal"
            placeholder="None"
            autoComplete="off"
            value={value}
            onChange={(e) => {
              setTyped(e.target.value);
              setRefused(null);
            }}
          />
        </span>
        <button type="submit" className="btn" disabled={value.trim() === "" || value === saved}>
          Save
        </button>
        {limit !== null && (
          <button type="button" className="btn" onClick={() => void save(null)}>
            Turn off
          </button>
        )}
      </form>
      {refused !== null && (
        <p className="spend-note" role="status">
          {refused}
        </p>
      )}
      {limit !== null && (
        <p className={reached ? "spend-note reached" : "spend-note"}>
          {reached ? "Reached: new instructions are refused until next month, or until you change it. " : "New instructions are refused once it's reached. "}
          Anything already running still finishes, so it can go a little over. Dictation then uses the voice on this
          computer, if it&apos;s installed.
        </p>
      )}
    </Card>
  );
}
