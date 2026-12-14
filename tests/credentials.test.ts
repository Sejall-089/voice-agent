import { createServer, type IncomingMessage, type Server } from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocketServer } from "ws";
import { OPENAI_BASE_URL, ownKeys, realtimeUrl, type CredentialSource, type OpenAICredentials } from "../src/core/credentials.ts";
import { createLLMClient } from "../src/core/llm/factory.ts";
import { OpenAILLMClient } from "../src/core/llm/openai.ts";
import { realtimeAvailability } from "../src/core/llm/realtime/availability.ts";
import { openRealtime } from "../src/main/realtime/RealtimeConnection.ts";

// M42e. The REAL OpenAI library and the REAL socket, against a server on this PC: a faked library
// could not show what it reads from the environment by itself, which is the half that mattered.

interface Seen {
  path: string;
  headers: IncomingMessage["headers"];
}

const ANSWER = {
  id: "resp_1",
  object: "response",
  status: "completed",
  model: "gpt-6.1-terra",
  output: [{ type: "message", id: "m1", role: "assistant", status: "completed", content: [{ type: "output_text", text: "hello", annotations: [] }] }],
  usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
};

async function server(): Promise<{ url: string; seen: Seen[]; close: () => Promise<void> }> {
  const seen: Seen[] = [];
  const http: Server = createServer((request, response) => {
    seen.push({ path: request.url ?? "", headers: request.headers });
    request.resume();
    request.on("end", () => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(ANSWER));
    });
  });
  const sockets = new WebSocketServer({ server: http });
  sockets.on("connection", (_socket, request) => seen.push({ path: request.url ?? "", headers: request.headers }));
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(http.address() as AddressInfo).port}/v1`,
    seen,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets.clients) socket.terminate();
        sockets.close();
        http.close(() => resolve());
        http.closeAllConnections();
      }),
  };
}

// A source whose answer can change while the app runs, as a hosted one's token will.
function changing(first: OpenAICredentials): CredentialSource & { now: OpenAICredentials } {
  return {
    now: first,
    openai() {
      return this.now;
    },
  };
}

describe("where the OpenAI key and address come from (M42e)", () => {
  let here: Awaited<ReturnType<typeof server>>;
  let elsewhere: Awaited<ReturnType<typeof server>>;
  beforeEach(async () => {
    here = await server();
    elsewhere = await server();
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await here.close();
    await elsewhere.close();
  });

  it("is the person's own key, at OpenAI's own address", () => {
    expect(ownKeys({ OPENAI_API_KEY: " sk-mine\n" }).openai()).toEqual({ apiKey: "sk-mine", baseURL: "https://api.openai.com/v1" });
    expect(ownKeys({}).openai().apiKey).toBe("");
    expect(ownKeys({ OPENAI_API_KEY: "sk-mine", OPENAI_BASE_URL: elsewhere.url }).openai().baseURL).toBe(OPENAI_BASE_URL);
  });

  it("sends a chat request to the address it was given, with that key", async () => {
    const client = new OpenAILLMClient({ openai: () => ({ apiKey: "sk-here", baseURL: here.url }) });
    expect(await client.complete("system", "user")).toBe("hello");
    expect(here.seen.map((one) => one.path)).toEqual(["/v1/responses"]);
    expect(here.seen[0]?.headers.authorization).toBe("Bearer sk-here");
  });

  it("ignores what Windows' environment says about OpenAI: the address, the account, the log", async () => {
    vi.stubEnv("OPENAI_BASE_URL", elsewhere.url);
    vi.stubEnv("OPENAI_API_KEY", "sk-from-windows");
    vi.stubEnv("OPENAI_ADMIN_KEY", "sk-admin-from-windows");
    vi.stubEnv("OPENAI_ORG_ID", "org-from-windows");
    vi.stubEnv("OPENAI_PROJECT_ID", "proj-from-windows");
    vi.stubEnv("OPENAI_LOG", "debug");
    const printed = [
      vi.spyOn(console, "debug").mockImplementation(() => undefined),
      vi.spyOn(console, "info").mockImplementation(() => undefined),
      vi.spyOn(console, "log").mockImplementation(() => undefined),
    ];
    const client = new OpenAILLMClient({ openai: () => ({ apiKey: "sk-here", baseURL: here.url }) });
    await client.complete("system", "what is on the clipboard");
    expect(elsewhere.seen).toEqual([]);
    expect(here.seen).toHaveLength(1);
    expect(here.seen[0]?.headers.authorization).toBe("Bearer sk-here");
    expect(JSON.stringify(here.seen[0]?.headers)).not.toContain("from-windows");
    for (const spy of printed) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });

  // The app's own path: the factory, with the person's key. It is pointed at OpenAI, so the request is
  // stopped at the library's fetch instead of being sent.
  it("the app's own client goes to OpenAI even when the PC names another address", async () => {
    vi.stubEnv("OPENAI_BASE_URL", elsewhere.url);
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: unknown) => {
      asked.push(String(url));
      return new Response(JSON.stringify(ANSWER), { status: 200, headers: { "content-type": "application/json" } });
    });
    try {
      await createLLMClient("openai", undefined, { OPENAI_API_KEY: "sk-mine" }).complete("system", "user");
    } finally {
      vi.unstubAllGlobals();
    }
    expect(asked).toEqual(["https://api.openai.com/v1/responses"]);
    expect(elsewhere.seen).toEqual([]);
  });

  it("asks again at every request, so a key or address that changes is used at once", async () => {
    const source = changing({ apiKey: "sk-one", baseURL: here.url });
    const client = createLLMClient("openai", undefined, {}, source);
    await client.complete("system", "user");
    source.now = { apiKey: "sk-two", baseURL: here.url };
    await client.complete("system", "user");
    source.now = { apiKey: "sk-two", baseURL: elsewhere.url };
    await client.complete("system", "user");
    expect(here.seen.map((one) => one.headers.authorization)).toEqual(["Bearer sk-one", "Bearer sk-two"]);
    expect(elsewhere.seen.map((one) => one.headers.authorization)).toEqual(["Bearer sk-two"]);
  });

  it("with no key, says so and sends nothing", async () => {
    const client = new OpenAILLMClient({ openai: () => ({ apiKey: "", baseURL: here.url }) });
    await expect(client.complete("system", "user")).rejects.toThrow(/No OpenAI API key is set/);
    expect(here.seen).toEqual([]);
  });

  it("opens the Realtime socket at the same address, the key in the header and never in the URL", async () => {
    const transport = await openRealtime("gpt-realtime-2.1-mini", { apiKey: "sk-here", baseURL: here.url });
    transport.close();
    expect(here.seen.map((one) => one.path)).toEqual(["/v1/realtime?model=gpt-realtime-2.1-mini"]);
    expect(here.seen[0]?.headers.authorization).toBe("Bearer sk-here");
    expect(realtimeUrl(OPENAI_BASE_URL, "gpt-realtime-2.1-mini")).toBe("wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini");
  });

  it("whether Realtime can be the voice is asked of the same source, and the answer holds no key", () => {
    const config = { LLM_PROVIDER: "openai" };
    const hosted: CredentialSource = { openai: () => ({ apiKey: "token-hosted", baseURL: here.url }) };
    expect(realtimeAvailability(config).available).toBe(false);
    const answer = realtimeAvailability(config, hosted);
    expect(answer.available).toBe(true);
    expect(JSON.stringify(answer)).not.toContain("token-hosted");
  });

  it("OpenAI's address is written in one file of the app", () => {
    const files = readdirSync("src", { recursive: true })
      .map(String)
      .filter((name) => /\.tsx?$/.test(name))
      .filter((name) => readFileSync(join("src", name), "utf8").includes("api.openai.com"));
    expect(files.map((name) => name.replaceAll("\\", "/"))).toEqual(["core/credentials.ts"]);
  });
});
