import { desktopCapturer, screen } from "electron";
import { fitLongEdge, pickScreenSource, type Screenshot } from "../../core/screen/screenshot.ts";

// One picture of the display the pointer is on (M36), for the model to look at with the
// instruction. Everything that can be decided without electron lives in
// core/screen/screenshot.ts and is tested there; this file only asks the OS.
//
// WHICH DISPLAY: the one under the pointer. The foreground window's display would be better on a
// multi-monitor desk, but the app only holds that window's handle (M16.9), not its position; the
// pointer is where the user is looking nearly every time they press a key.
//
// SIZE: `thumbnailSize` is asked for at the final size directly (a long edge of
// SCREENSHOT_LONG_EDGE), so there is no full-resolution frame to resize afterwards. The recon
// (scripts/screen-recon.mjs) showed `thumbnailSize` is a ceiling with the aspect ratio kept.
//
// The app's own windows are content-protected and never appear in the frame. Returns null on any
// failure; the caller bounds the wait (ScreenshotSlot).
export async function grabScreen(): Promise<Screenshot | null> {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const size = fitLongEdge(
    Math.round(display.size.width * display.scaleFactor),
    Math.round(display.size.height * display.scaleFactor),
  );
  if (size === null) return null;
  const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: size });
  const source = pickScreenSource(sources, display.id);
  if (source === null || source.thumbnail.isEmpty()) return null;
  const { width, height } = source.thumbnail.getSize();
  const jpeg = source.thumbnail.toJPEG(70);
  if (jpeg.length === 0) return null;
  return { mime: "image/jpeg", base64: jpeg.toString("base64"), width, height };
}
