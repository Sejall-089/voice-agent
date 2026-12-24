// M47a: WHAT DOES A SLEEP DO TO A 30-SECOND TIMER, AND HOW SOON AFTER A WAKE IS THE NETWORK BACK?
//
//   npx electron scripts/clock-recon.cjs [--minutes=30]
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// Start it, let the PC sleep for a few minutes, wake it, wait a minute, then Ctrl+C. No window, no keys, nothing written.
// After each wake it looks up api.openai.com's address once a second until that works (a name lookup: nothing is sent to it).
//
// A routine is judged due by the clock on the wall at each tick, never by a timer set for 9:00. This says how late a tick
// can come after a wake, whether Windows' own "resume" event comes sooner, and how long a run at that moment would find no
// network, which is what the "try again, three times, a minute apart" rule was sized for.
//
// Read the result: "gap" is a tick that came late (the PC slept); each "resume" line is timed from the wake.

const { app, powerMonitor } = require("electron");
const { lookup } = require("node:dns");

const TICK_MS = 30_000;
const given = process.argv.map((arg) => /^--minutes=([\d.]+)$/.exec(arg)).find((match) => match !== null);
const minutes = given === undefined ? 30 : Number(given[1]);

const at = () => new Date().toTimeString().slice(0, 8);
const log = (line) => console.log(`${at()}  ${line}`);
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;

app.on("window-all-closed", () => undefined);
app.whenReady().then(() => {
  log(`started: a tick every ${TICK_MS / 1000} s, for ${minutes} minutes`);
  let last = Date.now();
  let wokeAt = null;
  let gaps = 0;
  let wakes = 0;

  setInterval(() => {
    const now = Date.now();
    const gap = now - last;
    last = now;
    if (gap < TICK_MS * 1.5) return log("tick");
    gaps += 1;
    log(`tick after a gap of ${seconds(gap)}${wokeAt === null ? "" : `, ${seconds(now - wokeAt)} after the last resume event`}`);
  }, TICK_MS);

  for (const event of ["suspend", "lock-screen", "unlock-screen"]) powerMonitor.on(event, () => log(`event: ${event}`));
  powerMonitor.on("resume", () => {
    wakes += 1;
    wokeAt = Date.now();
    const woke = wokeAt;
    log("event: resume");
    const tryNetwork = (tries) =>
      lookup("api.openai.com", (error) => {
        if (error === null) return log(`network back ${seconds(Date.now() - woke)} after resume (${tries} tries)`);
        if (Date.now() - woke > 300_000) return log(`network still not back after 5 minutes (${error.code})`);
        setTimeout(() => tryNetwork(tries + 1), 1_000);
      });
    tryNetwork(1);
  });

  setTimeout(() => {
    log(`done: ${wakes} wake(s), ${gaps} late tick(s)${wakes === 0 ? ". NOTE: the PC never slept, so this run says nothing about sleep" : ""}`);
    app.exit(0);
  }, minutes * 60_000);
});
