// M45c: "Do it" in a page (core/browser/CdpTaskHands.ts), on the fake tab: the local test site's own pages, with the
// in-page functions run as shipped. What is asserted is what reached the PAGE (a box ticked, a form sent, a click on
// something else), not only what the hands answered. scripts/web-act-check.ts runs the same hands in a real Chrome.
import { describe, expect, it } from "vitest";
import { CdpTaskHands } from "../../src/core/browser/CdpTaskHands.ts";
import type { Keyboard } from "../../src/core/task/keyboard.ts";
import type { KeyMeant } from "../../src/core/task/keyRisk.ts";
import { parseKeys, type KeyCombo } from "../../src/core/task/keys.ts";
import type { ActOutcome, ActRequest, KeysOutcome } from "../../src/core/task/act.ts";
import type { TaskControl } from "../../src/core/task/types.ts";
import type { NativeRect } from "../../src/core/types.ts";
import { stopDownloads } from "../../src/core/web/downloads.ts";
import { PageWatch } from "../../src/core/web/watch.ts";
import { FakeTab } from "../fakes/webAct.ts";
import type { CaptureName } from "../fakes/web.ts";

const PRESS: ActRequest = { action: "invoke" };
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const YES = (): Promise<boolean> => Promise.resolve(true);
const NO = (): Promise<boolean> => Promise.resolve(false);

// One run in one tab: the watch, the stopped downloads and the hands, as a task has them.
async function run<T>(tab: FakeTab, work: (hands: CdpTaskHands) => Promise<T>, inFront = YES, pageRect: NativeRect | null = null): Promise<T> {
  const watch = await PageWatch.start(tab);
  let clock = 0;
  return await work(
    new CdpTaskHands({
      cdp: tab, watch, downloads: await stopDownloads(tab), inFront,
      pageRect: async () => {
        await sleep(1);
        return pageRect;
      },
      sleep: async (ms) => {
        clock += ms;
        await sleep(1);
      },
      now: () => clock,
    }),
  );
}

function act(tab: FakeTab, control: TaskControl, request: ActRequest, inFront = YES): Promise<ActOutcome> {
  const window = tab.window();
  return run(tab, (hands) => hands.act(window, control, request), inFront);
}
function onPage(name: CaptureName, control: string): { tab: FakeTab; control: TaskControl } {
  const tab = new FakeTab(name);
  return { tab, control: tab.control(control) };
}
function type(tab: FakeTab, text: string, inFront = YES): Promise<KeysOutcome> {
  const window = tab.window();
  return run(tab, (hands) => hands.typeText(window, text), inFront);
}
// As after her yes to a question that couldn't say where the keyboard was, unless `meant` says otherwise.
const SHE_SAID_YES: KeyMeant = { confirmed: true, keyboard: null };
function press(tab: FakeTab, keys: string, inFront = YES, meant = SHE_SAID_YES): Promise<KeysOutcome> {
  const window = tab.window();
  return run(tab, (hands) => hands.pressKeys(window, parseKeys(keys) as KeyCombo, meant), inFront);
}

describe("pressing", () => {
  it("clicks the centre of the control's own box, once, and the page hears it", async () => {
    const { tab, control } = onPage("widgets", "Options");
    const { x, y, width, height } = tab.boxOf(tab.element("[aria-expanded]"));
    expect(await act(tab, control, { action: "expand", open: true })).toBe("ok");
    expect((tab.element("#menu") as unknown as { hidden: boolean }).hidden).toBe(false);
    expect(tab.inputs()).toEqual(["dispatchMouseEvent:mouseMoved", "dispatchMouseEvent:mousePressed", "dispatchMouseEvent:mouseReleased"]);
    expect(tab.sent.find(({ params }) => params["type"] === "mousePressed")!.params).toMatchObject({
      x: Math.round(x + width / 2), y: Math.round(y + height / 2), button: "left", clickCount: 1,
    });
  });

  it("leaves a menu alone when it is already as asked: a click would undo it", async () => {
    const { tab, control } = onPage("widgets", "Options");
    tab.ax(tab.element("[aria-expanded]")).properties = [{ name: "expanded", value: { value: true } }];
    expect(await act(tab, control, { action: "expand", open: true })).toBe("ok");
    expect(tab.clicks()).toBe(0);
    expect(await act(tab, control, { action: "expand", open: false })).toBe("ok");
    expect(tab.clicks()).toBe(1);
  });

  it("sends a form she confirmed, once", async () => {
    const { tab, control } = onPage("form", "Send it");
    expect(control.web!.submits).toBe(true);
    expect(await act(tab, control, PRESS)).toBe("ok");
    expect(tab.sends).toBe(1);
  });

  it("F7: says it was sent just before the press, and never when nothing was", async () => {
    const { tab, control } = onPage("form", "Send it");
    const seen: number[] = [];
    const told = (on: FakeTab, of: TaskControl) => run(on, (hands) => hands.act(on.window(), of, PRESS, () => void seen.push(on.clicks())));
    expect(await told(tab, control)).toBe("ok");
    expect(seen).toEqual([0]);
    const refused = onPage("form", "Send it");
    refused.tab.goElsewhere();
    expect(await told(refused.tab, refused.control)).toBe("page-changed");
    expect(seen).toEqual([0]);
  });

  // M45 R2: the box is taken off the screen first, and what the page does meanwhile is still seen.
  it("waits for the box to go before it presses, and checks the page after that", async () => {
    const { tab, control } = onPage("form", "Send it");
    const order: string[] = [];
    const waits = async (): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      order.push(`gone, ${tab.clicks()} clicks`);
    };
    expect(await run(tab, (hands) => hands.act(tab.window(), control, PRESS, waits))).toBe("ok");
    expect(order).toEqual(["gone, 0 clicks"]);
    expect(tab.clicks()).toBe(1);
    const late = onPage("form", "Send it");
    const moves = async (): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      late.tab.goElsewhere();
    };
    expect(await run(late.tab, (hands) => hands.act(late.tab.window(), late.control, PRESS, moves))).not.toBe("ok");
    expect(late.tab.clicks()).toBe(0);
  });

  it("scrolls to a control out of view, and looks under the point in the PAGE's coordinates", async () => {
    const { tab, control } = onPage("acts", "Far down");
    expect(control.web!.outOfView).toBe("below");
    expect(await act(tab, control, PRESS)).toBe("ok");
    expect(tab.element("#log").textContent).toBe(" far");
    const asked = tab.sent.find(({ method }) => method === "DOM.getNodeForLocation")!.params["y"] as number;
    const pressed = tab.sent.find(({ params }) => params["type"] === "mousePressed")!.params["y"] as number;
    expect(asked).toBeGreaterThan(2000);
    expect(pressed).toBeLessThan(820);
  });

  it("presses the largest line of a link that runs over several", async () => {
    const { tab, control } = onPage("acts", "Read all of it, every line");
    const link = tab.element("#read");
    const { x, y } = tab.boxOf(link);
    tab.place(link, { x, y, width: 20, height: 10 }, { x, y: y + 12, width: 60, height: 10 }, { x, y: y + 24, width: 5, height: 10 });
    expect(await act(tab, control, PRESS)).toBe("ok");
    expect(tab.sent.find(({ params }) => params["type"] === "mousePressed")!.params).toMatchObject({
      x: Math.round(x + 30), y: Math.round(y + 17),
    });
  });

  it("ticks a box that has no size through its label, and one behind its label's switch", async () => {
    const sizeless = onPage("acts", "Email me offers");
    expect(await act(sizeless.tab, sizeless.control, { action: "toggle" })).toBe("ok");
    expect(sizeless.tab.element("#offers").checked).toBe(true);
    const behind = onPage("acts", "Dark mode");
    expect(await act(behind.tab, behind.control, { action: "toggle" })).toBe("ok");
    expect(behind.tab.element("#dark").checked).toBe(true);
  });

  it("gives up on one with no size and no label", async () => {
    const { tab, control } = onPage("acts", "Email me offers");
    tab.element("#offers").closest("label")!.setAttribute("for", "dark");
    expect(await act(tab, control, { action: "toggle" })).toBe("none");
    expect(tab.clicks()).toBe(0);
  });

  it("reads a form whose fields are named after the page's own functions", async () => {
    const { tab, control } = onPage("acts", "Keep typing");
    expect(await act(tab, control, PRESS)).toBe("ok");
    expect(tab.element("#log").textContent).toBe(" keep");
  });
});

describe("a press that would land on something else is never sent", () => {
  it("the control is covered", async () => {
    const { tab, control } = onPage("overlay", "Show the answer");
    expect(await act(tab, control, PRESS)).toBe("covered");
    expect(tab.clicks()).toBe(0);
    expect(tab.element("#answer").textContent).toBe("");
  });

  it("another site's frame lies over it", async () => {
    const { tab, control } = onPage("form", "Preview");
    tab.frameOnTop = true;
    expect(await act(tab, control, PRESS)).toBe("covered");
    expect(tab.clicks()).toBe(0);
  });

  it("another control sits in the middle of it", async () => {
    const { tab, control } = onPage("acts", "Open the card");
    expect(await act(tab, control, PRESS)).toBe("covered");
    expect(tab.clicks()).toBe(0);
  });

  it("something opens over it as the pointer arrives: what is under the point is asked after the move", async () => {
    const { tab, control } = onPage("acts", "Opens on hover");
    const button = tab.element("#hover");
    tab.before.set("Input.dispatchMouseEvent", () => tab.place(tab.element("#hover-cover"), tab.boxOf(button)));
    expect(await act(tab, control, PRESS)).toBe("covered");
    expect(tab.clicks()).toBe(0);
  });

  it("it never stops moving", async () => {
    const { tab, control } = onPage("acts", "Running");
    const button = tab.element("#running");
    const { x, ...box } = tab.boxOf(button);
    let step = 0;
    const move = (): void => {
      step += 1;
      tab.place(button, { x: x + (step % 2) * 40, ...box });
      queueMicrotask(() => tab.before.set("Page.getLayoutMetrics", move));
    };
    tab.before.set("Page.getLayoutMetrics", move);
    expect(await act(tab, control, PRESS)).toBe("moving");
    expect(tab.clicks()).toBe(0);
  });

  it("it moved and then stopped: pressed where it stopped", async () => {
    const { tab, control } = onPage("acts", "Running");
    const button = tab.element("#running");
    const { x, ...box } = tab.boxOf(button);
    let reads = 0;
    const move = (): void => {
      reads += 1;
      if (reads === 2) tab.place(button, { x: x + 200, ...box });
      if (reads < 2) queueMicrotask(() => tab.before.set("Page.getLayoutMetrics", move));
    };
    tab.before.set("Page.getLayoutMetrics", move);
    expect(await act(tab, control, PRESS)).toBe("ok");
    expect(tab.sent.find(({ params }) => params["type"] === "mousePressed")!.params["x"]).toBe(Math.round(x + 200 + box.width / 2));
  });
});

describe("the same control, or nothing", () => {
  const changes: [string, ActOutcome, (tab: FakeTab) => void][] = [
    ["the page went elsewhere", "page-changed", (tab) => tab.goElsewhere()],
    ["its name changed", "none", (tab) => (tab.ax(tab.element("#preview")).name = { value: "Delete everything" })],
    ["its role changed", "none", (tab) => (tab.ax(tab.element("#preview")).role = { value: "link" })],
    ["it is greyed out now", "disabled", (tab) => (tab.ax(tab.element("#preview")).properties = [{ name: "disabled", value: { value: true } }])],
    ["it has gone from the tree", "none", (tab) => (tab.ax(tab.element("#preview")).ignored = true)],
  ];
  it.each(changes)("%s: %s", async (_, outcome, change) => {
    const { tab, control } = onPage("form", "Preview");
    const window = tab.window();
    change(tab);
    expect(await run(tab, (hands) => hands.act(window, control, PRESS))).toBe(outcome);
    expect(tab.inputs()).toEqual([]);
  });

  it("the browser refuses a command about it: none; one about anything else fails: nothing was sent", async () => {
    const gone = onPage("form", "Preview");
    gone.tab.failing.set("DOM.getContentQuads", "rejected");
    expect(await act(gone.tab, gone.control, PRESS)).toBe("none");
    const broken = onPage("form", "Preview");
    broken.tab.failing.set("DOM.getNodeForLocation", "closed");
    expect(await act(broken.tab, broken.control, PRESS)).toBe("failed");
    expect(broken.tab.clicks()).toBe(0);
  });

  it("a control or a window that is not a page's is not acted on", async () => {
    const { tab, control } = onPage("form", "Preview");
    const window = tab.window();
    const plain = { ...control };
    delete plain.web;
    const desktop = { ...window };
    delete desktop.web;
    expect(await run(tab, (hands) => hands.act(window, plain, PRESS))).toBe("failed");
    expect(await run(tab, (hands) => hands.act(desktop, control, PRESS))).toBe("failed");
    expect(await run(tab, (hands) => hands.typeText(desktop, "x"))).toBe("failed");
    expect(await run(tab, (hands) => hands.pressKeys(desktop, parseKeys("Tab") as KeyCombo, SHE_SAID_YES))).toBe("failed");
    expect(tab.inputs()).toEqual([]);
  });
});

describe("no more than was confirmed", () => {
  it("a plain button that joined a form after the read is not pressed", async () => {
    const { tab, control } = onPage("acts", "Joins the form");
    expect(control.web!.submits).toBe(false);
    tab.element("#clobber").append(tab.element("#joins"));
    expect(await act(tab, control, PRESS)).toBe("unconfirmed");
    expect(tab.clicks() + tab.sends).toBe(0);
  });

  it("it joins the form at the last moment, after it was found: the hit test sees it", async () => {
    const { tab, control } = onPage("acts", "Joins the form");
    tab.before.set("Input.dispatchMouseEvent", () => tab.element("#joins").setAttribute("form", "clobber"));
    expect(await act(tab, control, PRESS)).toBe("unconfirmed");
    expect(tab.sends).toBe(0);
  });

  it("it has become a download, or is called something risky now", async () => {
    const link = onPage("links", "Go to the widgets page");
    link.tab.element('a[href="/widgets.html"]').setAttribute("download", "");
    expect(await act(link.tab, link.control, PRESS)).toBe("unconfirmed");
    const button = onPage("form", "Preview");
    button.tab.element("#preview").setAttribute("name", "delete-account");
    expect(await act(button.tab, button.control, PRESS)).toBe("unconfirmed");
  });
});

describe("not asked about, so it must still be that (F3, F4)", () => {
  const SEARCH: ActRequest = PRESS;

  it("a search is sent; one that has become something else is not", async () => {
    const search = onPage("search", "Search");
    expect(search.control.web!.searches).toBe(true);
    expect(await act(search.tab, search.control, SEARCH)).toBe("ok");
    expect(search.tab.sends).toBe(1);
    const changes: ((tab: FakeTab) => void)[] = [
      (tab) => tab.element("form").setAttribute("method", "post"),
      (tab) => tab.element("form button").setAttribute("formmethod", "POST"),
      (tab) => tab.element("form button").setAttribute("formaction", "/order"),
      (tab) => tab.element("#q").setAttribute("type", "password"),
      (tab) => tab.element("form button").setAttribute("id", "place-order"),
      (tab) => tab.element("form p, form label").setAttribute("contenteditable", "true"),
      // More controls than are looked at.
      (tab) => {
        const box = tab.element("#q") as unknown as { cloneNode(): { setAttribute(name: string, value: string): void }; after(node: unknown): void };
        for (let i = 0; i < 200; i += 1) {
          const hidden = box.cloneNode();
          hidden.setAttribute("type", "hidden");
          box.after(hidden);
        }
      },
      // A field called "method" answers for the form in a browser; jsdom has to be told to.
      (tab) => {
        tab.element("form").setAttribute("method", "post");
        Object.defineProperty(tab.element("form"), "method", { value: "get" });
      },
    ];
    for (const [at, change] of changes.entries()) {
      const { tab, control } = onPage("search", "Search");
      change(tab);
      expect(await act(tab, control, SEARCH), String(at)).toBe("unconfirmed");
      expect(tab.sends).toBe(0);
      // Changed only as the pointer arrives: the hit test's own look sees it.
      const late = onPage("search", "Search");
      late.tab.before.set("Input.dispatchMouseEvent", () => change(late.tab));
      expect(await act(late.tab, late.control, SEARCH), `late ${at}`).toBe("unconfirmed");
      expect(late.tab.sends).toBe(0);
    }
  });

  it("asked about, it is sent as approved", async () => {
    const { tab, control } = onPage("form", "Send it");
    expect(control.web!.searches).toBe(false);
    expect(await act(tab, control, PRESS)).toBe("ok");
    expect(tab.sends).toBe(1);
  });

  it("a tick in a form is made; one that acts by itself now, or has left the form, is not", async () => {
    const risky = (tab: FakeTab): TaskControl => ({ ...tab.control("Send me the newsletter") });
    const ok = new FakeTab("form");
    expect(risky(ok).web!.waits).toBe(true);
    expect(await act(ok, risky(ok), { action: "toggle" })).toBe("ok");
    expect(ok.element("[name=news]").checked).toBe(true);
    // Its name is harmless, so only a risky one shows the difference: the page's name for it is read as it is now.
    for (const change of [
      (tab: FakeTab) => tab.element("form").setAttribute("onchange", "send()"),
      (tab: FakeTab) => tab.element("[name=news]").setAttribute("onclick", "send()"),
      (tab: FakeTab) => tab.element("body").append(tab.element("[name=news]").closest("label")!),
    ]) {
      const tab = new FakeTab("form");
      const control = risky(tab);
      tab.element("[name=news]").setAttribute("id", "agree");
      change(tab);
      expect(await act(tab, control, { action: "toggle" })).toBe("unconfirmed");
      expect(tab.element("[name=news]").checked).toBe(false);
    }
  });
});

describe("her window", () => {
  it("is asked about before a press, and no press follows a no or a failure to say", async () => {
    for (const inFront of [NO, () => Promise.reject(new Error("the host did not answer"))]) {
      const { tab, control } = onPage("form", "Preview");
      expect(await act(tab, control, PRESS, inFront)).toBe("not-front");
      expect(tab.clicks()).toBe(0);
    }
  });

  it("holds for text, options, typing and keys too", async () => {
    const tab = new FakeTab("form");
    expect(await act(tab, tab.control("Your name"), { action: "value", text: "x" }, NO)).toBe("not-front");
    expect(await act(tab, tab.control("A bug"), { action: "select" }, NO)).toBe("not-front");
    tab.element("#name").focus();
    expect(await type(tab, "x", NO)).toBe("not-front");
    expect(await press(tab, "Enter", NO)).toBe("not-front");
    expect([tab.element("#name").value, tab.element("#topic").value, tab.sends]).toEqual(["", "", 0]);
  });

  it("with another tab showing in it, nothing here is acted on", async () => {
    const tab = new FakeTab("form");
    tab.element("#name").focus();
    Object.defineProperty(tab.document, "visibilityState", { value: "hidden" });
    expect(await act(tab, tab.control("Preview"), PRESS)).toBe("not-front");
    expect(await act(tab, tab.control("Your name"), { action: "value", text: "x" })).toBe("not-front");
    expect(await act(tab, tab.control("A bug"), { action: "select" })).toBe("not-front");
    expect(await type(tab, "x")).toBe("not-front");
    expect(await press(tab, "Enter")).toBe("not-front");
    expect([tab.element("#name").value, tab.element("#topic").value, tab.clicks(), tab.sends]).toEqual(["", "", 0, 0]);
  });
});

describe("text", () => {
  async function set(name: string, text: string, page: CaptureName = "form"): Promise<[ActOutcome, FakeTab]> {
    const { tab, control } = onPage(page, name);
    return [await act(tab, control, { action: "value", text }), tab];
  }

  it("replaces what is there", async () => {
    const { tab, control } = onPage("form", "Your name");
    tab.element("#name").value = "Someone else";
    expect(await act(tab, control, { action: "value", text: "Test name" })).toBe("ok");
    expect(tab.element("#name").value).toBe("Test name");
  });

  it("clears a field, and keeps the lines of a box that has them", async () => {
    const [cleared, notes] = await set("Notes", "", "acts");
    expect([cleared, notes.element("#notes").value]).toEqual(["ok", ""]);
    const [lines, box] = await set("Notes", "one\ntwo", "acts");
    expect([lines, box.element("#notes").value]).toEqual(["ok", "one\ntwo"]);
  });

  it("a line break in a one-line field sends nothing", async () => {
    const [outcome, tab] = await set("Your name", "Test\nname");
    expect([outcome, tab.element("#name").value, tab.sends]).toEqual(["ok", "Test name", 0]);
  });

  it("an editable box", async () => {
    const [outcome, tab] = await set("Note", "A new note", "acts");
    expect([outcome, tab.element("#note").textContent]).toEqual(["ok", "A new note"]);
  });

  it("says so when the field kept something else", async () => {
    const [outcome, tab] = await set("Short code", "123456", "acts");
    expect([outcome, tab.element("#short").value]).toEqual(["different", "1234"]);
  });

  it("looks again once the field has the keyboard: one that turned into a password field gets nothing", async () => {
    const [outcome, tab] = await set("Trick field", "hello", "acts");
    expect([outcome, tab.element("#trick").value]).toEqual(["password", ""]);
    expect(tab.inputs()).toEqual([]);
  });

  it("a field that became read-only gets nothing", async () => {
    const readOnly = onPage("form", "Your name");
    readOnly.tab.element("#name").setAttribute("readonly", "");
    expect(await act(readOnly.tab, readOnly.control, { action: "value", text: "x" })).toBe("readonly");
    expect(readOnly.tab.element("#name").value).toBe("");
  });

  // Text goes to whatever has the keyboard, so the look at the field comes after everything that takes time.
  it("the page moves the keyboard while her window is being asked about: the other field gets nothing", async () => {
    const { tab, control } = onPage("fields", "Username");
    const moves = async (): Promise<boolean> => {
      tab.element("#pw").focus();
      return true;
    };
    const before = tab.element("#pw").value;
    expect(await act(tab, control, { action: "value", text: "x" }, moves)).toBe("no-focus");
    tab.element("#user").focus();
    expect(await type(tab, "x", moves)).toBe("password");
    tab.element("#user").focus();
    expect(await press(tab, "Backspace", moves)).toBe("password");
    expect([tab.element("#pw").value, tab.inputs()]).toEqual([before, []]);
  });

  it.each(["Password", "New password", "Code from your phone", "Card number", "Attach a file"])(
    "%s is refused by the page itself, whatever the read said",
    async (name) => {
      const tab = new FakeTab("fields");
      const found = tab.window().controls.find((control) => control.name.startsWith(name))!;
      const control = { ...found, web: { ...found.web!, field: null } };
      expect(found.web!.field).not.toBeNull();
      expect(await act(tab, control, { action: "value", text: "x" })).toBe(found.web!.field);
      expect(await act(tab, control, PRESS)).toBe(found.web!.field);
      expect(tab.inputs()).toEqual([]);
    },
  );
});

describe("an option", () => {
  it("is chosen through the page, never clicked, and the page is told", async () => {
    const { tab, control } = onPage("form", "A bug");
    const told: string[] = [];
    for (const event of ["input", "change"]) tab.element("#topic").addEventListener(event, () => told.push(event));
    expect(await act(tab, control, { action: "select" })).toBe("ok");
    expect([tab.element("#topic").value, told, tab.inputs()]).toEqual(["bug", ["input", "change"], []]);
  });

  it("is not chosen when its list is greyed out now", async () => {
    const { tab, control } = onPage("form", "A bug");
    tab.element("#topic").disabled = true;
    expect(await act(tab, control, { action: "select" })).toBe("disabled");
    expect(tab.element("#topic").value).toBe("");
  });
});

describe("where the keyboard is", () => {
  it("types into the field that has it, after what is there", async () => {
    const tab = new FakeTab("form");
    tab.element("#name").value = "Test";
    tab.element("#name").focus();
    expect(await type(tab, " name")).toBe("ok");
    expect(tab.element("#name").value).toBe("Test name");
  });

  it("nothing has it, or something that takes no text", async () => {
    const tab = new FakeTab("form");
    expect(await type(tab, "x")).toBe("no-focus");
    tab.element("#preview").focus();
    expect(await type(tab, "x")).toBe("no-focus");
    expect(tab.inputs()).toEqual([]);
  });

  it("the text did not arrive", async () => {
    const tab = new FakeTab("acts");
    tab.element("#short").value = "1234";
    tab.element("#short").focus();
    expect(await type(tab, "567")).toBe("different");
  });

  it.each([["#pw", "password"], ["#newpw", "password"], ["#otp", "code"], ["#cc", "card"]] as const)(
    "%s has it: no text, no Enter, only the keys that leave",
    async (field, kind) => {
      const tab = new FakeTab("fields");
      const before = tab.element(field).value;
      tab.element(field).focus();
      expect(await type(tab, "x")).toBe(kind);
      for (const key of ["Enter", "Space", "Backspace", "Ctrl+A", "Ctrl+C", "Ctrl+V"]) expect(await press(tab, key)).toBe(kind);
      expect([tab.inputs(), tab.sends, tab.element(field).value]).toEqual([[], 0, before]);
      for (const key of ["Tab", "Shift+Tab", "Escape"]) expect(await press(tab, key)).toBe("ok");
    },
  );

  it("another site's frame has it: nothing is typed or pressed", async () => {
    const tab = new FakeTab("frames");
    tab.element('iframe[title="Another site"]').focus();
    expect(await type(tab, "x")).toBe("another-site");
    expect(await press(tab, "Space")).toBe("another-site");
    expect(tab.inputs()).toEqual([]);
  });

  it("the page went elsewhere since it was read", async () => {
    const tab = new FakeTab("form");
    const window = tab.window();
    tab.element("#name").focus();
    tab.goElsewhere();
    expect(await run(tab, (hands) => hands.typeText(window, "x"))).toBe("page-changed");
    expect(await run(tab, (hands) => hands.pressKeys(window, parseKeys("Enter") as KeyCombo, SHE_SAID_YES))).toBe("page-changed");
    expect(tab.inputs()).toEqual([]);
  });

  it("Enter in a field sends its form: a key is a real one", async () => {
    const tab = new FakeTab("form");
    tab.element("#name").focus();
    expect(await press(tab, "Enter")).toBe("ok");
    expect(tab.inputs()).toEqual(["dispatchKeyEvent:keyDown", "dispatchKeyEvent:keyUp"]);
    expect(tab.sends).toBe(1);
  });

  it("a key that is not for a page is not sent", async () => {
    const tab = new FakeTab("form");
    for (const key of ["Alt", "Alt+F4", "Ctrl+W", "Ctrl+Q", "Ctrl+F"]) expect(await press(tab, key)).toBe("failed");
    expect(tab.inputs()).toEqual([]);
  });
});

// docs/keys-plan.md.
const SENDER = "form button:not([type])";
describe("a key that depends on where the keyboard is", () => {
  const NOT_ASKED: KeyMeant = { confirmed: false, keyboard: null };
  const at = (tab: FakeTab): Promise<Keyboard | null> => run(tab, (hands) => hands.keyboardAt(tab.window()));

  it("says where it is, by the page's own report, and sends nothing", async () => {
    const search = new FakeTab("search");
    expect(await at(search)).toBeNull();
    search.element("#q").focus();
    expect(await at(search)).toMatchObject({ kind: "INPUT", name: "Search for", does: "search", field: null });
    const form = new FakeTab("form");
    form.element("#name").focus();
    expect(await at(form)).toMatchObject({ does: "text" });
    form.element("#preview").focus();
    expect(await at(form)).toMatchObject({ kind: "BUTTON", name: "Preview", does: "press" });
    form.element(SENDER).focus();
    expect(await at(form)).toMatchObject({ does: "risky" });
    const fields = new FakeTab("fields");
    fields.element("#cc").focus();
    expect(await at(fields)).toMatchObject({ does: "other", field: "card" });
    expect([search, form, fields].flatMap((tab) => tab.inputs())).toEqual([]);
  });

  it("not asked about: Enter searches, and goes nowhere else", async () => {
    const search = new FakeTab("search");
    search.element("#q").focus();
    expect(await press(search, "Enter", YES, NOT_ASKED)).toBe("ok");
    expect(search.sends).toBe(1);
    for (const change of [
      (tab: FakeTab) => tab.element("form").setAttribute("method", "post"),
      (tab: FakeTab) => tab.element("form button").setAttribute("formaction", "/order"),
      (tab: FakeTab) => tab.element("form button").setAttribute("id", "place-order"),
    ]) {
      const tab = new FakeTab("search");
      tab.element("#q").focus();
      // Changed only as the last look begins: that look sees it.
      tab.before.set("Accessibility.getPartialAXTree", () => change(tab));
      expect(await press(tab, "Enter", YES, NOT_ASKED)).toBe("unconfirmed");
      expect([tab.sends, tab.inputs()]).toEqual([0, []]);
    }
    const form = new FakeTab("form");
    expect(await press(form, "Enter", YES, NOT_ASKED)).toBe("unconfirmed");
    form.element("#name").focus();
    expect(await press(form, "Enter", YES, NOT_ASKED)).toBe("unconfirmed");
    expect(await press(form, "Space", YES, NOT_ASKED)).toBe("ok");
    expect(await press(form, "Delete", YES, NOT_ASKED)).toBe("ok");
    expect(form.sends).toBe(0);
  });

  it("a file picker in the search's form: Enter searches, until it holds a file", async () => {
    for (const [holds, expected] of [[false, "ok"], [true, "unconfirmed"]] as const) {
      const tab = new FakeTab("search");
      tab.element("form").insertAdjacentHTML("afterbegin", '<input type="file" id="picture">');
      // jsdom, as a browser, lets no script put a file in: the list it reports is replaced.
      if (holds) Object.defineProperty(tab.element("#picture"), "files", { value: [{}] });
      tab.element("#q").focus();
      expect(await press(tab, "Enter", YES, NOT_ASKED)).toBe(expected);
      expect(tab.sends).toBe(holds ? 0 : 1);
    }
  });

  it("the page moves the keyboard during the look: not pressed", async () => {
    const tab = new FakeTab("search");
    tab.element("#q").focus();
    tab.before.set("Accessibility.getPartialAXTree", () => tab.element("form button").focus());
    expect(await press(tab, "Enter", YES, NOT_ASKED)).toBe("no-focus");
    expect(tab.inputs()).toEqual([]);
  });

  it("her yes was for one place", async () => {
    const tab = new FakeTab("form");
    tab.element(SENDER).focus();
    const seen = await at(tab);
    expect(await press(tab, "Enter", YES, { confirmed: true, keyboard: { ...seen!, name: "Something else" } })).toBe("unconfirmed");
    tab.element("#preview").focus();
    expect(await press(tab, "Enter", YES, { confirmed: true, keyboard: seen })).toBe("unconfirmed");
    expect(tab.inputs()).toEqual([]);
    tab.element(SENDER).focus();
    expect(await press(tab, "Enter", YES, { confirmed: true, keyboard: seen })).toBe("ok");
  });

  it("pastes only where text goes", async () => {
    const tab = new FakeTab("form");
    expect(await press(tab, "Ctrl+V")).toBe("no-focus");
    tab.element("#preview").focus();
    expect(await press(tab, "Ctrl+V")).toBe("no-focus");
    expect(tab.inputs()).toEqual([]);
    tab.element("#name").focus();
    expect(await press(tab, "Ctrl+V")).toBe("ok");
    expect(tab.inputs()).toEqual(["dispatchKeyEvent:rawKeyDown", "dispatchKeyEvent:keyUp"]);
  });
});

describe("the page asks something", () => {
  it("ends the act at once, and nothing is sent after she answers it", async () => {
    const tab = new FakeTab("dialogs");
    const window = tab.window();
    await run(tab, async (hands) => {
      expect(await hands.act(window, tab.control("Show a message"), PRESS)).toBe("asked");
      const sent = tab.sent.length;
      tab.answer();
      expect(await hands.act(window, tab.control("Ask me"), PRESS)).toBe("asked");
      expect(await hands.typeText(window, "x")).toBe("asked");
      expect(await hands.pressKeys(window, parseKeys("Enter") as KeyCombo, SHE_SAID_YES)).toBe("asked");
      expect(tab.sent).toHaveLength(sent);
    });
    expect(tab.element("#said").textContent).toBe("");
    expect(tab.sent.some(({ method }) => method === "Page.handleJavaScriptDialog")).toBe(false);
  });

  it("before the press was sent: it is not sent, then or later", async () => {
    const { tab, control } = onPage("form", "Send it");
    const window = tab.window();
    tab.before.set("DOM.getNodeForLocation", () => tab.ask("alert"));
    await run(tab, async (hands) => {
      expect(await hands.act(window, control, PRESS)).toBe("asked");
      tab.answer();
      await sleep(20);
    });
    expect([tab.clicks(), tab.sends]).toEqual([0, 0]);
  });

  it("while the page settles after the act", async () => {
    const { tab, control } = onPage("form", "Preview");
    const window = tab.window();
    tab.element("#preview").addEventListener("click", () => setTimeout(() => tab.ask("confirm"), 4));
    await run(tab, async (hands) => {
      expect(await hands.act(window, control, PRESS)).toBe("asked");
      tab.answer();
    });
  });
});

describe("after something was sent", () => {
  it("a lost answer is 'late', never 'not done': it may have landed", async () => {
    const { tab, control } = onPage("form", "Send it");
    // The move and the press are answered; the release is not.
    tab.element("#contact").addEventListener("submit", () => undefined);
    tab.before.set("DOM.getNodeForLocation", () => tab.failing.set("Input.dispatchMouseEvent", "timeout"));
    expect(await act(tab, control, PRESS)).toBe("late");
  });

  it("and for a key or typed text, 'partial'", async () => {
    const tab = new FakeTab("form");
    tab.element("#name").focus();
    tab.failing.set("Input.dispatchKeyEvent", "timeout");
    expect(await press(tab, "Enter")).toBe("partial");
    tab.failing.set("Input.insertText", "closed");
    expect(await type(tab, "x")).toBe("partial");
  });

  it("waits for the page it led to", async () => {
    const { tab, control } = onPage("links", "Go to the widgets page");
    let loaded = false;
    tab.element('a[href="/widgets.html"]').addEventListener("click", (event) => {
      event.preventDefault();
      tab.load("started");
      setTimeout(() => {
        tab.goElsewhere();
        loaded = true;
        tab.load("stopped");
      }, 40);
    });
    expect(await act(tab, control, PRESS)).toBe("ok");
    expect(loaded).toBe(true);
  });

  it("a press that only started a download is not 'done'", async () => {
    const { tab, control } = onPage("links", "Get the notes");
    expect(await act(tab, control, PRESS)).toBe("downloaded");
  });
});

// M45d. The page is drawn at 1 to 1 from (100, 200) on the fake screen; jsdom's own ratio is 1.
describe("where a control is on the screen", () => {
  const PAGE = { x: 100, y: 200, width: 1024, height: 768 };
  const where = (tab: FakeTab, control: TaskControl, page: NativeRect | null = PAGE): Promise<NativeRect | null> => {
    const window = tab.window();
    return run(tab, (hands) => hands.boxOf(window, control), YES, page);
  };

  it("its box in the page, from the page's corner; nothing is pressed or focused", async () => {
    const { tab, control } = onPage("form", "Preview");
    const { x, y, width, height } = tab.boxOf(tab.element("#preview"));
    const box = await where(tab, control);
    expect(box).toEqual({ x: Math.round(100 + x), y: Math.round(200 + y), width: Math.round(width), height: Math.round(height) });
    expect(tab.inputs()).toEqual([]);
    expect(tab.sent.some(({ method }) => method === "DOM.focus")).toBe(false);
  });

  it("is scrolled into view first", async () => {
    const tab = new FakeTab("long");
    const window = tab.window("open the archive");
    const control = window.controls.find(({ name }) => name === "Open the archive")!;
    const box = await run(tab, (hands) => hands.boxOf(window, control), YES, PAGE);
    expect(box!.y).toBeGreaterThanOrEqual(200);
    expect(box!.y + box!.height).toBeLessThanOrEqual(200 + 768);
  });

  it("a password field has one too: she may have to be shown it", async () => {
    const { tab, control } = onPage("fields", "Password");
    expect(await where(tab, control)).not.toBeNull();
  });

  it.each<[string, (tab: FakeTab) => void]>([
    ["the page went elsewhere", (tab) => tab.goElsewhere()],
    ["it is called something else now", (tab) => (tab.ax(tab.element("#preview")).name = { value: "Pay now" })],
    ["the page asks her something", (tab) => tab.before.set("DOM.scrollIntoViewIfNeeded", () => tab.ask("alert"))],
    ["the browser does not answer", (tab) => tab.failing.set("DOM.getContentQuads", "timeout")],
  ])("none when %s", async (_, change) => {
    const { tab, control } = onPage("form", "Preview");
    const window = tab.window();
    const box = await run(tab, async (hands) => {
      change(tab);
      return hands.boxOf(window, control);
    }, YES, PAGE);
    expect(box).toBeNull();
  });

  it("none when the page can't be found on the screen, or what was found is not this page", async () => {
    const { tab, control } = onPage("form", "Preview");
    expect(await where(tab, control, null)).toBeNull();
    expect(await where(tab, control, { ...PAGE, width: 700 })).toBeNull();
  });
});
