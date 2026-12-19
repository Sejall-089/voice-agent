import { useState } from "react";
import {
  SECTIONS,
  SLACK_MODE_FIELDS,
  slackMode,
  type SaveReply,
  type SectionDef,
  type SettingsPayload,
  type SlackMode,
} from "../../../core/settingsForm.ts";
import type { Feature } from "../../../core/setup.ts";
import { ServiceLogo } from "../../notch/ServiceLogo.tsx";
import { BrowsersCard } from "../BrowsersCard.tsx";
import { Card, type Spot } from "../Card.tsx";
import { Field, SaveRow } from "../Field.tsx";
import { useCardForm } from "../useCardForm.ts";

// M39g. Accounts: one card per connection, "Connected" or "Not set up" from the Status rows (the
// same rule main uses, never worked out here). Each card saves itself; Test and "Where do I get
// this?" are M35's, unchanged. OpenAI's models sit under "Advanced", closed by default (H-B2b-1).

// Which Status row says whether a card is connected.
const STATUS_LABEL: Readonly<Record<string, string>> = {
  openai: "OpenAI",
  slack: "Slack",
  linear: "Linear",
  github: "GitHub",
  chrome: "Gmail and Notion",
  calendar: "Google Calendar",
};
const LOGO: Readonly<Record<string, Feature | undefined>> = {
  slack: "slack",
  linear: "linear",
  github: "github",
  chrome: "gmail",
  calendar: "calendar",
};

function Badge({ payload, card }: { payload: SettingsPayload; card: string }): JSX.Element {
  const row = payload.status.find((candidate) => candidate.label === STATUS_LABEL[card]);
  const connected = row?.state === "set";
  const text = row?.state === "source-only" ? "Not in this version" : connected ? "Connected" : "Not set up";
  return <span className={`badge ${connected ? "badge-ok" : "badge-off"}`}>{text}</span>;
}

function AppMark(): JSX.Element {
  return <span className="app-mark" aria-hidden="true" />;
}

export function Accounts(props: {
  payload: SettingsPayload;
  spot: Spot | null;
  onSaved: (reply: SaveReply) => void;
  reload: () => Promise<void>;
  onRestart: () => void;
}): JSX.Element {
  const { payload, spot } = props;
  return (
    <>
      {SECTIONS.filter((section) => section.id !== "pointing").map((section) => (
        <SectionCard key={section.id} section={section} {...props} />
      ))}
      <ChromeCard {...props} />
      <BrowsersCard first={payload.browsers} spot={spot} />
      <CalendarCard payload={payload} spot={spot} />
    </>
  );
}

function SectionCard(props: {
  section: SectionDef;
  payload: SettingsPayload;
  spot: Spot | null;
  onSaved: (reply: SaveReply) => void;
}): JSX.Element {
  const { section, payload, spot, onSaved } = props;
  const keys = section.fields.map((field) => field.key);
  const form = useCardForm(keys, payload, onSaved);
  const [mode, setMode] = useState<SlackMode>(() => slackMode(payload.view));
  const [test, setTest] = useState<string | null>(null);
  // Slack shows one way at a time; every other card shows all its fields.
  const visible = section.id === "slack" ? SLACK_MODE_FIELDS[mode] : keys;
  const shown = section.fields.filter((field) => visible.includes(field.key));
  const logo = LOGO[section.id];

  const onTest = async (): Promise<void> => {
    if (section.test === undefined) return;
    const subset: Record<string, string> = {};
    for (const field of shown) subset[field.key] = form.value(field.key);
    setTest("Checking…");
    const reply = await window.settings.test(section.test, subset);
    setTest(reply?.sentence ?? "The check couldn't run.");
  };

  return (
    <Card
      id={section.id}
      spot={spot}
      title={section.title}
      icon={logo === undefined ? <AppMark /> : <ServiceLogo feature={logo} />}
      badge={<Badge payload={payload} card={section.id} />}
      initiallyOpen={section.id === "openai" && payload.firstRun}
    >
      <p className="intro">{section.intro}</p>
      {section.id === "slack" && (
        <div className="segmented" role="radiogroup" aria-label="How Slack posts">
          {(["bot", "webhook"] as const).map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={mode === option}
              className={mode === option ? "segment on" : "segment"}
              onClick={() => setMode(option)}
            >
              {option === "bot" ? "Bot token" : "Webhook"}
            </button>
          ))}
        </div>
      )}
      {shown
        .filter((field) => field.advanced !== true)
        .map((field) => (
          <Field key={field.key} field={field} payload={payload} form={form} />
        ))}
      {shown.some((field) => field.advanced === true) && (
        <details className="advanced">
          <summary>Advanced</summary>
          <p className="intro">Which OpenAI models the app uses. The defaults suit most people.</p>
          {shown
            .filter((field) => field.advanced === true)
            .map((field) => (
              <Field key={field.key} field={field} payload={payload} form={form} />
            ))}
        </details>
      )}
      <SaveRow form={form} visible={visible}>
        {section.help !== undefined && (
          <button type="button" className="link" onClick={() => void window.settings.help(section.help!)}>
            Where do I get this?
          </button>
        )}
        {section.test !== undefined && (
          <button type="button" className="btn" onClick={() => void onTest()}>
            Test
          </button>
        )}
        {test !== null && (
          <span className="test-result" role="status">
            {test}
          </span>
        )}
      </SaveRow>
    </Card>
  );
}

// The agent's Chrome (M35 B3): today's two buttons, sentences and warning. No Stop button.
function ChromeCard(props: {
  payload: SettingsPayload;
  spot: Spot | null;
  reload: () => Promise<void>;
  onRestart: () => void;
}): JSX.Element {
  const { payload, spot, reload, onRestart } = props;
  const [chrome, setChrome] = useState<{ busy: boolean; sentence: string | null; restartToApply: boolean }>({
    busy: false,
    sentence: null,
    restartToApply: false,
  });
  const onChrome = async (launch: boolean): Promise<void> => {
    setChrome({ busy: true, sentence: launch ? "Starting Chrome…" : "Checking…", restartToApply: false });
    const reply = launch ? await window.settings.chromeLaunch() : await window.settings.chromeCheck();
    setChrome({
      busy: false,
      sentence: reply?.sentence ?? "The check couldn't run.",
      restartToApply: reply?.restartToApply === true,
    });
    if (reply?.ok === true) await reload();
  };
  return (
    <Card
      id="chrome"
      spot={spot}
      title="Gmail and Notion (the agent's Chrome)"
      icon={<ServiceLogo feature="gmail" />}
      badge={<Badge payload={payload} card="chrome" />}
    >
      <p className="intro">
        The app drives Gmail and Notion in a separate Chrome window of its own. While that window is
        open, any program on this PC can control it, so sign in there only to accounts you are
        comfortable with, and close it when you are not using it.
      </p>
      {payload.chrome.fromEnv && (
        <p className="env-note">Running from source with CHROME_DEBUG_URL set: that Chrome is used instead.</p>
      )}
      <div className="card-actions">
        <button type="button" className="btn" disabled={chrome.busy} onClick={() => void onChrome(true)}>
          Launch Chrome for the agent
        </button>
        <button type="button" className="btn" disabled={chrome.busy} onClick={() => void onChrome(false)}>
          Check connection
        </button>
        {chrome.sentence !== null && (
          <span className="test-result" role="status">
            {chrome.sentence}
          </span>
        )}
        {chrome.restartToApply && payload.canRestart && (
          <button type="button" className="btn primary nowrap" onClick={onRestart}>
            Restart now
          </button>
        )}
      </div>
    </Card>
  );
}

// Google Calendar: set up from source only (M13); the installed app says it is not in this version.
function CalendarCard({ payload, spot }: { payload: SettingsPayload; spot: Spot | null }): JSX.Element {
  const row = payload.status.find((candidate) => candidate.label === "Google Calendar");
  return (
    <Card
      id="calendar"
      spot={spot}
      title="Google Calendar"
      icon={<ServiceLogo feature="calendar" />}
      badge={<Badge payload={payload} card="calendar" />}
      tone={row?.state === "source-only" ? "muted" : undefined}
    >
      <p className="intro">{row?.detail ?? ""}</p>
    </Card>
  );
}
