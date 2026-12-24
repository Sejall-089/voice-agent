import {
  LAST_VERSION,
  UPDATE_BUSY,
  UPDATE_NOT_READY,
  UPDATE_ROUTINE_WAITING,
  updatedNotice,
  updateNotice,
  updateSentence,
  type RestartToUpdateReply,
  type UpdateState,
  type UpdateView,
} from "../core/updates.ts";
import type { ResultLook } from "../core/notch/look.ts";
import type { SettingsStore } from "../core/settings.ts";
import { describeFailure } from "./runInstruction.ts";

// M42f. UPDATES, from this repository's GitHub releases. Looked for soon after starting and then once a
// day, downloaded quietly, and checked against the release's own SHA-512.
//
// AN UPDATE IS INSTALLED ONLY WHEN THE PERSON ASKS: "Restart to update", or Quit. Never at the app's own
// restarts (a saved key, a crash, deleting the data): the app starts itself again there, and the installer
// closes whatever copy it finds running. And never while a job, a recording, a dictation or a confirm is
// under way.
//
// NOTHING IS SAID WHEN IT FAILS, except on the Status page: no network, GitHub down, or a version that is
// tagged but not published yet. It is tried again an hour later.
//
// The library is behind `Updater` (electronUpdater.ts), so all of this is tested without it.

export interface FoundUpdate {
  version: string;
  // Settles when the whole file is here and its checksum matched.
  downloaded: Promise<void>;
}

export interface Updater {
  // The newer version, its download already started, or null when this one is the newest.
  check(): Promise<FoundUpdate | null>;
  // Starts the installer and quits the app. False, and nothing done, when the file is gone.
  install(startAfter: boolean): boolean;
}

export interface UpdatesDeps {
  // Null when the app can't be updated (run from source).
  updater: Updater | null;
  version: string;
  store: SettingsStore;
  now: () => number;
  // Called once a minute.
  every: (ms: number, run: () => void) => void;
  // A job, a recording, a dictation, a question or a confirm.
  busy: () => boolean;
  // M47c. Is one of them a routine waiting for her yes? For the sentence only: `busy` is what refuses.
  routineWaiting?: () => boolean;
  // Whether a line that nobody asked for may come up now: the notch is down, nothing is being said, and
  // the first setup isn't on screen.
  mayInterrupt: () => boolean;
  // Windows' own answer: false over a full-screen app, a presentation, or a locked PC.
  windowsAllows: () => Promise<boolean>;
  notify: (sentence: string, look: ResultLook) => void;
  log: (line: string) => void;
}

export const TICK_MS = 60_000;
export const DAY_MS = 24 * 60 * 60_000;
export const RETRY_MS = 60 * 60_000;
// After Windows said no, it isn't asked again every minute.
export const ASK_WINDOWS_AGAIN_MS = 10 * 60_000;
// M42 live finding F1. An offer nobody took is made again this much later in the same run. The notch
// holds it for a minute (UPDATE_OFFER_MS, WindowsShell), and the Status page's button is always there.
export const OFFER_AGAIN_MS = 4 * 60 * 60_000;

export class Updates {
  private state: UpdateState;
  private nextCheckAt: number;
  private nextNoticeAt = 0;
  // When "Version X is ready" may be offered (again). 0: not offered yet this run.
  private nextOfferAt = 0;
  // This is the first start of a new version, and nobody has been told.
  private justUpdated = false;
  private asking = false;

  constructor(private readonly deps: UpdatesDeps) {
    this.state = deps.updater === null ? { kind: "off" } : { kind: "waiting" };
    // The first tick, a minute in: starting is busy enough.
    this.nextCheckAt = deps.now();
  }

  start(): void {
    if (this.deps.updater === null) return;
    const { store, version, log } = this.deps;
    const last = store.get(LAST_VERSION);
    if (last !== version) {
      store.set(LAST_VERSION, version);
      this.justUpdated = last !== null;
      if (this.justUpdated) log(`[updates] updated from ${last} to ${version}`);
    }
    this.deps.every(TICK_MS, () => void this.tick());
  }

  view(): UpdateView {
    return { version: this.deps.version, state: this.state, sentence: updateSentence(this.state) };
  }

  // Settles when there is something to say: up to date, downloading, or failed. The download goes on.
  async check(): Promise<UpdateView> {
    const { updater, now, log } = this.deps;
    // Once one is ready, no other is looked for: a newer one would replace the file it would install.
    if (updater === null || ["checking", "downloading", "ready"].includes(this.state.kind)) return this.view();
    this.state = { kind: "checking" };
    this.nextCheckAt = now() + DAY_MS;
    try {
      const found = await updater.check();
      if (found === null) {
        this.state = { kind: "current" };
        log("[updates] up to date");
      } else {
        const { version } = found;
        this.state = { kind: "downloading", version };
        log(`[updates] downloading ${version}`);
        found.downloaded.then(
          () => {
            this.state = { kind: "ready", version };
            log(`[updates] ${version} is ready`);
          },
          (error: unknown) => this.failed("downloading", error),
        );
      }
    } catch (error) {
      this.failed("looking", error);
    }
    return this.view();
  }

  // "Restart to update", from the notch or the Status page.
  restart(): Exclude<RestartToUpdateReply, null> {
    if (this.state.kind !== "ready") return { restarting: false, sentence: UPDATE_NOT_READY };
    if (this.deps.busy()) {
      return { restarting: false, sentence: this.deps.routineWaiting?.() === true ? UPDATE_ROUTINE_WAITING : UPDATE_BUSY };
    }
    return this.install(true) ? { restarting: true } : { restarting: false, sentence: UPDATE_NOT_READY };
  }

  // At Quit. True when an update is being installed, and the app is quitting because of it.
  installAtQuit(): boolean {
    return this.state.kind === "ready" && this.install(false);
  }

  private install(startAfter: boolean): boolean {
    const { updater, log } = this.deps;
    if (updater === null || this.state.kind !== "ready") return false;
    const { version } = this.state;
    if (updater.install(startAfter)) {
      log(`[updates] installing ${version}${startAfter ? ", then starting again" : ""}`);
      return true;
    }
    // An antivirus took it, or the folder was cleaned. The next look downloads it again.
    log(`[updates] ${version} was downloaded and is gone`);
    this.state = { kind: "failed" };
    this.nextCheckAt = this.deps.now();
    return false;
  }

  private failed(while_: string, error: unknown): void {
    this.state = { kind: "failed" };
    this.nextCheckAt = this.deps.now() + RETRY_MS;
    const code = (error as { code?: unknown } | null)?.code;
    const named = typeof code === "string" && /^[A-Z_0-9]{1,60}$/.test(code) ? ` (${code})` : "";
    this.deps.log(`[updates] nothing came of ${while_}: ${describeFailure(error)}${named}`);
  }

  private async tick(): Promise<void> {
    if (this.deps.now() >= this.nextCheckAt) await this.check();
    await this.offer();
  }

  private news(): { sentence: string; look: ResultLook } | null {
    if (this.justUpdated) return { sentence: updatedNotice(this.deps.version), look: { kind: "answer" } };
    if (this.state.kind !== "ready" || this.deps.now() < this.nextOfferAt) return null;
    return { sentence: updateNotice(this.state.version), look: { kind: "update" } };
  }

  // Each line once a run, and never on top of anything.
  private async offer(): Promise<void> {
    const { deps } = this;
    if (this.news() === null || this.asking) return;
    if (deps.now() < this.nextNoticeAt || deps.busy() || !deps.mayInterrupt()) return;
    this.asking = true;
    const allowed = await deps.windowsAllows().catch(() => false);
    this.asking = false;
    if (!allowed) {
      this.nextNoticeAt = deps.now() + ASK_WINDOWS_AGAIN_MS;
      return;
    }
    // Windows took its time to answer, and a press may have come meanwhile.
    const news = this.news();
    if (news === null || deps.busy() || !deps.mayInterrupt()) return;
    if (this.justUpdated) this.justUpdated = false;
    else this.nextOfferAt = deps.now() + OFFER_AGAIN_MS;
    deps.notify(news.sentence, news.look);
  }
}
