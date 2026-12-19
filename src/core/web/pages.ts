// M45b: the pages a task never reads or acts in (docs/M45-plan.md, questions 2 and 7). Judged from the address and the
// window, by code, BEFORE anything of the page is read (read.ts): a refused page's content goes nowhere.
//
// A page is let through only if it is http or https. Everything else is the browser's own (chrome://, brave://,
// edge://, about:, devtools://, an extension's pages) or not a site at all (file:, data:, view-source:), so a scheme
// nobody has thought of is refused too.

export type PageRefusal = "private" | "browser-page" | "google-account" | "extension-store";

// Google's account pages: signing in, her account's settings, her saved passwords.
const GOOGLE_ACCOUNT_HOSTS = ["accounts.google.com", "myaccount.google.com", "passwords.google.com"];

// Where extensions are installed from. The browsers refuse a debugger on their own store; this does not rely on it.
const STORE_HOSTS = ["chromewebstore.google.com", "addons.mozilla.org", "addons.opera.com"];
const STORE_PATHS: readonly (readonly [string, string])[] = [
  ["chrome.google.com", "/webstore"],
  ["microsoftedge.microsoft.com", "/addons"],
];

// The site's host when the page may be read, or why not. An address that cannot be parsed is refused as the browser's own.
export function judgePage(page: { url: string; privateWindow: boolean }): { host: string } | { refused: PageRefusal } {
  // First: nothing about a private window matters more than that it is private.
  if (page.privateWindow) return { refused: "private" };
  let url: URL;
  try {
    url = new URL(page.url);
  } catch {
    return { refused: "browser-page" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { refused: "browser-page" };
  // "accounts.google.com." is the same site as "accounts.google.com".
  const name = url.hostname.replace(/\.+$/, "");
  if (GOOGLE_ACCOUNT_HOSTS.includes(name)) return { refused: "google-account" };
  if (STORE_HOSTS.includes(name)) return { refused: "extension-store" };
  if (STORE_PATHS.some(([host, path]) => name === host && url.pathname.startsWith(path))) return { refused: "extension-store" };
  return { host: url.host };
}

// M45d. An empty tab: the one kind of the browser's own pages a task may START from, because "go to YouTube and..." is
// often said there. Nothing on it is read or acted on; only `openSite` works (core/web/taskPages.ts).
const BLANK_TABS = ["about:blank", "chrome://newtab", "chrome://new-tab-page", "edge://newtab", "brave://newtab"];

export function isBlankTab(url: string): boolean {
  return url === "" || BLANK_TABS.includes(url.replace(/\/$/, ""));
}

export class PageRefused extends Error {
  constructor(readonly kind: PageRefusal) {
    super(pageRefusalSentence(kind));
    this.name = "PageRefused";
  }
}

// M45d. Not exactly one tab could be the one she is on (core/web/tabs.ts).
export const TAB_UNCLEAR = "I can't tell which tab you're on.";

export class TabUnclear extends Error {
  constructor() {
    super(TAB_UNCLEAR);
    this.name = "TabUnclear";
  }
}

// What she is told. Fixed sentences: no address in them.
export function pageRefusalSentence(kind: PageRefusal): string {
  switch (kind) {
    case "private":
      return "I don't do anything in a private window.";
    case "browser-page":
      return "That's one of the browser's own pages, so I don't act there.";
    case "google-account":
      return "I don't act on Google's account pages.";
    case "extension-store":
      return "I don't act in an extension store.";
  }
}
