// M42 F5, the writer for scripts/safestorage-recon.mjs: saves keys THE OLD WAY (Electron's synchronous
// `safeStorage.encryptString`, which every version up to beta.3 used) into a throwaway data folder, as
// that version's Settings did (`secret.<NAME>` = base64 of the encrypted bytes, in memory.db's settings
// table). Run by Electron, never on its own:
//
//   electron scripts/safestorage-recon/writer.cjs <folder> <test value>
//
// Test values only. It also writes one row that is NOT a valid ciphertext, to check that the app still
// names a key it cannot read. Because it calls the deprecated API, its own output is the recon's control:
// the deprecation line must be found there.
const { app, safeStorage } = require("electron");
const path = require("node:path");
const Database = require("better-sqlite3");

const [folder, value] = process.argv.slice(-2);
app.setPath("userData", folder);
app.whenReady().then(() => {
  const db = new Database(path.join(folder, "memory.db"));
  db.exec("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  const set = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
  set.run("secret.OPENAI_API_KEY", safeStorage.encryptString(value).toString("base64"));
  set.run("secret.LINEAR_API_KEY", Buffer.from("written by another Windows user").toString("base64"));
  db.close();
  console.log("WRITER saved 2 rows the old way");
  app.quit();
});
