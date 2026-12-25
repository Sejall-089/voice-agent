// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { PillView } from "../../core/jobs/pillView.ts";
import { JOBS_NOTCH_DOT_WIDTH, JOBS_NOTCH_FULL_WIDTH } from "../../core/jobs/pill.ts";
import { SHOULDER } from "../../core/notch/shape.ts";
import { ChimePlayer } from "../audio/chime.ts";
import { ACTION_LABEL, DISMISS_ALL_LABEL, measurePill, renderPill, reportMeasurements } from "./render.ts";

// What the jobs notch actually DRAWS (M23's pill; the compact notch since M39d). CLAUDE.md: a
// log line proves what the app decided, not what the user saw — so this inspects the DOM the page
// ends up with, and clicks its buttons.

const VIEW: PillView = {
  mode: "needs-you",
  compact: { service: "slack", word: "Needs your OK", tone: "amber", spinner: false, more: 1, full: true },
  pulse: true,
  expanded: true,
  muted: false,
  items: [
    { id: "job1", title: "post the summary to #bugs", state: "needs-you", detail: "Needs your OK — sendMessage", actions: ["review", "cancel"], service: "slack" },
    { id: "job2", title: "file this bug", state: "failed", detail: "Linear said no.", actions: ["open", "dismiss"], service: "linear" },
  ],
};

function draw(view: PillView) {
  const root = document.createElement("div");
  document.body.replaceChildren(root);
  const calls: string[] = [];
  renderPill(root, view, {
    onAction: (id, action) => calls.push(`action:${id}:${action}`),
    onExpand: (expanded) => calls.push(`expand:${expanded}`),
    onMute: (muted) => calls.push(`mute:${muted}`),
    onDismissAll: () => calls.push("dismiss-all"),
  });
  const text = (selector: string): string[] =>
    [...root.querySelectorAll(selector)].map((node) => node.textContent ?? "");
  const click = (selector: string, index = 0): void => {
    (root.querySelectorAll(selector)[index] as HTMLElement | undefined)?.click();
  };
  return { root, calls, text, click };
}

describe("renderPill: the compact notch (M39d)", () => {
  it("hidden: draws nothing", () => {
    const { root } = draw({ ...VIEW, mode: "hidden", compact: null, items: [], expanded: false });
    expect(root.children.length).toBe(0);
  });

  it("collapsed, full label: the notch shape, the job's logo, its word and +N, the mode and the pulse — and no list", () => {
    const { root, text } = draw({ ...VIEW, expanded: false });
    expect(root.querySelector(".notch .notch-shape path")?.getAttribute("fill")).toBe("#0b0b0b");
    expect(root.querySelector(".notch img.service-logo")?.getAttribute("data-service")).toBe("slack");
    expect(text(".notch .word")).toEqual(["Needs your OK"]);
    expect(text(".notch .more")).toEqual(["+1"]);
    expect(root.querySelector(".notch-content")?.classList.contains("tone-amber")).toBe(true);
    expect(root.classList.contains("mode-needs-you")).toBe(true);
    expect(root.classList.contains("pulse")).toBe(true);
    expect(root.querySelector(".list")).toBeNull();
    expect(root.querySelectorAll("button").length).toBe(1);
    // As wide as the shape main sized the window to.
    expect((root.querySelector(".notch") as HTMLElement).style.width).toBe(`${JOBS_NOTCH_FULL_WIDTH + 2 * SHOULDER}px`);
  });

  it("folded: just the icon and a dot, narrower; the word stays for a screen reader", () => {
    const { root, text } = draw({ ...VIEW, expanded: false, compact: { ...VIEW.compact!, full: false } });
    expect(text(".notch .word")).toEqual([]);
    expect(text(".notch .more")).toEqual([]);
    expect(root.querySelector(".notch .dot")?.getAttribute("aria-label")).toBe("Needs your OK");
    expect((root.querySelector(".notch") as HTMLElement).style.width).toBe(`${JOBS_NOTCH_DOT_WIDTH + 2 * SHOULDER}px`);
  });

  it("a running job: a spinner beside its verb; a notice: no icon at all", () => {
    const running = draw({ ...VIEW, mode: "running", expanded: false, compact: { service: "app", word: "Sending", tone: "working", spinner: true, more: 0, full: true } });
    expect(running.root.querySelector(".notch .spinner")).not.toBeNull();
    expect(running.root.querySelector(".notch .job-icon-app")).not.toBeNull();
    const notice = draw({ ...VIEW, mode: "notice", expanded: false, items: [], compact: { service: null, word: "Cancelled. Nothing was sent.", tone: "grey", spinner: false, more: 0, full: true } });
    expect(notice.root.querySelector(".notch .job-icon")).toBeNull();
    expect(notice.text(".notch .word")).toEqual(["Cancelled. Nothing was sent."]);
  });

  it("steady amber: the pulse class is gone when the view says so", () => {
    const { root } = draw({ ...VIEW, pulse: false, expanded: false });
    expect(root.classList.contains("mode-needs-you")).toBe(true);
    expect(root.classList.contains("pulse")).toBe(false);
  });
});

describe("renderPill: the open list", () => {
  it("a row per job with its icon, title, detail, its button and its ×", () => {
    const { root, text } = draw(VIEW);
    expect(text(".row .title")).toEqual(["post the summary to #bugs", "file this bug"]);
    expect(text(".row .detail")).toEqual(["Needs your OK — sendMessage", "Linear said no."]);
    expect([...root.querySelectorAll(".row > .job-icon")].map((icon) => icon.getAttribute("data-service"))).toEqual(["slack", "linear"]);
    const buttons = (row: number): string[] =>
      [...(root.querySelectorAll(".row")[row]?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label") ?? b.textContent ?? "");
    expect(buttons(0)).toEqual(["Review…", "Cancel"]);
    expect(buttons(1)).toEqual(["Open", "Dismiss"]);
    // The × is a ×, named for what it does.
    expect(text(".row .x")).toEqual(["×", "×"]);
  });

  it("a running row has no button: its spinner, and the × that cancels it", () => {
    const { root, calls, click } = draw({
      ...VIEW,
      items: [{ id: "r", title: "summarize", state: "running", detail: "Working…", actions: ["cancel"], service: "app" }],
    });
    expect(root.querySelector(".row .row-actions .spinner")).not.toBeNull();
    expect(root.querySelector(".row .action")).toBeNull();
    click(".row .x");
    expect(calls).toEqual(["action:r:cancel"]);
  });

  it("NO BUTTON SAYS APPROVE, SEND OR YES: the labels are fixed, and none of them is a decision", () => {
    expect(ACTION_LABEL).toEqual({ review: "Review…", resume: "Resume", start: "Start", open: "Open", cancel: "Cancel", dismiss: "Dismiss" });
    const { root } = draw({ ...VIEW, dismissAll: true });
    expect(root.querySelector(".dismiss-all")).not.toBeNull();
    // The list's buttons. The notch itself is a button too, but its words are the job's status
    // ("Needs your OK"), fixed in core, and it only opens or closes the list.
    expect(root.querySelector(".notch")?.getAttribute("aria-expanded")).toBe("true");
    const words = [...root.querySelectorAll(".list button")].map((button) =>
      `${button.textContent ?? ""} ${button.getAttribute("aria-label") ?? ""}`.toLowerCase(),
    );
    for (const word of words) {
      expect(word).not.toMatch(/approve|send|yes|confirm|ok\b/);
    }
  });

  it("a click sends the job's id and that row's action, and nothing else", () => {
    const { calls, click } = draw(VIEW);
    click(".action-review");
    click(".x.action-cancel");
    click(".action-open");
    click(".x.action-dismiss");
    expect(calls).toEqual(["action:job1:review", "action:job1:cancel", "action:job2:open", "action:job2:dismiss"]);
  });

  // RE-JUSTIFIED AT M39d. Was "the notch itself toggles the list" (M23), which asserted
  // expand:false on a click of an open notch. Hover now opens the list, so the click that follows
  // a hover would have closed it: an open notch's click must send NOTHING, which the old toggle
  // fails.
  it("the notch's click only opens the list, never closes it; the bell toggles the chime", () => {
    const open = draw(VIEW);
    open.click(".notch");
    open.click(".mute");
    expect(open.calls).toEqual(["mute:true"]);

    const closedAndMuted = draw({ ...VIEW, expanded: false, muted: true });
    closedAndMuted.click(".notch");
    expect(closedAndMuted.calls).toEqual(["expand:true"]);

    const muted = draw({ ...VIEW, muted: true });
    expect(muted.root.querySelector(".mute")?.getAttribute("aria-label")).toBe("Chime off");
    expect(muted.root.querySelector(".mute")?.getAttribute("aria-pressed")).toBe("true");
    muted.click(".mute");
    expect(muted.calls).toEqual(["mute:false"]);
  });

  it("TEXT IS TEXT: markup in an instruction, a result or the notch's word is shown, never parsed", () => {
    const hostile = '<img src=x onerror="window.pwned = 1"><a href="https://evil.example">click</a>';
    const { root, text } = draw({
      ...VIEW,
      compact: { ...VIEW.compact!, service: null, word: hostile },
      items: [{ id: "job1", title: hostile, state: "failed", detail: hostile, actions: ["dismiss"], service: "app" }],
      notice: hostile,
    });
    // The only images are the app's own logos.
    expect([...root.querySelectorAll("img")].every((img) => img.classList.contains("service-logo"))).toBe(true);
    expect(root.querySelector("a")).toBeNull();
    expect(text(".row .title")).toEqual([hostile]);
    expect(text(".row .detail")).toEqual([hostile]);
    expect(text(".notice")).toEqual([hostile]);
    expect(text(".notch .word")).toEqual([hostile]);
  });

  it("a button's words never come from the view: an item cannot rename its own action", () => {
    const { root } = draw({
      ...VIEW,
      items: [{ id: "job1", title: "Approve and send now", state: "needs-you", detail: "Click to approve", actions: ["review"], service: "app" }],
    });
    expect([...root.querySelectorAll(".row button")].map((b) => b.textContent)).toEqual(["Review…"]);
  });

  it("redrawing replaces what was there instead of adding to it", () => {
    const root = document.createElement("div");
    const handlers = { onAction: () => undefined, onExpand: () => undefined, onMute: () => undefined, onDismissAll: () => undefined };
    renderPill(root, VIEW, handlers);
    renderPill(root, { ...VIEW, items: VIEW.items.slice(0, 1) }, handlers);
    expect(root.querySelectorAll(".row").length).toBe(1);
    expect(root.querySelectorAll(".notch").length).toBe(1);
  });

  it("'Clear all' (M27's Dismiss all): at the top-left of the list's header, only when main offers it, and its click carries nothing", () => {
    const plain = draw(VIEW);
    expect(plain.root.querySelector(".dismiss-all")).toBeNull();
    expect(plain.text(".list > .header .heading")).toEqual(["Background jobs"]);
    const offered = draw({ ...VIEW, dismissAll: true });
    expect(DISMISS_ALL_LABEL).toBe("Clear all");
    // The header's FIRST thing, the bell after it, and the header is the list's first child.
    const header = offered.root.querySelector(".list > .header");
    expect(header?.firstElementChild?.className).toBe("dismiss-all");
    expect(header?.lastElementChild?.className).toBe("mute");
    expect(offered.root.querySelector(".list")?.firstElementChild?.className).toBe("header");
    expect(offered.root.querySelectorAll(".row .dismiss-all")).toHaveLength(0);
    offered.click(".dismiss-all");
    expect(offered.calls).toEqual(["dismiss-all"]);
    // Never on a closed list, whatever the view says.
    expect(draw({ ...VIEW, expanded: false, dismissAll: true }).root.querySelector(".dismiss-all")).toBeNull();
  });

  // jsdom does no layout, so it cannot say whether the button stays on screen when the list
  // scrolls — scripts/pill-dismiss-all-recon.cjs measures that in a real window. What jsdom CAN
  // do is apply pill.html's own stylesheet: this pins the two properties that recon showed are
  // load-bearing, so dropping either fails `npm test`, not only a script someone has to run.
  it("the header holding Clear all and the bell is PINNED and OPAQUE (pill.html's own stylesheet)", () => {
    const html = readFileSync("src/renderer/pill.html", "utf8");
    const sheet = document.createElement("style");
    sheet.textContent = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
    document.head.append(sheet);
    try {
      const { root } = draw({ ...VIEW, dismissAll: true });
      const header = root.querySelector(".list > .header") as HTMLElement;
      expect(header.querySelector(".dismiss-all")).not.toBeNull();
      const style = getComputedStyle(header);
      expect(style.position).toBe("sticky");
      expect(style.top).toBe("-8px");
      const rule = /\n\s*\.header \{([^}]*)\}/.exec(sheet.textContent)?.[1] ?? "";
      expect(rule).toMatch(/\bbackground: var\(--surface-solid\);/);
    } finally {
      sheet.remove();
    }
  });

  it("--surface-solid, the pinned header's colour, is opaque in light AND dark (theme.css)", () => {
    const theme = readFileSync("src/renderer/theme.css", "utf8");
    const values = [...theme.matchAll(/--surface-solid:\s*([^;]+);/g)].map((match) => match[1]?.trim());
    expect(values).toHaveLength(2);
    for (const value of values) expect(value).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it("shows a notice when there is one, and nothing when there is not", () => {
    expect(draw({ ...VIEW, notice: "Finish what's open in the bar first, then resume this." }).text(".notice")).toEqual([
      "Finish what's open in the bar first, then resume this.",
    ]);
    expect(draw({ ...VIEW, notice: null }).root.querySelector(".notice")).toBeNull();
    expect(draw(VIEW).root.querySelector(".notice")).toBeNull();
  });
});

describe("measurePill", () => {
  it("is null when the list is not open — there is nothing to size the window to", () => {
    expect(measurePill(draw({ ...VIEW, expanded: false }).root)).toBeNull();
    expect(measurePill(draw({ ...VIEW, mode: "hidden", compact: null, items: [], expanded: false }).root)).toBeNull();
  });

  it("is the list's full content height plus the compact notch and the gap", () => {
    const { root } = draw(VIEW);
    const list = root.querySelector(".list") as HTMLElement;
    // jsdom does no layout, so the three numbers a browser would supply are supplied here.
    Object.defineProperty(list, "scrollHeight", { value: 201.2 });
    Object.defineProperty(list, "offsetHeight", { value: 120 });
    Object.defineProperty(list, "clientHeight", { value: 118 });
    // content 201.2 + border 2 + gap 6 + notch 34, rounded UP so nothing is cut by a fraction.
    expect(measurePill(root)).toBe(244);
  });

  it("reports the height only when main does not have it yet", () => {
    const reports: number[] = [];
    const { root } = draw(VIEW);
    const list = root.querySelector(".list") as HTMLElement;
    Object.defineProperty(list, "scrollHeight", { value: 200 });
    reportMeasurements(root, VIEW, { contentHeight: (h) => void reports.push(h) });
    reportMeasurements(root, { ...VIEW, contentHeight: reports[0] ?? 0 }, { contentHeight: (h) => void reports.push(h) });
    expect(reports).toHaveLength(1);
  });

  it("a detail is drawn as ONE element holding the whole message — nothing is truncated by the page", () => {
    const long = "Could not confirm the message to #fun. It may have been sent. Check Slack before trying again.";
    const { text } = draw({ ...VIEW, items: [{ id: "j", title: "t", state: "failed", detail: long, actions: ["dismiss"], service: "slack" }] });
    expect(text(".row .detail")).toEqual([long]);
  });
});

// A stand-in for an <audio> element: never a real one, so no test in this repo makes a sound.
function fakeAudio() {
  const made: { url: string; played: number; paused: number; element: HTMLAudioElement }[] = [];
  const create = (url: string): HTMLAudioElement => {
    const record = { url, played: 0, paused: 0, element: null as unknown as HTMLAudioElement };
    const element = {
      onended: null as (() => void) | null,
      onerror: null as (() => void) | null,
      play: (): Promise<void> => {
        record.played += 1;
        return Promise.resolve();
      },
      pause: (): void => {
        record.paused += 1;
      },
    };
    record.element = element as unknown as HTMLAudioElement;
    made.push(record);
    return record.element;
  };
  return { made, create };
}

describe("ChimePlayer", () => {
  it("plays the bundled file on an element of its own", () => {
    const audio = fakeAudio();
    new ChimePlayer("needs-you.wav", audio.create).play();
    expect(audio.made.map((entry) => [entry.url, entry.played])).toEqual([["needs-you.wav", 1]]);
  });

  it("does not stack: a second request while one is playing starts nothing", () => {
    const audio = fakeAudio();
    const player = new ChimePlayer("needs-you.wav", audio.create);
    player.play();
    player.play();
    expect(audio.made.length).toBe(1);
  });

  it("plays again once the last one ended", () => {
    const audio = fakeAudio();
    const player = new ChimePlayer("needs-you.wav", audio.create);
    player.play();
    (audio.made[0]?.element as unknown as { onended: () => void }).onended();
    player.play();
    expect(audio.made.length).toBe(2);
  });

  it("stop() cuts it off, and is safe with nothing playing", () => {
    const audio = fakeAudio();
    const player = new ChimePlayer("needs-you.wav", audio.create);
    player.stop();
    player.play();
    player.stop();
    expect(audio.made[0]?.paused).toBe(1);
    player.play(); // and it can play again afterwards
    expect(audio.made.length).toBe(2);
  });

  it("a play() the browser refuses is forgotten, not left blocking the next one", async () => {
    const made: number[] = [];
    const player = new ChimePlayer("needs-you.wav", () => {
      made.push(1);
      return {
        onended: null,
        onerror: null,
        play: () => Promise.reject(new Error("NotAllowedError")),
        pause: () => undefined,
      } as unknown as HTMLAudioElement;
    });
    player.play();
    await new Promise((resolve) => setTimeout(resolve, 0));
    player.play();
    expect(made.length).toBe(2);
  });
});
