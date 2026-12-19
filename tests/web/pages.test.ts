// M45b: which pages a task never reads or acts in (core/web/pages.ts).
import { describe, expect, it } from "vitest";
import { judgePage, pageRefusalSentence } from "../../src/core/web/pages.ts";

const judge = (url: string, privateWindow = false) => judgePage({ url, privateWindow });

describe("a page a task may read", () => {
  it.each([
    ["https://www.example.com/a/secret/path?q=private#x", "www.example.com"],
    ["http://127.0.0.1:8745/form.html", "127.0.0.1:8745"],
    ["https://user:pw@example.com/", "example.com"],
    ["https://google.com/search?q=x", "google.com"],
    // Names that only look like the refused ones.
    ["https://accounts.google.com.example.com/", "accounts.google.com.example.com"],
    ["https://chrome.google.com/intl/en/", "chrome.google.com"],
  ])("%s is read, and only its host is kept", (url, host) => {
    expect(judge(url)).toEqual({ host });
  });
});

describe("a page a task never touches", () => {
  it.each([
    "chrome://settings/",
    "brave://settings/",
    "edge://settings/",
    "about:blank",
    "about:srcdoc",
    "devtools://devtools/x",
    "chrome-extension://abcdefgh/popup.html",
    "moz-extension://abc/x.html",
    "view-source:https://example.com/",
    "file:///C:/notes.html",
    "data:text/html,hello",
    "javascript:alert(1)",
    "some-new-browser://flags",
    "",
    "not an address",
  ])("refuses %s as the browser's own", (url) => {
    expect(judge(url)).toEqual({ refused: "browser-page" });
  });

  it.each([
    "https://accounts.google.com/signin",
    "https://myaccount.google.com/security",
    "https://passwords.google.com/",
    "https://ACCOUNTS.google.com/",
    "https://accounts.google.com./",
    "https://accounts.google.com:443/",
  ])("refuses Google's account page %s", (url) => {
    expect(judge(url)).toEqual({ refused: "google-account" });
  });

  it.each([
    "https://chromewebstore.google.com/detail/x",
    "https://chrome.google.com/webstore/detail/x",
    "https://microsoftedge.microsoft.com/addons/detail/x",
    "https://addons.mozilla.org/en-US/firefox/",
    "https://addons.opera.com/en/extensions/",
  ])("refuses the extension store %s", (url) => {
    expect(judge(url)).toEqual({ refused: "extension-store" });
  });

  it("refuses a private window whatever the page is", () => {
    expect(judge("https://www.example.com/", true)).toEqual({ refused: "private" });
    expect(judge("chrome://settings", true)).toEqual({ refused: "private" });
  });

  it("says why in fixed words, with no address in them", () => {
    expect(pageRefusalSentence("private")).toBe("I don't do anything in a private window.");
    expect(pageRefusalSentence("browser-page")).toBe("That's one of the browser's own pages, so I don't act there.");
    expect(pageRefusalSentence("google-account")).toBe("I don't act on Google's account pages.");
    expect(pageRefusalSentence("extension-store")).toBe("I don't act in an extension store.");
  });
});
