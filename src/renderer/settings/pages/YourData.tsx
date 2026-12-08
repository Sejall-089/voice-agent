import { useState } from "react";
import type { SettingsPayload } from "../../../core/settingsForm.ts";
import { Card, type Spot } from "../Card.tsx";

// M39g. Your data: the data folder, Export log (with its switch), Clear history… and Delete all my
// data, the only red card. The words are today's (M35 B5, M38c). Both deletes are asked for in
// main's own confirm window, with main's fixed text: the page can ask, and never answer.

export function YourData({ payload, spot }: { payload: SettingsPayload; spot: Spot | null }): JSX.Element {
  const [includeContent, setIncludeContent] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);
  const [clearNote, setClearNote] = useState<string | null>(null);
  const [deleteNote, setDeleteNote] = useState<string | null>(null);

  const onExport = async (): Promise<void> => {
    setExportNote("Exporting…");
    const reply = await window.settings.exportLog(includeContent);
    setExportNote(reply?.sentence ?? "The log couldn't be exported.");
  };
  const onClearHistory = async (): Promise<void> => {
    const reply = await window.settings.clearHistory();
    setClearNote(reply?.sentence ?? null);
  };
  const onDeleteAll = async (): Promise<void> => {
    const reply = await window.settings.deleteAll();
    setDeleteNote(reply?.sentence ?? null);
  };

  return (
    <>
      <Card id="folder" spot={spot}>
        <h3 className="card-heading">Data folder</h3>
        <p className="intro">
          Everything the app keeps — memory, the action log, your saved keys, the logs and the agent's
          Chrome profile — is on this PC, in <code className="folder">{payload.data.folder}</code>
        </p>
        <div className="card-actions">
          <button type="button" className="btn" onClick={() => void window.settings.openDataFolder()}>
            Open data folder
          </button>
        </div>
      </Card>

      <Card id="export" spot={spot}>
        <h3 className="card-heading">Export log</h3>
        <p className="intro">
          Export the log to attach to a bug report. Keys, email addresses and your Windows user folder
          are always masked.
        </p>
        <label className="toggle">
          <input type="checkbox" role="switch" checked={includeContent} onChange={(e) => setIncludeContent(e.target.checked)} />
          Include what my instructions returned and what the model wrote (may contain personal text)
        </label>
        <div className="card-actions">
          <button type="button" className="btn" onClick={() => void onExport()}>
            Export log…
          </button>
          {exportNote !== null && (
            <span className="test-result" role="status">
              {exportNote}
            </span>
          )}
        </div>
      </Card>

      <Card id="clear-history" spot={spot}>
        <h3 className="card-heading">Clear history</h3>
        <p className="intro">
          Your past instructions and their answers are kept so History can show them and a follow-up
          question can refer to them. Clear history deletes them and empties the log; remembered facts
          and settings stay, and so does anything still waiting in the notch.
        </p>
        <div className="card-actions">
          <button type="button" className="btn" onClick={() => void onClearHistory()}>
            Clear history…
          </button>
          {clearNote !== null && (
            <span className="test-result" role="status">
              {clearNote}
            </span>
          )}
        </div>
      </Card>

      <Card id="delete-all" spot={spot} tone="danger">
        <h3 className="card-heading">Delete all my data</h3>
        <p className="intro">
          Deletes your memory, the action log, your saved keys and settings, the logs, and the agent's
          Chrome profile, then restarts the app. You are asked first.
        </p>
        <div className="card-actions">
          <button type="button" className="btn danger" onClick={() => void onDeleteAll()}>
            Delete all my data…
          </button>
          {deleteNote !== null && (
            <span className="test-result" role="status">
              {deleteNote}
            </span>
          )}
        </div>
      </Card>
    </>
  );
}
