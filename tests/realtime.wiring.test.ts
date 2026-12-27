import { describe, expect, it } from "vitest";
import { describeVoice, realtimeAvailability } from "../src/core/llm/realtime/availability.ts";
import { RealtimePlanningClient } from "../src/core/llm/realtime/RealtimePlanningClient.ts";
import type { RealtimePress } from "../src/core/llm/realtime/press.ts";
import { setVoiceMode, voiceMode, VOICE_MODE } from "../src/core/secrets.ts";
import { InMemorySettings } from "../src/core/settings.ts";
import type { LLMClient, Tool, ToolChoice } from "../src/core/types.ts";
import { RUN_FAILED } from "../src/main/runInstruction.ts";
import { jobWorld } from "./jobWorld.ts";
import { fakePress, recorded } from "./realtimeFake.ts";

// M37b: how a press's Realtime session reaches an instruction's planner, and when Realtime is
// used at all.

const tellTime: Tool = {
  name: "tellTime",
  description: "Say the time.",
  inputSchema: { type: "object", properties: {}, required: [] },
  risk: "safe",
  background: "ok",
  planPhrase: "say the time",
  handler: () => Promise.resolve("It's 2 PM."),
};

class NoChat implements LLMClient {
  chooseTool(): Promise<ToolChoice> {
    return Promise.reject(new Error("the chat model must not be asked"));
  }
  complete(): Promise<string> {
    return Promise.resolve("");
  }
}

function worldWithRealtime() {
  return jobWorld({
    script: {},
    tools: [tellTime],
    planningFor: (press) => new RealtimePlanningClient(press as RealtimePress, new NoChat(), { model: "gpt-realtime-2.1-mini" }),
  });
}

describe("the job runner and a press", () => {
  it("plans the instruction on the press's session, then closes it", async () => {
    const w = worldWithRealtime();
    const { press, transport } = fakePress({ responses: [recorded("fact").events] });

    await w.run("what's the capital of France?", "spoken", {}, press);

    expect(w.shell.results).toEqual(["The capital of France is Paris."]);
    expect(transport.sentTypes()).toEqual(["session.update", "response.create"]);
    expect(transport.closedByApp).toBe(true);
    expect(w.llm.chooseCalls).toBe(0); // the script was never asked
  });

  it("a session that fails mid-request ends the run with RUN_FAILED, runs nothing, and is closed", async () => {
    const w = worldWithRealtime();
    const { press, transport } = fakePress({ responses: ["close"] });

    await w.run("how late is it?", "spoken", {}, press);

    expect(w.shell.results).toEqual([RUN_FAILED]);
    expect(w.log.entries.at(-1)).toMatchObject({ status: "error", tool: null });
    expect(transport.closed).toBe(true);
  });

  it("an empty instruction closes the press and plans nothing", async () => {
    const w = worldWithRealtime();
    const { press, transport } = fakePress();
    await press.ready();

    await w.run("   ", "spoken", {}, press);

    expect(transport.closedByApp).toBe(true);
    expect(transport.sentTypes()).toEqual(["session.update"]);
  });

  // Not "what's the time?": since the 50-task test's fixes that one needs no model (core/plainRequest.ts).
  it("no press: the shared model plans, as before M37", async () => {
    const w = jobWorld({ script: { "how late is it?": { kind: "tool", name: "tellTime", input: {} } }, tools: [tellTime] });
    await w.run("how late is it?", "typed", {});
    expect(w.llm.chooseCalls).toBe(1);
    expect(w.shell.results).toEqual(["It's 2 PM."]);
  });
});

describe("whether Realtime can be the voice here", () => {
  it("needs OpenAI and a key; the reason says which is missing", () => {
    expect(realtimeAvailability({ LLM_PROVIDER: "anthropic", OPENAI_API_KEY: "sk-test" })).toEqual({
      available: false,
      reason: "OpenAI Realtime needs LLM_PROVIDER=openai",
    });
    expect(realtimeAvailability({ LLM_PROVIDER: "openai", OPENAI_API_KEY: "  " })).toEqual({
      available: false,
      reason: "OpenAI Realtime needs an OpenAI key",
    });
  });

  it("defaults to gpt-realtime-2.1-mini, takes gpt-realtime-2, and refuses a model it does not know", () => {
    expect(realtimeAvailability({ LLM_PROVIDER: "openai", OPENAI_API_KEY: "sk-test" })).toEqual({
      available: true,
      model: "gpt-realtime-2.1-mini",
      transcribeModel: "gpt-transcribe",
    });
    expect(realtimeAvailability({ LLM_PROVIDER: "openai", OPENAI_API_KEY: "k", LLM_REALTIME_MODEL: "gpt-realtime-2" })).toMatchObject({
      model: "gpt-realtime-2",
    });
    expect(() => realtimeAvailability({ LLM_PROVIDER: "openai", OPENAI_API_KEY: "k", LLM_REALTIME_MODEL: "gpt-4o" })).toThrow(
      "LLM_REALTIME_MODEL=gpt-4o is not a Realtime model this app knows. Use one of: gpt-realtime-2.1-mini, gpt-realtime-2 — or leave it unset for gpt-realtime-2.1-mini.",
    );
  });

  // M40. OpenAI shuts gpt-4o-mini-transcribe down on 2027-02-26; M40b measured the replacements
  // and Sejal chose gpt-transcribe (2026-12-10).
  it("hears with gpt-transcribe by default, takes each measured model, and refuses one it does not know (M40)", () => {
    const base = { LLM_PROVIDER: "openai", OPENAI_API_KEY: "k" };
    expect(realtimeAvailability(base)).toMatchObject({ transcribeModel: "gpt-transcribe" });
    expect(realtimeAvailability({ ...base, LLM_TRANSCRIBE_MODEL: "  " })).toMatchObject({ transcribeModel: "gpt-transcribe" });
    for (const model of ["gpt-transcribe", "gpt-live-transcribe", "gpt-realtime-whisper", "gpt-4o-mini-transcribe"]) {
      expect(realtimeAvailability({ ...base, LLM_TRANSCRIBE_MODEL: model })).toMatchObject({ transcribeModel: model });
    }
    expect(() => realtimeAvailability({ ...base, LLM_TRANSCRIBE_MODEL: "whisper-1" })).toThrow(
      "LLM_TRANSCRIBE_MODEL=whisper-1 is not a transcription model this app knows. Use one of: gpt-transcribe, " +
        "gpt-live-transcribe, gpt-realtime-whisper, gpt-4o-mini-transcribe — or leave it unset for gpt-transcribe.",
    );
    // A name the table would find only through the prototype is still unknown.
    expect(() => realtimeAvailability({ ...base, LLM_TRANSCRIBE_MODEL: "toString" })).toThrow("LLM_TRANSCRIBE_MODEL=toString");
    // Without OpenAI, an unknown value is never read: there is no Realtime to set up.
    expect(realtimeAvailability({ LLM_PROVIDER: "anthropic", LLM_TRANSCRIBE_MODEL: "whisper-1" })).toMatchObject({ available: false });
  });

  it("the startup line says which voice, and never the key", () => {
    const on = realtimeAvailability({ LLM_PROVIDER: "openai", OPENAI_API_KEY: "sk-secret-123" });
    expect(describeVoice(on, "realtime")).toBe(
      "voice: OpenAI Realtime (gpt-realtime-2.1-mini, hears with gpt-transcribe); whisper if it is unreachable",
    );
    expect(describeVoice(on, "local")).toBe("voice: on this computer (whisper), as chosen in Settings");
    expect(describeVoice(realtimeAvailability({ LLM_PROVIDER: "anthropic" }), "realtime")).toBe(
      "voice: on this computer (whisper) — OpenAI Realtime needs LLM_PROVIDER=openai",
    );
    expect(describeVoice(on, "realtime")).not.toContain("sk-secret");
  });
});

describe("the Voice setting", () => {
  it("is Realtime unless it says local (Sejal's default, 2026-12-05)", () => {
    const store = new InMemorySettings();
    expect(voiceMode(store)).toBe("realtime");
    setVoiceMode(store, "local");
    expect(store.get(VOICE_MODE)).toBe("local");
    expect(voiceMode(store)).toBe("local");
    setVoiceMode(store, "realtime");
    expect(voiceMode(store)).toBe("realtime");
    store.set(VOICE_MODE, "something else");
    expect(voiceMode(store)).toBe("realtime");
  });
});
