// M38a. The island page tells main how tall it needs to be: the wrapper around the card, padding
// included, measured whenever its size changes (a result arrives, the textarea grows, a caption
// appears, the font loads). Main checks the number and sizes the window to it
// (src/main/islandPlacement.ts). One report per change, whole pixels, rounded up so the last
// row is never cut.

type Observer = new (callback: () => void) => { observe(target: Element): void; disconnect(): void };

export function observeIslandHeight(
  element: HTMLElement,
  report: (height: number) => void,
  // The browser's ResizeObserver; a test passes its own. jsdom has none, so there it does nothing.
  ResizeObserverClass: Observer | undefined = (globalThis as { ResizeObserver?: Observer }).ResizeObserver,
): () => void {
  if (ResizeObserverClass === undefined) return () => undefined;
  let last: number | null = null;
  const measure = (): void => {
    const height = Math.ceil(element.getBoundingClientRect().height);
    if (height <= 0 || height === last) return;
    last = height;
    report(height);
  };
  const observer = new ResizeObserverClass(measure);
  observer.observe(element);
  return () => observer.disconnect();
}
