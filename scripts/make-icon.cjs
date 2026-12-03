// Renders build/icon.svg into build/icon.ico, the installer's and the exe's icon (M35, B7b).
//
//   npx electron scripts/make-icon.cjs
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// Run it again after changing icon.svg, and commit both files. electron-builder finds the .ico on
// its own (electron-builder.yml: buildResources is build/).
//
// No new dependency: Electron's own Chromium draws the SVG onto a canvas at each size, in a
// window that is never shown, and this file writes the .ico around the PNGs. An .ico may hold PNG
// images directly (Windows Vista and later), one per size, which is what this writes.

const { app, BrowserWindow } = require("electron");
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const SIZES = [16, 24, 32, 48, 64, 128, 256];
const svgPath = join(__dirname, "..", "build", "icon.svg");
const icoPath = join(__dirname, "..", "build", "icon.ico");

// ICONDIR (6 bytes), one ICONDIRENTRY (16 bytes) per image, then the images.
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // 1 = icon
  header.writeUInt16LE(images.length, 4);
  let offset = 6 + 16 * images.length;
  const entries = images.map(({ size, png }) => {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0); // width; 0 means 256
    entry.writeUInt8(size >= 256 ? 0 : size, 1); // height
    entry.writeUInt8(0, 2); // no palette
    entry.writeUInt8(0, 3); // reserved
    entry.writeUInt16LE(1, 4); // colour planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += png.length;
    return entry;
  });
  return Buffer.concat([header, ...entries, ...images.map(({ png }) => png)]);
}

app.whenReady().then(async () => {
  const svg = readFileSync(svgPath, "utf8");
  const win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true } });
  await win.loadURL("data:text/html,<!doctype html><title>icon</title>");
  const images = [];
  for (const size of SIZES) {
    const dataUrl = await win.webContents.executeJavaScript(`(async () => {
      const img = new Image();
      img.src = ${JSON.stringify(`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`)};
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = ${size};
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, ${size}, ${size});
      return canvas.toDataURL("image/png");
    })()`);
    const png = Buffer.from(String(dataUrl).replace(/^data:image\/png;base64,/, ""), "base64");
    // A PNG starts with these 8 bytes. Anything else means the canvas drew nothing usable.
    if (!png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
      throw new Error(`size ${size}: the canvas did not produce a PNG`);
    }
    images.push({ size, png });
  }
  writeFileSync(icoPath, ico(images));
  console.log(`[icon] ${images.length} sizes (${SIZES.join(", ")}) -> build/icon.ico`);
  app.exit(0);
}).catch((error) => {
  console.error(`[icon] failed: ${error instanceof Error ? error.message : String(error)}`);
  app.exit(1);
});
