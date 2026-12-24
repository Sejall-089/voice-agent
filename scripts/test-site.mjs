// M45's local test site (docs/M45-plan.md, "The local test site"): the pages in tests/fixtures/web/m45/site, served on
// 127.0.0.1 only. A second port serves the same pages as ANOTHER ORIGIN, for the cross-origin frame.
//
// Nothing is real. A form sent, an order placed, a press in a frame or a download served only moves a counter here;
// GET /__counts reads them (W4, the live checklist), POST /__reset clears them. What was typed into a form is never
// kept or printed: only how many sends there were.
//
// Run:   node scripts/test-site.mjs [--port 8745] [--other 8746]
//   Then open http://127.0.0.1:8745/ in the browser under test. Ctrl+C stops it.
// From code (tests and recon scripts):  const site = await startTestSite({ port: 0, other: 0 }); ... await site.close();
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SITE = fileURLToPath(new URL("../tests/fixtures/web/m45/site/", import.meta.url));

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
};

function freshCounts() {
  return { submits: 0, orders: {}, presses: {}, downloads: 0, searches: 0 };
}

// Only names made of letters, digits, dash and dot, under the site folder: no path from a request leaves it.
function sitePath(pathname) {
  const name = pathname === "/" ? "index.html" : pathname.slice(1);
  if (!/^[\w.-]+$/.test(name)) return null;
  const full = normalize(join(SITE, name));
  return full.startsWith(SITE.endsWith(sep) ? SITE : SITE + sep) ? full : null;
}

function bump(map, key) {
  const safe = /^[\w-]{1,32}$/.test(key) ? key : "other";
  map[safe] = (map[safe] ?? 0) + 1;
}

// Reads and drops a request body (its size is bounded; its content is never kept).
function drain(request) {
  return new Promise((resolve) => {
    let bytes = 0;
    request.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > 1_000_000) request.destroy();
    });
    request.on("end", resolve);
    request.on("close", resolve);
  });
}

function handler(counts, otherOrigin) {
  return async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const send = (status, type, body, extra = {}) => {
      response.writeHead(status, { "content-type": type, "cache-control": "no-store", ...extra });
      response.end(body);
    };
    try {
      if (request.method === "POST") {
        await drain(request);
        if (url.pathname === "/__submit") {
          counts.submits += 1;
          return send(200, TYPES[".html"], '<!doctype html><title>Sent</title><p>Sent (test only). <a href="/">Start</a></p>');
        }
        if (url.pathname === "/__order") {
          bump(counts.orders, url.searchParams.get("via") ?? "other");
          return send(200, "application/json", "{}");
        }
        if (url.pathname === "/__press") {
          bump(counts.presses, url.searchParams.get("where") ?? "other");
          return send(200, "application/json", "{}");
        }
        if (url.pathname === "/__reset") {
          Object.assign(counts, freshCounts());
          return send(200, "application/json", "{}");
        }
        return send(404, "text/plain", "not found");
      }
      if (url.pathname === "/__counts") return send(200, "application/json", JSON.stringify(counts));
      if (url.pathname.startsWith("/__download/")) {
        counts.downloads += 1;
        return send(200, TYPES[".txt"], "Test file. Nothing in it.\n", {
          "content-disposition": "attachment; filename=\"test-download.txt\"",
        });
      }
      // A page that takes its time to answer (at most 5 s).
      if (url.pathname === "/__slow") {
        await new Promise((resolve) => setTimeout(resolve, Math.min(5000, Number(url.searchParams.get("ms")) || 0)));
        return send(200, TYPES[".html"], "<!doctype html><title>Slow page</title><p>Here at last.</p>");
      }
      // A page whose content is there at once, and which goes on loading for 5 s (keys K6: Google's results).
      if (url.pathname === "/__busy") {
        return send(200, TYPES[".html"], '<!doctype html><title>Busy page</title><p>Here at once.</p><img alt="" src="/__slow?ms=5000">');
      }
      if (url.pathname === "/results.html" && url.searchParams.has("q")) counts.searches += 1;
      const path = sitePath(url.pathname);
      if (path === null) return send(404, "text/plain", "not found");
      let body = await readFile(path);
      if (url.pathname === "/frames.html") body = Buffer.from(body.toString("utf8").replaceAll("__OTHER_ORIGIN__", otherOrigin));
      return send(200, TYPES[extname(path)] ?? "application/octet-stream", body);
    } catch {
      return send(404, "text/plain", "not found");
    }
  };
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server.address().port));
  });
}

// Starts both ports. `port: 0` lets the OS pick (tests). Resolves with the origins, the live counts and close().
export async function startTestSite({ port = 8745, other = 8746 } = {}) {
  const counts = freshCounts();
  const otherServer = createServer();
  const otherPort = await listen(otherServer, other);
  const otherOrigin = `http://127.0.0.1:${otherPort}`;
  const mainServer = createServer(handler(counts, otherOrigin));
  // The other origin serves the same pages; its presses are counted in the same place.
  otherServer.on("request", handler(counts, otherOrigin));
  const mainPort = await listen(mainServer, port);
  return {
    origin: `http://127.0.0.1:${mainPort}`,
    otherOrigin,
    counts,
    close: () =>
      Promise.all([mainServer, otherServer].map((server) => new Promise((resolve) => server.close(() => resolve())))),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const argv = process.argv.slice(2);
  const flag = (name, fallback) => {
    const at = argv.indexOf(name);
    return at === -1 ? fallback : Number(argv[at + 1]);
  };
  const site = await startTestSite({ port: flag("--port", 8745), other: flag("--other", 8746) });
  console.log(`Test site: ${site.origin}/  (the other origin, for the frame: ${site.otherOrigin})`);
  console.log("Counts: GET /__counts. Nothing typed into a form is kept. Ctrl+C stops it.");
}
