// Which program scripts/vitest.mjs runs the tests with, kept here so a test can reach it.
//
// On Windows, Node before 24.16.0 can die on ANY outgoing TCP connection. libuv asked Windows for its
// version (`RtlGetVersion`) without setting the struct's size field, so whatever was on the stack
// decided how much Windows wrote; when that happened to be 284 it wrote past the end, the stack check
// failed and the process ended with 0xC0000409, printing nothing. vitest reports only "Worker exited
// unexpectedly", and the rest of that file's tests go missing from the count (libuv #5107 and #5394;
// spec.md §9). Node's own source was read for each line below: 24.16.0 and 26.1.0 set the size;
// 24.15.0, every 22 and 25 looked at, and 26.0.0 do not.
export function canDieOnConnect(platform: string, nodeVersion: string): boolean {
  if (platform !== "win32") return false;
  const [major = 0, minor = 0] = nodeVersion.replace(/^v/, "").split(".").map(Number);
  if (major === 24) return minor < 16;
  if (major === 26) return minor < 1;
  return major < 27;
}

export type NodeChoice = { run: "this-node" } | { run: "electron"; note: string } | { run: "this-node"; note: string };

// `electronNode` is the Node version inside the repo's own Electron (the one the app runs on), or
// null when Electron has not been downloaded yet.
export function chooseNode(platform: string, nodeVersion: string, electronNode: string | null): NodeChoice {
  if (!canDieOnConnect(platform, nodeVersion)) return { run: "this-node" };
  if (electronNode !== null && !canDieOnConnect(platform, electronNode)) {
    return { run: "electron", note: `Node ${nodeVersion} can crash on a network connection on Windows, so the tests run on Electron's Node ${electronNode}. Node 24.16 or newer doesn't need this.` };
  }
  return { run: "this-node", note: `WARNING: Node ${nodeVersion} can crash on a network connection on Windows ("Worker exited unexpectedly", with tests missing). Install Node 24.16 or newer, or run \`npm run dev\` once to download Electron, which the tests can use instead.` };
}
