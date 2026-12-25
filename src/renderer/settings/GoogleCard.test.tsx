// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { GoogleView } from "../../core/google/google.ts";
import type { SettingsPayload } from "../../core/settingsForm.ts";
import { GOOGLE_POLL_MS, GoogleCard } from "./GoogleCard.tsx";

// M47 part 2, E. The Google card, against a fake bridge that answers a moment later, as IPC does.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const VIEW: GoogleView = { setup: "app", services: [{ id: "calendar", state: "none" }, { id: "email", state: "none" }], waiting: null, last: null, restart: false };

let root: Root;
let host: HTMLDivElement;
beforeEach(() => vi.useFakeTimers());
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

async function show(google: Partial<GoogleView>, canRestart = true, since?: Partial<GoogleView>) {
  const w = { calls: [] as unknown[][], next: { ...VIEW, ...google }, reloads: 0, restarts: 0 };
  const answer = (...call: unknown[]) => {
    w.calls.push(call);
    return new Promise((resolve) => setTimeout(() => resolve(w.next), 5));
  };
  (window as unknown as { settings: unknown }).settings = {
    google: () => answer("google"),
    googleStart: (id: string) => answer("start", id),
    googleCancel: () => answer("cancel"),
    googleDisconnect: (id: string) => answer("disconnect", id),
    help: (id: string) => (w.calls.push(["help", id]), Promise.resolve(null)),
    save: (changes: unknown) => (w.calls.push(["save", changes]), Promise.resolve({ ok: true, restart: "button" })),
  };
  const payload = {
    google: w.next,
    canRestart,
    view: { GOOGLE_CLIENT_ID: { secret: true, set: false, source: null }, GOOGLE_CLIENT_SECRET: { secret: true, set: false, source: null } },
  } as unknown as SettingsPayload;
  if (since !== undefined) w.next = { ...w.next, ...since };
  host = document.createElement("div");
  root = createRoot(host);
  await act(async () =>
    root.render(
      <GoogleCard payload={payload} spot={null} onSaved={() => undefined} reload={async () => void (w.reloads += 1)} onRestart={() => void (w.restarts += 1)} />,
    ),
  );
  await act(async () => vi.advanceTimersByTimeAsync(10));
  expect(w.calls.splice(0)).toEqual([["google"]]);
  const head = host.querySelector<HTMLButtonElement>(".card-head")!;
  // One that is waiting is open already, however the page was left.
  expect(head.getAttribute("aria-expanded")).toBe(String(w.next.waiting !== null));
  if (w.next.waiting === null) await act(async () => head.click());
  return w;
}
const row = (id: string) => host.querySelector(`[data-service="${id}"]`)!;
const button = (within: Element, text: string) => [...within.querySelectorAll("button")].find((b) => b.textContent === text) ?? null;
const press = async (b: HTMLButtonElement | null) => {
  await act(async () => b!.click());
  await act(async () => vi.advanceTimersByTimeAsync(10));
};

describe("the Google card", () => {
  it("shows a sign-in that Google ended while the window was open", async () => {
    await show({ services: [{ id: "calendar", state: "connected" }, { id: "email", state: "connected" }] }, true,
      { services: [{ id: "calendar", state: "connected" }, { id: "email", state: "again" }] });
    expect(button(row("email"), "Sign in again")).not.toBeNull();
    expect(button(row("calendar"), "Sign in again")).toBeNull();
  });

  it("has a button for each sign-in, and says what each is for: email's text goes to OpenAI", async () => {
    const w = await show({});
    expect(row("email").textContent).toMatch(/can't send, delete or mark anything\. What it reads goes to OpenAI/);
    w.next = { ...VIEW, waiting: "email" };
    await press(button(row("email"), "Sign in with Google"));
    expect(w.calls).toEqual([["start", "email"]]);
    expect(host.textContent).toContain("Finish signing in in your browser.");
    expect(button(row("email"), "Cancel")).not.toBeNull();
    expect(button(row("calendar"), "Sign in with Google")!.disabled).toBe(true);
  });

  it("asks how it is going while it waits, stops once it is over, and shows how it ended", async () => {
    const w = await show({ waiting: "calendar" });
    await act(async () => vi.advanceTimersByTimeAsync(GOOGLE_POLL_MS + 10));
    expect(w.calls).toEqual([["google"]]);
    expect(w.reloads).toBe(0);
    w.next = { ...VIEW, services: [{ id: "calendar", state: "connected" }], last: { service: "calendar", ok: true, sentence: "Signed in.", limit: false }, restart: true };
    for (let i = 0; i < 5; i += 1) await act(async () => vi.advanceTimersByTimeAsync(GOOGLE_POLL_MS));
    expect(w.calls).toHaveLength(2);
    expect(w.reloads).toBe(1);
    expect(host.querySelector("[role=status]")!.textContent).toContain("Signed in.");
    expect(host.querySelector(".badge")!.textContent).toBe("Connected");
    await press(button(host, "Restart now"));
    expect(w.restarts).toBe(1);
  });

  it("connected can be disconnected; another setup's sign-in can be done again or taken out", async () => {
    const w = await show({ services: [{ id: "calendar", state: "connected" }, { id: "email", state: "again" }] });
    expect(button(row("calendar"), "Sign in with Google")).toBeNull();
    expect(button(row("email"), "Sign in again")).not.toBeNull();
    expect(button(row("email"), "Disconnect")).not.toBeNull();
    await press(button(row("calendar"), "Disconnect"));
    expect(w.calls).toEqual([["disconnect", "calendar"]]);
  });

  it("offers to tell the developer only when it may be the limit", async () => {
    const w = await show({ last: { service: "calendar", ok: false, sentence: "Not finished.", limit: true } });
    await press(button(host, "Tell the developer"));
    expect(w.calls).toEqual([["help", "google-limit"]]);
    await act(async () => root.unmount());
    await show({ last: { service: "calendar", ok: false, sentence: "Not finished.", limit: false } });
    expect(host.querySelector("[role=alert]")!.textContent).toContain("Not finished.");
    expect(button(host, "Tell the developer")).toBeNull();
  });

  it("with no setup there is nothing to press, and its own is open to fill in", async () => {
    await show({ setup: null });
    expect(button(host, "Sign in with Google")).toBeNull();
    expect(host.querySelector("details")!.open).toBe(true);
    expect(host.textContent).toContain("This version of the app has no Google sign-in of its own");
  });

  it("from .env there is nothing to press, and no restart is offered where the app can't", async () => {
    await show({ services: [{ id: "calendar", state: "env" }], restart: true }, false);
    expect(row("calendar").querySelectorAll("button")).toHaveLength(0);
    expect(host.querySelector(".badge")!.textContent).toBe("Connected");
    expect(button(host, "Restart now")).toBeNull();
  });
});
