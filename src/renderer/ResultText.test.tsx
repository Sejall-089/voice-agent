// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ResultText } from "./ResultText.tsx";

// The result bar, drawn into a real DOM: which pieces of a result become links, and what a
// click or a key press on one does. This is the half a person sees and touches, so it is
// checked on the rendered elements, not on what the component was handed.
//
// It lives beside the component rather than in /tests because it needs the renderer's TypeScript
// settings (JSX, DOM); /tests is compiled as node code.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const GITHUB = "https://github.com/example-user/example-repo/issues/3";
const LINEAR = "https://linear.app/example/issue/EX-7/login-button-does-nothing";

let host: HTMLDivElement;
let root: Root;
const openResultLink = vi.fn<(url: string) => void>();

beforeEach(() => {
  openResultLink.mockReset();
  // Only the one function this component may call. Anything else it reached for would be
  // undefined and throw.
  (window as unknown as { api: { openResultLink: (url: string) => void } }).api = { openResultLink };
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function show(text: string): HTMLAnchorElement[] {
  act(() => root.render(<ResultText text={text} />));
  return [...host.querySelectorAll("a")];
}

describe("which results get a link", () => {
  it("links the GitHub issue URL, shown as the URL itself", () => {
    const links = show(`Created #3: M20 live test\n${GITHUB}`);

    expect(links).toHaveLength(1);
    expect(links[0]?.textContent).toBe(GITHUB);
    expect(links[0]?.getAttribute("href")).toBe(GITHUB);
    // The whole result is still there, in order, character for character.
    expect(host.textContent).toBe(`Created #3: M20 live test\n${GITHUB}`);
  });

  it("links the Linear issue URL", () => {
    const links = show(`Created EX-7: Login button does nothing\n${LINEAR}`);
    expect(links.map((a) => a.textContent)).toEqual([LINEAR]);
  });

  it("links each URL in a multi-line list", () => {
    const urls = [7, 8, 9].map((n) => `https://github.com/example-user/example-repo/issues/${n}`);
    const links = show(urls.map((url, i) => `#${7 + i}: an issue (open)\n${url}`).join("\n"));
    expect(links.map((a) => a.getAttribute("href"))).toEqual(urls);
  });

  it("draws text with no URL exactly as it was, with no link", () => {
    const text = "Sent via your Slack webhook.\n\n• shipped on Friday";
    expect(show(text)).toEqual([]);
    expect(host.textContent).toBe(text);
  });

  it.each([
    ["github.com.evil.com", "https://github.com.evil.com/example-user/x/issues/3"],
    ["evil.com/github.com", "evil.com/github.com"],
    ["https://evil.com/github.com", "https://evil.com/github.com/x"],
    ["http://github.com", "http://github.com/example-user/x/issues/3"],
    ["javascript:", "javascript:alert(document.cookie)"],
    ["file:", "file:///C:/Windows/System32/calc.exe"],
    ["data:", "data:text/html,<b>hi</b>"],
    ["https://user@github.com", "https://user@github.com/example-user/x"],
  ])("does NOT link %s — it stays plain text", (_label, url) => {
    const text = `Created #3: a title\n${url}`;
    expect(show(text)).toEqual([]);
    expect(host.textContent).toBe(text);
  });

  it("draws markup in a result as text, never as elements", () => {
    // An issue title is written by whoever filed the issue.
    const text = `Created #3: <img src=x onerror=alert(1)> <a href="https://evil.com">click</a>\n${GITHUB}`;
    const links = show(text);

    expect(links.map((a) => a.getAttribute("href"))).toEqual([GITHUB]); // only ours
    expect(host.querySelector("img")).toBeNull();
    expect(host.textContent).toBe(text);
  });
});

describe("using a link", () => {
  it("asks main to open exactly that URL on a click, and navigates nowhere itself", () => {
    const [link] = show(`Created #3: M20 live test\n${GITHUB}`);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });

    act(() => {
      link?.dispatchEvent(click);
    });

    expect(openResultLink).toHaveBeenCalledTimes(1);
    expect(openResultLink).toHaveBeenCalledWith(GITHUB);
    expect(click.defaultPrevented).toBe(true); // the bar's own window does not follow the href
  });

  it("opens the one that was clicked, in a list of several", () => {
    const links = show(`a\n${GITHUB}\nb\n${LINEAR}`);

    act(() => {
      links[1]?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });

    expect(openResultLink.mock.calls).toEqual([[LINEAR]]);
  });

  it("can take keyboard focus, and Enter opens it — once", () => {
    const [link] = show(`Created #3: M20 live test\n${GITHUB}`);

    link?.focus();
    expect(document.activeElement).toBe(link);

    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    act(() => {
      link?.dispatchEvent(enter);
    });

    expect(openResultLink.mock.calls).toEqual([[GITHUB]]);
    // Prevented, so the browser does not ALSO turn Enter into a click and open it twice.
    expect(enter.defaultPrevented).toBe(true);
  });

  it("does nothing for any other key", () => {
    const [link] = show(`x\n${GITHUB}`);
    act(() => {
      link?.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
      link?.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true }));
    });
    expect(openResultLink).not.toHaveBeenCalled();
  });
});

// B7b: lists and bold, drawn from data (core/resultFormat.ts), never from markup.
describe("lists and bold", () => {
  it("draws two or more '- ' lines as a bulleted list, with the text before it kept", () => {
    show("Here is what changed:\n- the bar is rounder\n- it follows dark mode");

    const items = [...host.querySelectorAll("ul.result-list > li")].map((li) => li.textContent);
    expect(items).toEqual(["the bar is rounder", "it follows dark mode"]);
    expect(host.textContent).toBe("Here is what changed:the bar is rounderit follows dark mode");
  });

  it("keeps a numbered list's own numbers", () => {
    show("3. third\n4. fourth");
    const items = [...host.querySelectorAll("ol.result-list > li")];
    expect(items.map((li) => li.getAttribute("value"))).toEqual(["3", "4"]);
    expect(items.map((li) => li.textContent)).toEqual(["third", "fourth"]);
  });

  it("draws **text** in bold, as a <strong>, and leaves an unclosed ** as written", () => {
    show("this is **important** and this is **not closed");
    expect([...host.querySelectorAll("strong")].map((b) => b.textContent)).toEqual(["important"]);
    expect(host.textContent).toBe("this is important and this is **not closed");
  });

  it("still links an allowed URL inside a list item, and the click still goes to main", () => {
    show(`Open issues:\n- login is broken ${GITHUB}\n- **slow** search ${LINEAR}`);
    const links = [...host.querySelectorAll("li a")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual([GITHUB, LINEAR]);

    act(() => {
      links[1]?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(openResultLink.mock.calls).toEqual([[LINEAR]]);
  });

  it("draws markup inside a list item or bold run as text, never as elements", () => {
    show("- <img src=x onerror=alert(1)>\n- **<b>bold</b>**");
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector("b")).toBeNull();
    expect(host.querySelector("strong")?.textContent).toBe("<b>bold</b>");
  });
});

// M43a. A search answer's sources: small link chips after the answer (Sejal, 2026-12-16), one per
// site, each opening the page the result vouched for. The found-on sentence is not drawn here.
describe("a search answer's sources", () => {
  const APPLE = "https://www.apple.com/newsroom/2026/12/ios-27-3/";
  const TOMS = "https://www.tomsguide.com/phones/iphone/ios-27-3?utm_source=openai";
  const sources = [
    { url: APPLE, site: "apple.com" },
    { url: TOMS, site: "tomsguide.com" },
  ];
  const ANSWER = "iOS 27.3 arrived December 14.";
  const TEXT = `${ANSWER}\n\nI found this on apple.com and tomsguide.com.`;

  const draw = (text: string, given = sources, lit?: number): HTMLAnchorElement[] => {
    act(() => root.render(<ResultText text={text} sources={given} {...(lit === undefined ? {} : { lit })} />));
    return [...host.querySelectorAll("a")];
  };

  it("draws the answer, then one chip per site, each linked to its page, with no found-on sentence", () => {
    const links = draw(TEXT);
    expect(links.map((a) => [a.textContent, a.getAttribute("href"), a.className])).toEqual([
      ["apple.com", APPLE, "source-chip"],
      ["tomsguide.com", TOMS, "source-chip"],
    ]);
    expect(links.every((a) => a.querySelector("svg") !== null)).toBe(true);
    expect(links.map((a) => a.getAttribute("aria-label"))).toEqual(["Open apple.com", "Open tomsguide.com"]);
    expect(links[1]?.getAttribute("title")).toBe(TOMS);
    expect(host.textContent).toBe(`${ANSWER}apple.comtomsguide.com`);
    expect(host.textContent).not.toContain("I found this on");
  });

  it("a click or Enter on a chip asks main to open that vouched page", () => {
    const links = draw(TEXT);
    act(() => {
      links[1]?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    act(() => {
      links[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(openResultLink.mock.calls).toEqual([[TOMS], [APPLE]]);
  });

  // M43a follow-up (F3): giveLink's "Link:" line is drawn as the chip the same way.
  it("a given link: the sentence, then one chip for the site, opening that page on click and Enter", () => {
    const YT = "https://youtube.com/";
    const links = draw("Here's the link for YouTube.\n\nLink: youtube.com.", [{ url: YT, site: "youtube.com" }]);
    expect(links.map((a) => [a.textContent, a.getAttribute("href"), a.className])).toEqual([["youtube.com", YT, "source-chip"]]);
    expect(host.textContent).toBe("Here's the link for YouTube.youtube.com");
    act(() => {
      links[0]?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    act(() => {
      links[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(openResultLink.mock.calls).toEqual([[YT], [YT]]);
  });

  it("a site name in the answer itself stays text", () => {
    const links = draw(`See apple.com for more.\n\nI found this on apple.com and tomsguide.com.`);
    expect(links).toHaveLength(2);
    expect(links.every((a) => a.closest(".source-chips") !== null)).toBe(true);
  });

  it("no chips when the line doesn't match these sources (another line, other sources, none): the text as it is", () => {
    expect(draw(`${ANSWER}\n\nI found this on evil.com.`)).toHaveLength(0);
    expect(draw(TEXT, [{ url: APPLE, site: "apple.com" }])).toHaveLength(0);
    expect(host.textContent).toBe(TEXT);
    expect(draw(TEXT, [])).toHaveLength(0);
    // Not at the end: the line has to be the result's last paragraph.
    expect(draw(`${TEXT}\n\nMore.`)).toHaveLength(0);
  });

  it("lights only the answer's words: a chip is never a word", async () => {
    const { displayedWords } = await import("../core/notch/wordTiming.ts");
    const body = displayedWords(ANSWER).length;
    draw(TEXT, sources, body - 1);
    expect(host.querySelectorAll(".w").length).toBe(body);
    expect(host.querySelectorAll(".w.lit").length).toBe(body - 1);
    expect(host.querySelector(".source-chips .w")).toBeNull();
    // The voice goes on to say the found-on sentence: a count past the answer lights it all.
    draw(TEXT, sources, displayedWords(TEXT).length);
    expect(host.querySelectorAll(".w.lit").length).toBe(body);
  });
});
