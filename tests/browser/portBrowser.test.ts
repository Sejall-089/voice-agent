// M45 F1 (her 2.3). The agent's Chrome at a fixed address (CHROME_DEBUG_URL), against real ports: what a closed one gives is
// Node's to decide, so it is not made up here.
import { createServer, type Server } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { nothingListening } from "../../src/core/browser/CdpClient.ts";
import { CHROME_NOT_RUNNING, fixedEndpoint } from "../../src/core/browser/chromeEndpoint.ts";
import { PortBrowser } from "../../src/core/browser/PortBrowser.ts";
import { UserFixableError } from "../../src/core/errors.ts";
import { TaskPages } from "../../src/core/web/taskPages.ts";

const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});
async function port(onConnection: Parameters<typeof createServer>[1] | null): Promise<number> {
  const server = createServer(onConnection ?? undefined);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const at = (server.address() as { port: number }).port;
  if (onConnection === null) await new Promise((resolve) => server.close(resolve));
  else servers.push(server);
  return at;
}
const connect = (host: string, at: number): Promise<PortBrowser> => PortBrowser.connect(fixedEndpoint(`http://${host}:${at}`));

describe("the agent's Chrome at a fixed address", () => {
  it.each(["127.0.0.1", "localhost"])("nothing listening at %s: it isn't open, in words she can act on", async (host) => {
    const closed = await port(null);
    const failed = await connect(host, closed).catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(UserFixableError);
    expect((failed as Error).message).toBe(CHROME_NOT_RUNNING);
  });

  it("something that is there and hangs up is NOT taken for one that isn't open", async () => {
    const failed = await connect("127.0.0.1", await port((socket) => socket.destroy())).catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(Error);
    expect(failed).not.toBeInstanceOf(UserFixableError);
  });

  it("a task in another browser then goes on to that browser's own reader", async () => {
    const closed = await port(null);
    const pages = new TaskPages({
      connect: () => connect("127.0.0.1", closed),
      windows: async () => [],
      toDip: (rect) => rect,
      inFront: async () => true,
      pageRect: async () => null,
      sleep: async () => undefined,
      now: Date.now,
    });
    pages.start(null);
    expect(await pages.read(1, { app: "Brave", wanted: "" })).toBeNull();
  });
});

describe("nothingListening", () => {
  const coded = (code: string): Error => Object.assign(new Error(code), { code });
  it("a timeout, a dropped connection and a refused one beside another failure all say no", () => {
    expect(nothingListening(new Error("fetch failed", { cause: coded("ECONNREFUSED") }))).toBe(true);
    expect(nothingListening(new Error("fetch failed", { cause: coded("ECONNRESET") }))).toBe(false);
    expect(nothingListening(new DOMException("aborted", "AbortError"))).toBe(false);
    expect(nothingListening(new AggregateError([coded("ECONNREFUSED"), coded("ETIMEDOUT")]))).toBe(false);
    expect(nothingListening(new AggregateError([]))).toBe(false);
  });
});
