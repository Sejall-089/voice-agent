import { useCallback, useEffect, useState } from "react";
import { SETTINGS_PAGES, type SettingsPage, type SettingsTarget } from "../../core/notch/look.ts";
import type { SaveReply, SettingsPayload } from "../../core/settingsForm.ts";
import type { Spot } from "./Card.tsx";
import { Accounts } from "./pages/Accounts.tsx";
import { History } from "./pages/History.tsx";
import { Status } from "./pages/Status.tsx";
import { VoicePrivacy } from "./pages/VoicePrivacy.tsx";
import { YourData } from "./pages/YourData.tsx";
import { AccountsIcon, DataIcon, HistoryIcon, PrivacyIcon, StatusIcon } from "./settingsIcons.tsx";

// The Voice Agent window (M39g; M35's settings window, redrawn). A sidebar with History, Accounts,
// Voice and privacy, Your data and Status. Everything it shows comes from main as a
// `SettingsPayload`, which never holds a key. Each card saves itself; a save that needs a restart
// shows one banner at the top, on one line.
//
// A "Set up" button in the notch, or a Status row's "Set up →", opens a page at a card: the page
// TAKES the target from main when it loads and whenever main pings it (`settings:navigate`).

// The first-run disclosure (approved by Sejal 2026-11-19; the screen added at M36). M39g: the
// switches moved to their own page, so "below" became "in Voice and privacy".
export const DISCLOSURE =
  "Each request sends your instruction and the window title to OpenAI, and — unless you turn " +
  "them off in Voice and privacy — your clipboard's text, a picture of the screen you're on, and " +
  "the recording of what you say.";

export const PAGE_TITLES: Readonly<Record<SettingsPage, string>> = {
  history: "History",
  accounts: "Accounts",
  "voice-privacy": "Voice and privacy",
  "your-data": "Your data",
  status: "Status",
};

const PAGE_ICONS: Readonly<Record<SettingsPage, () => JSX.Element>> = {
  history: HistoryIcon,
  accounts: AccountsIcon,
  "voice-privacy": PrivacyIcon,
  "your-data": DataIcon,
  status: StatusIcon,
};

type Banner = { kind: "restart"; button: boolean } | { kind: "note"; sentence: string };

export function VoiceAgent(): JSX.Element {
  const [payload, setPayload] = useState<SettingsPayload | null>(null);
  const [page, setPage] = useState<SettingsPage | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [banner, setBanner] = useState<Banner | null>(null);
  // Main sends the after-a-wipe sentence once; it is kept here.
  const [wipedNote, setWipedNote] = useState<string | null>(null);

  const load = useCallback(async (): Promise<SettingsPayload | null> => {
    const next = await window.settings.get();
    if (next === null) return null;
    setPayload(next);
    if (next.data.wiped !== null) setWipedNote(next.data.wiped);
    return next;
  }, []);

  const navigate = useCallback((target: SettingsTarget): void => {
    setPage(target.page);
    setSpot((now) => ({ card: target.card, n: (now?.n ?? 0) + 1 }));
  }, []);

  const take = useCallback(async (): Promise<boolean> => {
    const target = await window.settings.takeTarget();
    if (target === null) return false;
    navigate(target);
    return true;
  }, [navigate]);

  useEffect(() => {
    void (async () => {
      const first = await load();
      if (await take()) return;
      // First run opens on Accounts; otherwise on History.
      setPage((now) => now ?? (first?.firstRun === true ? "accounts" : "history"));
    })();
    return window.settings.onNavigate(() => void take());
  }, [load, take]);

  const onSaved = (reply: SaveReply): void => {
    if (reply.ok) setBanner({ kind: "restart", button: reply.restart === "button" });
    void load();
  };

  const onRestart = async (): Promise<void> => {
    const reply = await window.settings.restart();
    if (reply !== null && !reply.restarted) setBanner({ kind: "note", sentence: reply.sentence });
  };

  if (payload === null || page === null) return <main className="voice-agent loading">Loading…</main>;

  const reload = async (): Promise<void> => void (await load());

  return (
    <div className="voice-agent">
      <div className="titlebar" aria-hidden="true">
        <span className="titlebar-name">Voice Agent</span>
      </div>
      <nav className="sidebar" aria-label="Voice Agent">
        {SETTINGS_PAGES.map((id) => {
          const Icon = PAGE_ICONS[id];
          return (
            <button
              key={id}
              type="button"
              className={id === page ? "nav on" : "nav"}
              aria-current={id === page ? "page" : undefined}
              onClick={() => {
                setPage(id);
                setSpot(null);
              }}
            >
              <Icon />
              <span>{PAGE_TITLES[id]}</span>
            </button>
          );
        })}
      </nav>
      <main className="pane" data-page={page}>
        {banner !== null && (
          <div className="banner" role="status">
            {banner.kind === "note" ? (
              <span>{banner.sentence}</span>
            ) : banner.button ? (
              <>
                <span>Saved. Restart to apply.</span>
                <button type="button" className="btn primary nowrap" onClick={() => void onRestart()}>
                  Restart now
                </button>
              </>
            ) : (
              <span>Saved. Restart the app to apply.</span>
            )}
          </div>
        )}
        {wipedNote !== null && (
          <p className="wiped" role="status">
            {wipedNote}
          </p>
        )}
        {page !== "history" && (
          <header className="page-head">
            <h1>{payload.firstRun && page === "accounts" ? "Add your OpenAI key to start." : PAGE_TITLES[page]}</h1>
          </header>
        )}
        {payload.firstRun && page === "accounts" && <p className="disclosure">{DISCLOSURE}</p>}
        {page === "history" && <History />}
        {page === "accounts" && (
          <Accounts payload={payload} spot={spot} onSaved={onSaved} reload={reload} onRestart={() => void onRestart()} />
        )}
        {page === "voice-privacy" && (
          <VoicePrivacy
            payload={payload}
            spot={spot}
            onSaved={onSaved}
            setPayload={setPayload}
            onRestart={() => void onRestart()}
          />
        )}
        {page === "your-data" && <YourData payload={payload} spot={spot} />}
        {page === "status" && <Status payload={payload} navigate={navigate} />}
      </main>
    </div>
  );
}
