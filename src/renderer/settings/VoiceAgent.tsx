import { useCallback, useEffect, useRef, useState } from "react";
import type { SetupStep } from "../../core/firstSetup.ts";
import { SETTINGS_PAGES, type SettingsPage, type SettingsTarget } from "../../core/notch/look.ts";
import type { SaveReply, SettingsPayload } from "../../core/settingsForm.ts";
import type { Spot } from "./Card.tsx";
import { DISCLOSURE } from "./disclosure.ts";
import { Accounts } from "./pages/Accounts.tsx";
import { History } from "./pages/History.tsx";
import { Routines } from "./pages/Routines.tsx";
import { Setup, SetupSteps } from "./pages/Setup.tsx";
import { Status } from "./pages/Status.tsx";
import { VoicePrivacy } from "./pages/VoicePrivacy.tsx";
import { YourData } from "./pages/YourData.tsx";
import { AccountsIcon, DataIcon, HistoryIcon, PrivacyIcon, RoutinesIcon, StatusIcon } from "./settingsIcons.tsx";

// M42 F3. Shown the moment Restart now is pressed.
export const RESTARTING = "Restarting…";

// The Voice Agent window (M39g; M35's settings window, redrawn). A sidebar with History, Routines (M47e),
// Accounts, Voice and privacy, Your data and Status. Everything it shows comes from main as a
// `SettingsPayload`, which never holds a key. Each card saves itself; a save that needs a restart
// shows one banner at the top, on one line.
//
// A "Set up" button in the notch, or a Status row's "Set up →", opens a page at a card: the page
// TAKES the target from main when it loads and whenever main pings it (`settings:navigate`).

// M42c. While the guided setup is on (pages/Setup.tsx), it has the window to itself.

export const PAGE_TITLES: Readonly<Record<SettingsPage, string>> = {
  history: "History",
  routines: "Routines",
  accounts: "Accounts",
  "voice-privacy": "Voice and privacy",
  "your-data": "Your data",
  status: "Status",
};

const PAGE_ICONS: Readonly<Record<SettingsPage, () => JSX.Element>> = {
  history: HistoryIcon,
  routines: RoutinesIcon,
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
  const [setup, setSetup] = useState<SetupStep | null>(null);
  // What `navigate` reads: it is called from main's ping, long after the render that made it.
  const setupNow = useRef<SetupStep | null>(null);
  const showSetup = useCallback((step: SetupStep | null): void => {
    setupNow.current = step;
    setSetup(step);
  }, []);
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

  const navigate = useCallback(
    (target: SettingsTarget): void => {
      // "Open settings" on the notch's "Add your OpenAI key": the setup is already asking for it.
      if (setupNow.current === "key" && target.card === "openai") return;
      showSetup(null);
      setPage(target.page);
      setSpot((now) => ({ card: target.card, n: (now?.n ?? 0) + 1 }));
    },
    [showSetup],
  );

  const take = useCallback(async (): Promise<boolean> => {
    const target = await window.settings.takeTarget();
    if (target === null) return false;
    navigate(target);
    return true;
  }, [navigate]);

  useEffect(() => {
    void (async () => {
      const first = await load();
      showSetup(first?.setup ?? null);
      if (await take()) return;
      // First run opens on Accounts; otherwise on History.
      setPage((now) => now ?? (first?.firstRun === true ? "accounts" : "history"));
    })();
    return window.settings.onNavigate(() => void take());
  }, [load, take, showSetup]);

  const onSaved = (reply: SaveReply): void => {
    if (reply.ok) setBanner({ kind: "restart", button: reply.restart === "button" });
    void load();
  };

  // M42 F3. Said at once: the old copy takes a few seconds to let go of its helpers, and the page
  // changed nothing meanwhile. `card`: the card it was pressed on, lit again after the restart.
  const restarting = useRef(false);
  const onRestart = async (card?: string): Promise<void> => {
    if (restarting.current || page === null) return;
    restarting.current = true;
    setBanner({ kind: "note", sentence: RESTARTING });
    const reply = await window.settings.restart(card === undefined ? { page } : { page, card });
    if (reply === null || !reply.restarted) {
      restarting.current = false;
      setBanner(reply === null ? null : { kind: "note", sentence: reply.sentence });
    }
  };

  if (payload === null || page === null) return <main className="voice-agent loading">Loading…</main>;

  const reload = async (): Promise<void> => void (await load());

  const onSetupStep = (step: SetupStep | "done"): void => {
    void window.settings.setupStep(step);
    showSetup(step === "done" ? null : step);
    if (step === "done") setPage(payload.firstRun ? "accounts" : "history");
  };

  const wiped = wipedNote !== null && (
    <p className="wiped" role="status">
      {wipedNote}
    </p>
  );

  if (setup !== null) {
    return (
      <div className="voice-agent">
        <div className="titlebar" aria-hidden="true">
          <span className="titlebar-name">Voice Agent</span>
        </div>
        <SetupSteps step={setup} />
        <main className="pane" data-page="setup" data-step={setup}>
          {wiped}
          <Setup step={setup} payload={payload} setPayload={setPayload} reload={reload} onStep={onSetupStep} />
        </main>
      </div>
    );
  }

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
        {wiped}
        {page !== "history" && (
          <header className="page-head">
            <h1>{payload.firstRun && page === "accounts" ? "Add your OpenAI key to start." : PAGE_TITLES[page]}</h1>
          </header>
        )}
        {payload.firstRun && page === "accounts" && <p className="disclosure">{DISCLOSURE}</p>}
        {page === "history" && <History />}
        {page === "routines" && <Routines payload={payload} setPayload={setPayload} />}
        {page === "accounts" && (
          <Accounts payload={payload} spot={spot} onSaved={onSaved} reload={reload} onRestart={(card) => void onRestart(card)} />
        )}
        {page === "voice-privacy" && (
          <VoicePrivacy
            payload={payload}
            spot={spot}
            onSaved={onSaved}
            setPayload={setPayload}
            onRestart={() => void onRestart("voice")}
          />
        )}
        {page === "your-data" && <YourData payload={payload} spot={spot} />}
        {page === "status" && (
          <Status
            payload={payload}
            spot={spot}
            navigate={navigate}
            reload={reload}
            openSetup={() => onSetupStep(payload.firstRun ? "key" : "microphone")}
          />
        )}
      </main>
    </div>
  );
}
