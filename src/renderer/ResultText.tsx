import type { KeyboardEvent, MouseEvent } from "react";
import { splitSourceLine, splitResultLinks, type ResultSource } from "../core/resultLinks.ts";
import { formatInline, formatResult } from "../core/resultFormat.ts";
import { wordPieces } from "../core/notch/wordTiming.ts";
import { LinkIcon } from "./notch/icons.tsx";

// A result, with the links this app is willing to open drawn as links.
//
// Everything is a React text node or an element built here — the result is never parsed as
// markup, so a title containing "<img onerror=…>" is shown as those characters. Which URLs become
// links is decided by `splitResultLinks` (core/resultLinks.ts): https, an exact host from one
// short list, nothing else. Anything that fails stays text, exactly as it was written.
//
// B7b: lists and **bold** are found by `formatResult` (core/resultFormat.ts), which returns data,
// not markup. A result with neither is drawn exactly as before.
//
// A click does not follow the href. This window is the command bar; navigating it would replace
// the app's own UI with a web page that has the preload bridge in reach. The click asks main to
// open the URL in the default browser, and main checks the URL again before it does. The href
// is there so the element is a real link — focusable, announced as one — and main also refuses
// every navigation and every new window, in case this handler is ever not what runs.
//
// M39b: WORDS LIGHT AS THEY ARE SPOKEN. With `lit` given, every word is its own span, and the
// first `lit` of them are drawn lit (core/notch/wordTiming.ts counts them the same way, in the
// same order: formatResult, formatInline, splitResultLinks, then words; a link is one word).
// The count is kept in a counter made fresh on each render of this component, and the pieces
// below are plain functions called in order, not components, so a render run twice (StrictMode)
// counts from zero each time. Without `lit`, the text is drawn exactly as before.
// `openLink` (M39g): the Voice Agent window's History page has its own bridge, so it says how a
// link is opened there (`settings:open-link`, checked by the same rule in main). The island's
// default is unchanged.
//
// M43a: `sources`, the pages a search answer cited (the look's, never read from the text). When the
// text ends with the found-on line, or giveLink's "Link:" line, for exactly these sources
// (core/resultLinks.ts `splitSourceLine`),
// that line is drawn as small link chips after the answer, one per site (Sejal, 2026-12-16: "those
// small link symbols", as chat apps draw their sources), instead of as the sentence. The voice still
// says the sentence; History, which has no sources, still shows it. Main opens a chip's page only
// because the result it is showing vouched for that exact URL. A site name in the text stays text.
export function ResultText({
  text,
  lit,
  openLink,
  sources,
}: {
  text: string;
  lit?: number;
  openLink?: (url: string) => void;
  sources?: readonly ResultSource[];
}): JSX.Element {
  const words: Words = { lit, next: 0, openLink: openLink ?? ((url) => window.api.openResultLink(url)) };
  const found = splitSourceLine(text, sources ?? []);
  if (found === null) return <>{blocks(text, words)}</>;
  return (
    <>
      {blocks(found.body, words)}
      {sourceChips(sources ?? [], words)}
    </>
  );
}

// One small chip per source: a link symbol and the site name, the page's address in its tooltip.
// Not words: nothing in a chip is lit or counted, so the lighting of the answer is unchanged.
function sourceChips(sources: readonly ResultSource[], words: Words): JSX.Element {
  return (
    <span className="source-chips" aria-label="Sources">
      {sources.map((source) => {
        const open = (event: MouseEvent<HTMLAnchorElement>) => {
          event.preventDefault();
          words.openLink(source.url);
        };
        const openOnEnter = (event: KeyboardEvent<HTMLAnchorElement>) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          words.openLink(source.url);
        };
        return (
          <a
            key={source.url}
            className="source-chip"
            href={source.url}
            title={source.url}
            aria-label={`Open ${source.site}`}
            onClick={open}
            onKeyDown={openOnEnter}
          >
            <LinkIcon />
            <span className="source-chip-site">{source.site}</span>
          </a>
        );
      })}
    </span>
  );
}

function blocks(text: string, words: Words): JSX.Element[] {
  return formatResult(text).map((block, index) =>
        block.kind === "text" ? (
          <span key={index}>{inline(block.text, words)}</span>
        ) : block.ordered ? (
          <ol key={index} className="result-list">
            {block.items.map((item, at) => (
              <li key={at} value={item.number ?? undefined}>
                {inline(item.text, words)}
              </li>
            ))}
          </ol>
        ) : (
          <ul key={index} className="result-list">
            {block.items.map((item, at) => (
              <li key={at}>{inline(item.text, words)}</li>
            ))}
          </ul>
        ),
  );
}

interface Words {
  lit: number | undefined;
  next: number;
  openLink: (url: string) => void;
}

// The class for the next word, counting it; null when words are not being lit.
function wordClass(words: Words): string | null {
  if (words.lit === undefined) return null;
  const index = words.next;
  words.next += 1;
  return index < words.lit ? "w lit" : "w";
}

function inline(text: string, words: Words): JSX.Element[] {
  return formatInline(text).map((part, index) =>
    part.kind === "text" ? (
      <span key={index}>{linked(part.text, words)}</span>
    ) : (
      <strong key={index} className="result-bold">
        {linked(part.text, words)}
      </strong>
    ),
  );
}

function linked(text: string, words: Words): (JSX.Element | string)[] {
  const open = (url: string) => (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    words.openLink(url);
  };
  // Enter on a focused link opens it. Handled here and PREVENTED, rather than left to the
  // browser to turn into a click: the link is then opened exactly once, by one code path.
  const openOnEnter = (url: string) => (event: KeyboardEvent<HTMLAnchorElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    words.openLink(url);
  };

  const out: (JSX.Element | string)[] = [];
  splitResultLinks(text).forEach((part, index) => {
    if (part.kind === "link") {
      const lit = wordClass(words);
      out.push(
        <a
          key={index}
          className={lit === null ? "result-link" : `result-link ${lit}`}
          href={part.url}
          onClick={open(part.url)}
          onKeyDown={openOnEnter(part.url)}
        >
          {part.url}
        </a>,
      );
      return;
    }
    if (words.lit === undefined) {
      out.push(part.text);
      return;
    }
    wordPieces(part.text).forEach((piece, at) => {
      if (piece.kind === "space") out.push(piece.text);
      else
        out.push(
          <span key={`${index}.${at}`} className={wordClass(words) ?? undefined}>
            {piece.text}
          </span>,
        );
    });
  });
  return out;
}
